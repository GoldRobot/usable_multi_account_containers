"""Compare an immediate WebDriver connection and a two-second delay in matched pairs."""
import json
import os
from pathlib import Path
import sys
import random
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
                // Fixed categories only. Never return console text.
                const signals = [];
                try {
                    const messages = Services.console.getMessageArray().map(m => m.message || "");
                    for (const [label, pattern] of [
                        ["launch", /failed to (launch|start).*(process|subprocess)|process launch fail/i],
                        ["crash", /content process.*crash|abnormal shutdown|tabcrashed/i],
                        ["ipc", /ipc error|channel error|ipc channel.*closed/i],
                        ["frame", /frame.?loader|remotetab|browserparent/i],
                    ]) {
                        if (messages.some(m => pattern.test(m))) signals.push(label);
                    }
                } catch { signals.push("unavailable"); }
                return {
                    signals, tabs: window.gBrowser?.tabs?.length,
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


def observe(pair, position, pause):
    start = time.perf_counter()
    attempts = []
    record = dict(pair=pair, position=position, pause=pause, attempts=attempts)
    args = SimpleNamespace(firefox=Path(os.environ["FIREFOX"]), case="inherit",
                           addon=Path("src").resolve(), protocol="http", headed=False,
                           doh=False, default_c=False, no_speculation=False)
    open_socket = firefox.connect
    check_startup = firefox.initial_tab_ready

    def now():
        return round(1000 * (time.perf_counter() - start))

    def connect(*args, **kwargs):
        # The only intervention before the readiness decision.
        attempts.append(dict(port=now()))
        if pause:
            time.sleep(pause)
        attempts[-1]["connect"] = now()
        return open_socket(*args, **kwargs)

    def check(browser, report, *, windows, restart):
        t = attempts[-1]
        t["session"] = now()
        tabs = browser.tabs

        def read_tree():
            tree = tabs()
            if "first" not in t:
                t.update(first=now(), count=len(tree), shape=shape(tree),
                         blank=bool(tree) and tree[0].get("url") == "about:blank")
            return tree

        with patch.object(browser, "tabs", read_tree):
            ok = check_startup(browser, report, windows=windows, restart=restart)
        # Freeze the measured result before any additional observation.
        t.update(ok=ok, decision=now(), samples=report["samples"], last=report["last"])
        try:
            t["state"] = inspect_window(browser)
            if not ok:
                # Detect late recovery without changing the result or creating a tab.
                time.sleep(max(0, (t["port"] + 3500 - now()) / 1000))
                t["late"] = shape(tabs())
                t["lateAt"] = now()
                t["lateState"] = inspect_window(browser)
        except Exception as exc:
            t["observerError"] = type(exc).__name__
        return ok

    try:
        with (Lab() as lab, patch.object(firefox, "connect", connect),
              patch.object(firefox, "initial_tab_ready", check),
              firefox.session(lab, args) as browser):
            record["version"] = lab.hits(kind="firefox")[0]["version"]
            require(record["version"] == "162.0.2", "Mismatched Firefox version")
            record["ready"] = now()
    except Exception as exc:
        record["error"] = type(exc).__name__
    record["end"] = now()
    print("PAIR", json.dumps(record, separators=(",", ":")), flush=True)
    return record


def order(worker):
    # Balance which arm goes first in every eight pairs to limit drift.
    seed = random.Random(44000 + worker)
    for _ in range(8):
        block = [0, 2] * 4
        seed.shuffle(block)
        yield from block


def main():
    require(os.name == "nt", "Windows only")
    worker = int(os.environ["WORKER"])
    limit = time.perf_counter() + 810
    failures = 0
    processes = 0
    for pair, first in enumerate(order(worker), 1):
        if time.perf_counter() > limit or failures >= 3 or processes >= 180:
            sys.exit("Stopping at the investigation bound")
        for position, pause in enumerate([first, 2-first], 1):
            row = observe(pair, position, pause)
            processes += len(row["attempts"])
            if "error" in row:
                failures += 1
    print("64 pairs,", processes, "connections,", failures, "failed sessions")
    sys.exit(int(failures != 0))


if __name__ == "__main__":
    main()
