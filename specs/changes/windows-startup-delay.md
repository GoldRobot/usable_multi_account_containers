# Reduce unusable Windows Firefox starts

**Status** · Decided on 25 December 2026

**Requirements** · [REL-004](../releases.md#rel-004-firefox-trial-evidence), [REL-002 and REL-003](../releases.md#rel-002-signing-and-publication)

**Owner decision** · Restore the Windows pause, retain readiness and bounded recovery, add safe failure evidence, separate reliability counts and keep the timing comparison manual. Verify both systems and merge without releasing.

## Problem and scope

During [verification](firefox-startup.md), 15 of 63 fresh Windows sessions needed 17 replacement processes. In the [four-runner comparison](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51787137445), first launches failed on 15 of 256 immediate connections and 5 of 256 delayed connections. One delayed connection timed out before the first tree read. All 22 null IDs including replacement attempts lacked a remote tab and an active document. The underlying Firefox trigger is unresolved.

Only the disposable test launcher, evidence and manual diagnostic change. Preserve extension code, permissions, installation and upgrade behavior, saved settings, proxies, backups, packaging and signing. Keep all functional deadlines and cases.

## Acceptance examples

| Requirement | Given | When | Then | Check |
| --- | --- | --- | --- | --- |
| REL-004 | A new process advertises a port | Opening WebDriver | Wait two seconds once on Windows, including replacements. Connect immediately on Linux | Clock and connection order |
| REL-004 | A missing first ID | Sampling for half a second on Windows | Accept a late original ID only with a complete blank document and stable identity. A persistent miss permits a clean exit and at most five launches | Transient, recovery, exhaustion and document controls |
| REL-002, REL-003 | A signed restart | The first ID is missing | Preserve the one Windows pause, 15-second window and original process and profile. Never repeat a restart or test | Restart controls and live updates |
| REL-004 | A confirmed missing ID | Collecting browser state | Record fixed fields only. An unavailable observation cannot establish readiness or excuse a transport failure | Redaction and unavailable observer controls |
| REL-004 | One session loses two processes or a socket fails | Counting reliability | Count one first failure, actual replacements, connection failures and exhaustion separately. Keep restart totals separate | Scripted outcomes and log totals |
| REL-004 | A maintainer requests a comparison | Running the manual workflow | Use balanced pairs of disposable Windows profiles with one delay per launch. Retain every error and fail the job on a failed session | Order, limits, outcomes and workflow checks |

## Plan and tasks

1. Establish the baseline. Add failing controls for timing, privacy, accounting and the manual diagnostic.
2. Change the Windows connection point and startup evidence. Keep functional paths and release gates intact.
3. Use the same launcher for the isolated timing comparison. Update the requirements and lab guide.
4. Run all suites, compare test inventory and packages, check real Firefox and existing signed releases on Linux and Windows, then recheck the merge.

## Results

Baseline on [44de0db](https://github.com/GoldRobot/usable_multi_account_containers/commit/44de0dbf5e505e6bf7c086aef7c4948c7d4b87d4) passed 300 Node, 25 browser harness and six release tool tests.
