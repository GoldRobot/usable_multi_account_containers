"""One-off diagnostic: observe the pinned launcher, no add-on or scenario actions."""
from contextlib import redirect_stderr, redirect_stdout
from io import StringIO
import json
import os
from pathlib import Path
import random
import re
import sys
import time
from types import SimpleNamespace
from unittest.mock import patch

sys.path.insert(0, str(Path("tests/browser").resolve()))
import firefox
from lab import Lab, require


SNAPSHOT = r"""(() => {
    const b = window.gBrowser?.selectedBrowser, c = b?.browsingContext;
    const read = test => {
        try { return test() ?? null; } catch { return null; }
    };
    const flag = test => read(() => !!test());
    const integer = n => Number.isSafeInteger(n) && n >= 0 ? Math.min(n, 100000) : null;
    const api = read(() => Glean) || read(() => window.Glean);
    function counts(metric) {
        try {
            const all = metric().testGetValue() ?? {};
            const values = Object.entries(all);
            return [values.filter(([name]) => /^(tab|content|web)$/i.test(name))
                        .reduce((a,[,v]) => a+integer(v),0),
                    values.reduce((a,[,v]) => a+integer(v),0)];
        } catch { return null; }
    }
    function launchErrors(get) {
        try {
            return Object.keys(get() ?? {}).slice(0,8).map(key => {
                const [operation, code, type] = key.split(",");
                const step = ["SpawnTarget","CreateProcess","InitializeChannel","BadPipeType",
                    "DuplicateHandle","LaunchApp","Bootstrap","SetSecurityLevel",
                    "ResumeThread","CreateJob","Attach","mPolicy","sBrokerService",
                    "CreateFile","Handle","CreatePipe","MapView","Setup","Security",
                    "Sandbox","Channel","Init","Policy"].find(s => operation.toLowerCase().includes(s.toLowerCase()));
                const kind = /^(tab|web|content)$/i.test(type) ? "tab" :
                    /^(gpu|rdd|socket|utility|extension)$/i.test(type) ? "aux" : "unknown";
                const error = /^(0x[0-9a-f]{1,16}|-?[0-9]{1,10})$/i.test(code) ? Number(code) >>> 0 : null;
                return [kind,step||"other",error];
            });
        } catch { return null; }
    }
    const actors = read(() => ChromeUtils.getAllDOMProcesses());
    const frames = read(() => {
        const messages = Services.console.getMessageArray().slice(-96);
        const classify = (text,categories) => Object.entries(categories).filter(([,rx]) =>
            rx.test(text)).map(([tag]) => tag);
        const result = [];
        for (const message of messages) {
            const text = read(() => message.message) ?? "";
            const tags = classify(text, {loader:/frame.?loader/i,remote:/remotetab/i,
                parent:/browserparent/i,launch:/failed to (launch|start).*process|launch fail/i,
                crash:/content process.*crash|abnormal shutdown|tabcrashed|process.*died/i,
                ipc:/ipc error|channel error|ipc channel.*closed/i});
            if (!tags.length) continue;
            const clues = classify(text, {type:/remoteType/i,process:/process/i,
                load:/loadURI/i,crashed:/crash/i,embed:/embedder/i,
                absent:/null|undefined|unavailable/i,denied:/denied|security/i,
                exception:/exception|NS_ERROR|failure code/i,actor:/actor/i,docshell:/docshell/i,
                manager:/messageManager/i,create:/creat/i,initial:/initial/i,child:/child/i,
                context:/browsingContext/i,invalid:/invalid/i,frame:/nsIFrameLoader/i});
            const origin = classify((read(() => message.sourceName) || "") + " " + text,
                {tabbrowser:/tabbrowser/i,custom:/browser-custom-element/i,
                 session:/sessionstore/i,remote:/webdriver|navigablemanager|remote\/|browsingcontext.sys/i,
                 startup:/browser-init/i,extension:/extension/i,content:/contentparent/i});
            const code = text.match(/(?:code|error|result)[: ]+\s*(0x[0-9a-f]{8})\b/i);
            result.push([tags,clues,origin,code ? Number(code[1]) >>> 0 : null]);
            if (result.length >= 5) break;
        }
        return result;
    });
    return {
        init:flag(() => window.gBrowserInit.delayedStartupFinished),
        frame:flag(() => b.frameLoader), attached:flag(() => c.embedderElement === b),
        remote:flag(() => b.frameLoader.remoteTab), global:flag(() => c.currentWindowGlobal),
        process:flag(() => c.currentWindowGlobal.osPid > 0),
        discarded:flag(() => c.isDiscarded), crashed:flag(() => window.gBrowser.selectedTab.hasAttribute("crashed")),
        web:flag(() => b.remoteType === "web"),
        actors:read(() => [integer(actors.length),integer(actors.filter(a => a.remoteType==="web").length)]),
        glean:!!api, launch:counts(() => api.subprocess.launchFailure),
        abnormal:counts(() => api.subprocess.abnormalAbort),
        dumps:counts(() => api.subprocess.crashesWithDump),
        errors:launchErrors(() => api.domParentprocess.processLaunchErrors.testGetValue()),
        legacy:launchErrors(() => Services.telemetry.getSnapshotForKeyedScalars("main",false)
                                 .parent["dom.parentprocess.process_launch_errors"]),
        sync:counts(() => api.domContentprocess.launchIsSync),
        success:read(() => integer(api.process.childLaunch.testGetValue()?.count ?? 0)),
        early:read(() => integer(api.domContentprocess.buildIdMismatchFalsePositive.testGetValue() ?? 0)),
        frames
    };
})()"""


# Closed vocabulary. Never print raw messages, process identifiers, paths, or URLs.
ALLOWED = frozenset("""
    tab aux unknown SpawnTarget CreateProcess InitializeChannel BadPipeType DuplicateHandle
    LaunchApp Bootstrap SetSecurityLevel ResumeThread CreateJob Attach mPolicy sBrokerService
    CreateFile Handle CreatePipe MapView Setup Security Sandbox Channel Init Policy other
    loader remote parent launch crash ipc type process load crashed embed absent denied
    exception actor docshell manager create initial child context invalid frame tabbrowser
    custom session startup extension content
""".split())
FIELDS = "init frame attached remote global process discarded crashed web actors glean launch abnormal dumps errors legacy sync success early frames".split()


def safe(value, depth=0):
    if depth > 5:
        return None
    if isinstance(value, bool):
        return value
    if isinstance(value, int) and 0 <= value <= 0xffffffff:
        return value
    if isinstance(value, str) and value in ALLOWED:
        return value
    if isinstance(value, list):
        return [safe(v, depth+1) for v in value[:16]]
    return None


def snapshot(browser):
    deadline = time.monotonic() + 4
    tree = browser.call("browsingContext.getTree", deadline=deadline,
                        **{"moz:scope": "chrome", "maxDepth": 0})
    windows = [v for v in tree["contexts"] if v.get("url") == "chrome://browser/content/browser.xhtml"]
    if len(windows) != 1:
        return None
    data = browser.evaluate(windows[0]["context"], SNAPSHOT, deadline=deadline)
    return {f: safe(data.get(f)) for f in FIELDS}


def classify(directory):
    # Read only files created by this disposable attempt and only before browser.close.
    # Restrict native logging to process selection, launch, rejection and early exit.
    try:
        blobs = []
        for f in sorted(directory.glob("parent*"))[:8]:
            if f.is_file():
                with f.open("rb") as stream:
                    blobs.append(stream.read(256 * 1024))
        log = b"\n".join(blobs).decode("utf-8", "ignore")
        events = {
            "requested": r"GetNewOrUsedProcess for type web\b",
            "immediate": r"Launching new process immediately for type web\b",
            "preallocated": r"Adopted preallocated process .*? for type web\b",
            "reuse": r"GetUsedProcess: Reused process .*? for web\b",
            "tabCreated": r"\+\+PROCESS .*?\[type = (?:tab|content)\]",
            "tabGone": r"--PROCESS .*?\[type = (?:tab|content)\]",
            "rejected": r"failed to launch child in the parent|WaitForLaunchAsync: async, rejected",
            "processDead": r"Marking ContentProcess .*? as dead",
            "shutting": r"ShutDownProcess: id=",
            "launchError": r"failed to launch (?:tab|content) subprocess",
            "ipcError": r"IPC error|channel error|ipc channel.*closed",
            "crash": r"process.*(?:crashed|abnormal shutdown)|crash reason",
            "failedInit": r"failed to initialize child in the parent",
            "resource": r"out of memory|commitment limit|insufficient memory",
            "actorLost": r"destroying Subprocess in ActorDestroy",
        }
        result = {k: min(100,len(re.findall(pattern, log, re.I))) for k,pattern in events.items()}
        result = {k:n for k,n in result.items() if n}
        result["read"] = bool(log)
        for tag in ("SpawnTarget","CreateProcess","InitializeChannel","DuplicateHandle","ResumeThread"):
            if re.search(r"Failed to launch .{0,80}@" + r".{0,80}" + tag, log, re.I):
                result[tag] = True
        errors = re.findall(r"Failed to launch (?:tab|content) subprocess .{0,125}?\(Error:\s*(-?\d{1,12})\)",log,re.I)
        if errors:
            result["codes"] = [int(x) & 0xffffffff for x in errors[:4]]
        return result
    except Exception:
        return None


def problem(exc):
    if isinstance(exc, TimeoutError):
        return "timeout"
    if isinstance(exc, firefox.DriverError):
        return "driver"
    if isinstance(exc, OSError):
        return "system"
    if isinstance(exc, AssertionError):
        return "check"
    return "other"


def observe(index, instrument):
    row = dict(index=index, traced=instrument, attempts=[])
    args = SimpleNamespace(firefox=Path(os.environ["FIREFOX"]), case="inherit",
                           addon=Path("src").resolve(), protocol="http", headed=False,
                           doh=False, default_c=False, no_speculation=False)
    open_process = firefox.subprocess.Popen
    pause = firefox.windows_startup_pause
    check = firefox.initial_tab_ready
    start = time.monotonic()
    directory = None

    def now():
        return round(1000 * (time.monotonic() - start))

    def capture(command, **options):
        nonlocal directory
        row["attempts"].append(dict(start=now()))
        if not instrument:
            return open_process(command, **options)
        profile = Path(command[command.index("--profile")+1])
        directory = profile.parent / ("signals-" + str(len(row["attempts"])))
        directory.mkdir()
        options["env"] = dict(options["env"], MOZ_LOG="Process:5,ChildProcessLifecycle:5,sync",
                              MOZ_LOG_FILE=str(directory / "parent-log"))
        # No raw file is copied out of the disposable profile's temporary root.
        with (directory / "parent-output").open("wb") as stream:
            return open_process(command, **dict(options, stderr=stream))

    def wait():
        t = row["attempts"][-1]
        t["port"] = now()
        pause()
        t["connect"] = now()

    def inspect(browser, report, **kwargs):
        t = row["attempts"][-1]
        t["session"] = now()
        ok = check(browser, report, **kwargs)
        t.update(ok=ok, first=report["first"], last=report["last"],
                 samples=report["samples"], decision=now())
        # No diagnostic query runs before the existing readiness decision.
        if instrument:
            t["native"] = classify(directory)
        t["state"] = snapshot(browser)
        if not ok:
            # Give an abnormal-exit notification time to arrive. Never turn a miss into a pass.
            time.sleep(max(0,(t["port"] + 4500 - now()) / 1000))
            tabs = browser.tabs()
            t["late"] = "empty" if not tabs else "null" if tabs[0]["context"] is None else "id"
            t["later"] = snapshot(browser)
            if instrument:
                t["lateNative"] = classify(directory)
        return ok

    with redirect_stderr(StringIO()), redirect_stdout(StringIO()):
        try:
            with (Lab() as lab, patch.object(firefox.subprocess, "Popen", capture),
                  patch.object(firefox, "windows_startup_pause", wait),
                  patch.object(firefox, "initial_tab_ready", inspect),
                  firefox.session(lab, args)):
                row["versionOK"] = lab.hits(kind="firefox")[0]["version"] == "162.0.2"
                require(row["versionOK"], "Unexpected Firefox build")
                require(all(t.get("state") for t in row["attempts"]), "Observation unavailable")
        except Exception as exc:
            row["error"] = problem(exc)
    return row


def main():
    require(os.name == "nt", "Windows required")
    worker = int(os.environ["WORKER"])
    require(worker in range(1,5), "Unexpected worker")
    rng = random.Random(76000 + worker)
    limit = time.monotonic() + 870
    failures = processes = first_misses = 0
    for block in range(16):
        order = [False, True] * 4
        rng.shuffle(order)
        for position, instrument in enumerate(order):
            if time.monotonic() >= limit or failures >= 3 or processes >= 180:
                sys.exit("Stopping at the investigation bound")
            row = observe(block * 8 + position + 1, instrument)
            print("OBS",json.dumps(row, separators=(",",":")),flush=True)
            processes += len(row["attempts"])
            if "error" in row:
                failures += 1
            if row["attempts"] and row["attempts"][0].get("ok") is False:
                first_misses += 1
    print("128 profiles,",processes,"attempts,",first_misses,"first misses,",failures,"errors")
    sys.exit(int(failures != 0))


if __name__ == "__main__":
    main()
