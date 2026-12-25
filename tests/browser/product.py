"""Product lab. One fresh profile per command, no synthetic add-on."""
import argparse
import json
from pathlib import Path
import sys
import time

from firefox import session
from scenarios import CASES, configure, scenario, audit
from lab import Lab, require


def calibrate(driver, lab, args):
    ctx = driver.tabs()[0]["context"]
    driver.go(ctx, lab.url("control", "dns-check"))
    require(lab.hits(endpoint="direct", path="dns-check"), "Browser direct control")
    if args.doh:
        require(lab.hits(kind="lookup", host=lab.hosts["control"], rr=1), "Browser DoH control")
    if args.default_c:
        driver.go(ctx, lab.url("other", "c-check", "control"))
        require(lab.hits(endpoint="C", path="c-check"), "Browser default C control")
    driver.go(ctx, "about:blank")
    lab.record("runner", "browser-calibrated")
    return ctx


def run(args, lab):
    with session(lab, args) as browser:
        blank = calibrate(browser, lab, args)
        if args.case == "control":
            return
        if args.case == "hint-control":
            initial = len(lab.hits(endpoint="direct", kind="accept"))
            browser.go(blank, lab.url("control", "preconnect", "control"))
            time.sleep(args.observe)
            require(len(lab.hits(endpoint="direct", kind="accept")) > initial,
                    "Unextended Firefox did not make a detectable preconnect")
            require(not lab.hits(host=lab.hosts["hint"], kind="request"), "Unexpected hint request")
            return
        try:
            browser.install(args.addon)
            configure(browser, lab, args)
            lab.record("runner", "configured")
            browser.trace.watch(browser)
            browser.trace.phase = "scenario"
            browser.trace.mark("configured")
            scenario(browser, lab, blank, args)
            browser.trace.phase = "audit"
        finally:
            audit(lab, args)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--firefox", required=True, type=Path)
    parser.add_argument("--addon", type=Path, default=Path("dist/umac-0.1.0.xpi"))
    parser.add_argument("--case", default="control", choices=CASES)
    parser.add_argument("--immediate", action="store_true",
                        help="Start native priority navigations immediately after tab creation")
    parser.add_argument("--normal", action="store_true", help="No custom proxy, exercise routing only")
    parser.add_argument("--protocol", choices=["http","https","socks4","socks5"], default="http")
    parser.add_argument("--headed", action="store_true")
    parser.add_argument("--default-c", action="store_true")
    parser.add_argument("--no-speculation", action="store_true")
    parser.add_argument("--doh", action="store_true")
    parser.add_argument("--certutil", default="certutil", help="Path to NSS certutil")
    parser.add_argument("--observe", type=float, default=3.0)
    args = parser.parse_args()
    args.addon = args.addon.resolve()
    if args.immediate and args.case != "native":
        parser.error("--immediate is only for the native priority trial")
    if args.case == "unknown":
        args.default_c = True
    require(args.observe > 0, "positive observation window required")
    if args.normal and args.case in ("stop-b", "timeout-b", "missing", "accounts", "settings", "denied", "native", "invalid", "unknown"):
        parser.error("This scenario requires a proxy")
    if args.case in ("connect", "connect-accounts") and (args.normal or args.protocol not in ("http", "https")):
        parser.error("CONNECT requires HTTP or HTTPS proxy")
    if args.case == "invalid" and args.protocol == "socks4":
        parser.error("SOCKS4a has no password")
    with Lab() as lab:
        lab.record("runner", "start", case=args.case, defaultC=args.default_c, doh=args.doh,
                   protocol=args.protocol, normal=args.normal, zero=args.no_speculation, window=args.observe)
        try:
            run(args, lab)
        finally:
            print(json.dumps(lab.events, indent=1))
    print("Completed scoped observations for", args.case, file=sys.stderr)


if __name__ == "__main__":
    main()
