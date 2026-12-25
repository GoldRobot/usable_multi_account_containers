"""Bounded Windows startup experiment. Disposable profiles, no extension or navigation."""
import json
import os
from pathlib import Path
import sys
import tempfile
import time
from types import SimpleNamespace
from unittest.mock import patch

# Import the unchanged launcher from the pinned checkout, not the probe branch.
sys.path.insert(0, str(Path("tests/browser").resolve()))
import firefox
from lab import Lab, require


def shape(tabs):
    if not tabs:
        return "empty"
    first = tabs[0]
    if "context" not in first:
        return "omitted"
    if first["context"] is None:
        return "null"
    if not isinstance(first["context"], str) or not first["context"]:
        return "invalid"
    return "id"


def inspect_window(browser):
    # Use the same state flags for both healthy and missing IDs. No identifiers or addresses.
    windows = browser.call("browsingContext.getTree", **{"moz:scope": "chrome", "maxDepth": 0})
    result = []
    for window in windows["contexts"]:
        if window.get("context") and window.get("url", "").endswith("browser.xhtml"):
            result.append(browser.evaluate(window["context"], """(() => {
                const b = window.gBrowser?.selectedBrowser;
                const c = b?.browsingContext;
                const read = test => {
                    try { return !!test(); } catch { return null; }
                };
                return {
                    tabs: window.gBrowser?.tabs?.length,
                    initialized: !!window.gBrowserInit?.delayedStartupFinished,
                    selected: !!b, key: !!b?.permanentKey,
                    context: !!c, embedded: !!b && c?.embedderElement === b,
                    global: !!c?.currentWindowGlobal,
                    anyEmbedder: !!c?.top?.embedderElement,
                    remote: !!b?.isRemoteBrowser,
                    connected: !!b?.isConnected,
                    loader: read(() => b.frameLoader),
                    remoteTab: read(() => b.frameLoader.remoteTab),
                    discarded: read(() => c.isDiscarded),
                    crashed: read(() => window.gBrowser.selectedTab.hasAttribute("crashed")),
                    pending: read(() => window.gBrowser.selectedTab.hasAttribute("pending")),
                    hasChild: read(() => c.currentWindowGlobal.osPid > 0),
                    isWeb: read(() => b.remoteType === "web"),
                    blank: b?.currentURI?.spec === "about:blank"
                };
            })()"""))
    return result


def observe(index, output):
    start = time.perf_counter()
    attempts = []
    record = dict(index=index, output=output, attempts=attempts)
    args = SimpleNamespace(firefox=Path(os.environ["FIREFOX"]), case="inherit",
                           addon=Path("src").resolve(), protocol="http", headed=False,
                           doh=False, default_c=False, no_speculation=False)
    popen = firefox.subprocess.Popen
    streams = []

    def capture(*args, **kwargs):
        # Keep browser output private. Only count fixed categories per process.
        if output == "file":
            stream = tempfile.TemporaryFile()
            streams.append(stream)
            kwargs.update(stdout=stream, stderr=stream)
        else:
            require(kwargs["stdout"] == kwargs["stderr"] == firefox.subprocess.DEVNULL,
                    "Expected the standard disposable launch settings")
        return popen(*args, **kwargs)

    def now():
        return round(1000 * (time.perf_counter() - start))

    def initial(browser):
        nonlocal tab
        tabs = browser.tabs()
        tab = tabs[0].get("context") if tabs else None
        check = dict(first=now(), count=len(tabs), shape=shape(tabs))
        attempts.append(check)
        check["state"] = inspect_window(browser)
        if not tab:
            time.sleep(0.25)
            check["repeat"] = shape(browser.tabs())
            check["repeatState"] = inspect_window(browser)
        # Preserve the exact decision on the first tree, including relaunches.
        return tab

    tab = None
    try:
        with (Lab() as lab, patch.object(firefox.subprocess, "Popen", capture),
              patch.object(firefox.Browser, "initial_context", initial),
              firefox.session(lab, args) as browser):
            record["version"] = lab.hits(kind="firefox")[0]["version"]
            record["usable"] = browser.evaluate(tab, "location.href === 'about:blank'")
            current = browser.tabs()
            record["stable"] = bool(current) and current[0].get("context") == tab
            record["checked"] = now()
    except Exception as exc:
        record["error"] = type(exc).__name__
    finally:
        record["signals"] = []
        for stream in streams:
            with stream:
                stream.seek(0)
                data = stream.read(1024 * 1024).lower()
            record["signals"].append([key for key in (
                "process launch failed", "failed to launch", "could not launch", "crash",
                "ipc error", "channel error", "access denied", "failed to load",
                "content process", "minidump", "exception", "abnormal", "fatal",
                "assertion", "javascript error", "couldn't load", "failed to create",
                "sandbox", "failed to start", "error", "warning", "bidi") if key.encode() in data])
    record["end"] = now()
    print("PROFILE", json.dumps(record, separators=(",", ":")), flush=True)
    return record


def main():
    require(os.name == "nt", "Windows only")
    limit = time.perf_counter() + 390
    failures = 0
    launches = 0
    # Balanced order within each block. Keep the two-second pause for both.
    for i in range(64):
        if time.perf_counter() > limit or failures >= 3 or launches >= 76:
            sys.exit("Stopping at the investigation bound")
        row = observe(i + 1, ('discard', 'file', 'file', 'discard')[i % 4])
        launches += len(row["attempts"])
        if "error" in row or not row.get("usable") or not row.get("stable"):
            failures += 1
    print("64 profiles,", launches, "processes,", failures, "failed usability or startup checks")
    sys.exit(int(failures != 0))


if __name__ == "__main__":
    main()
