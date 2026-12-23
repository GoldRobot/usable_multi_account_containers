"""CI trials of the unsigned candidate in fresh Firefox profiles."""
import argparse
import os
from pathlib import Path
import subprocess
import sys

CASES = ["native", "inherit", "navigate", "settings", "cookies", "cancel", "stop-b --default-c",
         "invalid --default-c --protocol http", "invalid --default-c --protocol socks5",
         "accounts --protocol http", "accounts --protocol socks4", "accounts --protocol socks5"]
TLS = ["accounts --protocol https", "connect-accounts --protocol https"]


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--firefox", required=True, type=Path)
    args = parser.parse_args()
    package, = Path("dist/candidate").glob("*.xpi")
    # Mozilla NSS certutil is installed only on the Linux runner.
    tls = os.name != "nt"
    cases = CASES + (TLS if tls else [])
    failed = []
    for i, case in enumerate(cases, 1):
        print(f"Trial {i}/{len(cases)}: {case}", flush=True)
        cmd = [sys.executable, "tests/browser/product.py", "--firefox", args.firefox,
               "--addon", package, "--case", *case.split()]
        if tls:
            cmd.append("--doh")
        result = subprocess.run(cmd, stdout=subprocess.DEVNULL)
        if result.returncode:
            failed.append(case)
    common = ["--firefox", args.firefox, "--addon", package]
    for script, flags in [("tests/browser/address.py", ["--rules"] if tls else ["--rules", "--local-dns"]),
                          ("tests/ui_smoke.py", [])]:
        print(f"Testing {script} {' '.join(flags)}", flush=True)
        if subprocess.run([sys.executable, script, *common, *flags], stdout=subprocess.DEVNULL).returncode:
            failed.append(script)
    if failed:
        sys.exit("Failed Firefox trials: " + ", ".join(failed))


if __name__ == "__main__":
    main()
