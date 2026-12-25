"""Bounded Windows startup experiment. Disposable profiles, no extension or navigation."""
import json
import os
from pathlib import Path
import sys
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
    # Only for a prolonged miss. Record state flags, never identifiers or addresses.
    windows = browser.call("browsingContext.getTree", **{"moz:scope": "chrome", "maxDepth": 0})
    result = []
    for window in windows["contexts"]:
        if window.get("context") and window.get("url", "").endswith("browser.xhtml"):
            result.append(browser.evaluate(window["context"], """(() => {
                const b = window.gBrowser?.selectedBrowser;
                const c = b?.browsingContext;
                return {
                    tabs: window.gBrowser?.tabs?.length,
                    initialized: !!window.gBrowserInit?.delayedStartupFinished,
                    selected: !!b, key: !!b?.permanentKey,
                    context: !!c, embedded: !!b && c?.embedderElement === b,
                    global: !!c?.currentWindowGlobal,
                    blank: b?.currentURI?.spec === "about:blank"
                };
            })()"""))
    return result


def launch(index, pause):
    start = time.perf_counter()
    record = dict(index=index, pause=pause)
    args = SimpleNamespace(firefox=Path(os.environ["FIREFOX"]), case="inherit",
                           addon=Path("src").resolve(), protocol="http", headed=False,
                           doh=False, default_c=False, no_speculation=False)

    def now():
        return round(1000 * (time.perf_counter() - start))

    def delay(seconds):
        if seconds == 2:
            require("port" not in record, "Unexpected second process")
            record["port"] = now()
            if pause:
                time.sleep(seconds)
        else:
            time.sleep(seconds)

    def context(browser):
        record["session"] = now()
        tabs = browser.tabs()
        record.update(first=now(), count=len(tabs), shape=shape(tabs),
                      otherIds=sum(bool(t.get("context")) for t in tabs[1:]),
                      firstBlank=bool(tabs) and tabs[0].get("url") == "about:blank")
        # No browser.close, new session, new tab or extension installation while waiting.
        limit = time.perf_counter() + 15
        samples = 1
        while shape(tabs) != "id":
            if time.perf_counter() >= limit:
                record.update(last=shape(tabs), samples=samples, expired=now())
                browser.call("browser.close")
                raise TimeoutError("No usable first context in the original session")
            if now() - record["first"] >= 250 and "window" not in record:
                try:
                    record["window"] = inspect_window(browser)
                except Exception as exc:
                    record["window"] = type(exc).__name__
            time.sleep(0.05)
            tabs = browser.tabs()
            samples += 1
        record.update(ready=now(), samples=samples, finalCount=len(tabs))
        return tabs[0]["context"]

    def initial(browser):
        nonlocal tab
        tab = context(browser)
        return tab

    tab = None
    clock = SimpleNamespace(monotonic=time.monotonic, sleep=delay)
    try:
        with (Lab() as lab, patch.object(firefox, "time", clock),
              patch.object(firefox.Browser, "initial_context", initial),
              firefox.session(lab, args) as browser):
            record["version"] = lab.hits(kind="firefox")[0]["version"]
            record["usable"] = browser.evaluate(tab, "location.href === 'about:blank'")
            current = browser.tabs()
            record["stable"] = bool(current) and current[0].get("context") == tab
            record["checked"] = now()
    except Exception as exc:
        record["error"] = type(exc).__name__
    record["end"] = now()
    print("STARTUP", json.dumps(record, separators=(",", ":")), flush=True)
    return record


def main():
    require(os.name == "nt", "Windows only")
    limit = time.perf_counter() + 510
    failures = 0
    launch_errors = 0
    for i in range(64):
        if time.perf_counter() > limit or launch_errors >= 4:
            sys.exit("Stopping at the investigation bound")
        row = launch(i + 1, (2, 0, 0, 2)[i % 4])
        launch_errors += "error" in row and "first" not in row
        if "error" in row or not row.get("usable") or not row.get("stable"):
            failures += 1
    print("64 launches,", failures, "failed usability or startup checks")
    sys.exit(int(failures != 0))


if __name__ == "__main__":
    main()
