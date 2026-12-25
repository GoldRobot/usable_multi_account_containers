"""Manual Windows diagnostic. Use the normal launcher without installing an add-on."""
import argparse
from contextlib import contextmanager
import json
import os
from pathlib import Path
import random
import time
from types import SimpleNamespace
from unittest.mock import patch

import firefox
from diagnostics import startup_window
from lab import Lab, require


def order(worker):
    """Four of each order in every block of eight pairs on each runner."""
    rng = random.Random(44000 + worker)
    for _ in range(8):
        block = [0, 2] * 4
        rng.shuffle(block)
        yield from block


@contextmanager
def timing(pause, attempts):
    """Change only the pre-connection pause. Record every replacement separately."""
    start = time.monotonic()
    normal_pause = firefox.windows_startup_pause
    ready = firefox.initial_tab_ready

    def now():
        return round(1000 * (time.monotonic() - start))

    def before_connect():
        attempts.append(dict(port=now()))
        if pause:
            normal_pause()
        attempts[-1]["connect"] = now()

    def check(browser, report, **options):
        attempt = attempts[-1]
        attempt["session"] = now()
        ok = ready(browser, report, **options)
        attempt.update(ok=ok, decision=now(), first=report["first"], last=report["last"],
                       samples=report["samples"])
        if ok:
            attempt["window"] = startup_window(browser)
        else:
            # This extra read never changes the launcher's original decision.
            attempt["window"] = report["window"]
            time.sleep(max(0, (attempt["port"] + 3500 - now()) / 1000))
            tabs = browser.tabs()
            attempt["late"] = "empty" if not tabs else "null" if tabs[0]["context"] is None else "id"
            attempt["lateAt"] = now()
            attempt["lateWindow"] = startup_window(browser)
        return ok

    with (patch.object(firefox, "windows_startup_pause", before_connect),
          patch.object(firefox, "initial_tab_ready", check)):
        yield


def observe(path, pause):
    args = SimpleNamespace(firefox=path, case="inherit", addon=Path("src").resolve(),
                           protocol="http", headed=False, doh=False, default_c=False, no_speculation=False)
    row = dict(attempts=[])
    try:
        with Lab() as lab, timing(pause, row["attempts"]), firefox.session(lab, args):
            row["version"] = lab.hits(kind="firefox")[0]["version"]
    except Exception as error:
        # Preserve a failed trial without printing raw messages or profile data.
        row["error"] = type(error).__name__
    return row


def compare(path, worker, pairs=64):
    require(pairs in range(8, 65, 8), "Expected one to eight complete blocks")
    deadline = time.monotonic() + 810
    totals = {p: dict(sessions=0, first_failures=0, replacements=0, failed=0) for p in (0, 2)}
    for pair, first in enumerate(order(worker), 1):
        if pair > pairs:
            break
        # Finish a pair together, then check the investigation bounds.
        if (time.monotonic() >= deadline or sum(t["failed"] for t in totals.values()) >= 3 or
                sum(t["sessions"] + t["replacements"] for t in totals.values()) >= 180):
            raise SystemExit("Stopped at the investigation bound")
        for position, pause in enumerate((first, 2 - first), 1):
            row = observe(path, pause)
            attempts = row["attempts"]
            t = totals[pause]
            t["sessions"] += 1
            t["first_failures"] += int(not attempts or not attempts[0].get("ok"))
            t["replacements"] += max(0, len(attempts) - 1)
            t["failed"] += int("error" in row)
            print("PAIR", json.dumps(dict(pair=pair, position=position, pause=pause, **row),
                                     separators=(",", ":")), flush=True)
    print("Comparison", json.dumps(totals), flush=True)
    if any(t["failed"] for t in totals.values()):
        raise SystemExit("Firefox startup comparison had failed sessions")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--firefox", required=True, type=Path)
    parser.add_argument("--worker", required=True, type=int, choices=range(1, 5))
    parser.add_argument("--pairs", type=int, default=64, choices=range(8, 65, 8))
    args = parser.parse_args()
    require(os.name == "nt", "Windows only")
    compare(args.firefox, args.worker, args.pairs)
