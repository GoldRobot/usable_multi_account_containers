# Reduce unusable Windows Firefox starts

**Status** · Verified on Ubuntu 24.04 and Windows Server 2025 on 25 December 2026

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

Before the change the clock recorded an immediate Windows connection. The new tests also exposed missing window evidence and counters, an unreported process creation error and a failed restart counted as exhausted recovery.

## Verification

The [candidate](https://github.com/GoldRobot/usable_multi_account_containers/commit/9208aa3df05abb497e09dda3d631f479750dfa58) passed `npm test`, `python3 -m unittest discover -s tests/browser` and `python3 -m unittest discover -s tests/release` locally and in [both CI jobs](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51789580616). Clean checkouts retained all 331 original test names and added ten browser harness tests. Local `npm run lint` and `python3 tools/build.py` passed. Staging both revisions with `python3 tools/release.py build v0.2.8` produced identical contents across 29 files. The ten existing workflows were unchanged. A separate local check of 29 combinations of replacements, socket errors, invalid replies and terminal outcomes confirmed the counters against actual process starts.

[Linux](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51789580747/job/160107550058) and [Windows](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51789580747/job/160107550278) completed 17 and 15 candidate trials respectively in Firefox 162.0.2. Both jobs verified all 24 first requests and container IDs in the address trial.

The [separate read-only checks](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51789651709) used the published packages. Both systems passed signed 0.2.8 install and restart, Firefox priority, signed file upgrade from 0.2.7 and Nightly subdomain import. Firefox fetched the public feed, installed the expected 0.2.8 package and retained settings through restart with enabled rules on [Linux](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51789651709/job/160107772805) and [Windows](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51789651709/job/160107772325) and inactive rules on [Linux](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51789651709/job/160107772631) and [Windows](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51789651709/job/160107772738).

The table combines the candidate and eight signed jobs. Totals from `python3 tests/browser/diagnostics.py` matched an independent count of process records. Each functional scenario ran once.

| Platform | Fresh sessions | First failures | Replacements | Recovered | Connection errors | Exhausted | Single-process restarts |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Ubuntu 24.04 | 65 | 0 | 0 | 0 | 0 | 0 | 5 |
| Windows Server 2025 | 63 | 5 | 5 | 5 | 0 | 0 | 5 |

All five discarded starts returned a null first ID and lacked the browser attachment, remote tab and active document. Each replacement followed a clean exit before setup. These runs establish recovery and coverage. They cannot establish a new long-term failure rate. Investigate terminal failures with the [lab guide](../../docs/lab.md#diagnosing-a-firefox-trial-failure) before repeating a job.

A separate [one-block test](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51789651709/job/160107772504) of the manual diagnostic recorded eight immediate and eight delayed Windows profiles, with four of each order. The observed port-to-connection intervals were 0 and 2,000 ms. All 16 first tabs were usable. This sample is excluded from the table. The full four-runner workflow remains manual. No release, migration or user action is required.
