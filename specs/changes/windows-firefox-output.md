# Windows Firefox test output

**Status** · Verified on Ubuntu 24.04 and Windows Server 2025 on 25 December 2026

**Requirements** · [REL-004](../releases.md#rel-004-firefox-trial-evidence), including the launch path for [signed installs and updates](../releases.md#rel-002-signing-and-publication)

**Owner decision** · Use configuration B from the [four-way comparison](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51795354228). Keep the Windows pause, bounded recovery and all functional checks.

## Problem and scope

With Firefox 162.0.2 on Windows, 17 of 256 fresh launches using the null device lacked a first context ID. All 17 recorded sandbox result 18 and Windows error 87 for tab and utility processes. Separate output files had zero misses in 256 launches. One diagnostic snapshot timed out after readiness in the null-device group. The comparison does not identify which process creation argument Windows rejected.

Change only the test launcher. Raw Firefox output can contain private data. Keep it outside profiles, CI logs and artifacts. Preserve Linux behavior, extension code, permissions, stored settings, backups, proxy behavior, release packaging and workflows.

## Acceptance examples

| Requirement | Given | When | Then | Check |
| --- | --- | --- | --- | --- |
| REL-004 | A Windows start, replacement or restart | Launching Firefox | Give each attempt two separate temporary files with extra Firefox logging off. Close the parent copies after spawn and remove the files after exit | Scripted launches and fresh Windows profiles |
| REL-004 | A failed spawn or connection | Unwinding the attempt | Clean up both streams, retain the failure and report only sanitized evidence | Failure controls |
| REL-004 | A Linux launch | Starting or restarting Firefox | Keep both streams on the null device and connect immediately | Linux launch controls and real trials |
| REL-002, REL-003 | An existing signed package | Installing and updating in disposable profiles | Verify the expected version and preserved settings across genuine single-process restarts | Published 0.2.7 and 0.2.8 on both systems |

## Plan and tasks

1. Reproduce the output handling gap with launcher tests against the existing code.
2. Isolate Windows output for the lifetime of each child. Keep the existing readiness and recovery logic.
3. Check unit coverage, candidate contents, real browser trials, signed restarts and Windows startup reliability. Separate fresh starts, replacements, restarts and terminal errors.

## Results

The baseline at [76bb63c](https://github.com/GoldRobot/usable_multi_account_containers/commit/76bb63c29566aa64dc37f2a7a0db419ef3b97ad1) passed 300 Node, 35 browser harness and six release tool tests.

The new Windows controls failed before implementation on null output and inherited logging settings. After the change, `npm test`, `python3 -m unittest discover -s tests/browser` and `python3 -m unittest discover -s tests/release` passed locally with 300, 38 and six tests respectively.

## Verification

Clean checkouts retained all 341 original tests and added three. Both [unit jobs](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51802968782) passed. Local `npm run lint` and `python3 tools/build.py` passed. Comparing the development builds and the staged `python3 tools/release.py build v0.2.8` packages with the baseline found identical contents in all 29 files of each package.

A separate local exercise covered 13 scripted outcomes, including a failure opening the second file, failed replacement, connection loss, exhausted recovery, unclean exit and failure after setup. Duplicated file handles remained writable until the simulated child exited. Each case removed all temporary output and retained its expected result.

The [candidate](https://github.com/GoldRobot/usable_multi_account_containers/commit/200b513ab74d63a415627b9dd03073908cf06fbe) ran 17 [Linux](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51802968773/job/160150222429) and 15 [Windows](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51802968773/job/160150223009) release trials in Firefox 162.0.2. Both address checks verified all 24 first requests and container IDs.

The [read-only checks](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51803163360) used the same launcher and existing signed packages. [Linux](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51803163360/job/160150835206) and [Windows](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51803163360/job/160150835525) passed 0.2.8 install and restart, file upgrade from 0.2.7 and Nightly subdomain import. Firefox assignment priority survived restart. On each OS Firefox fetched the public update feed, installed the expected 0.2.8 package and retained settings through restart with both enabled and inactive rules.

Counts from `tests/browser/diagnostics.py` matched the individual startup records. Each functional scenario ran once per configuration in the linked jobs. Each restart used one process. No session needed recovery or reported a connection error.

| Verification | Fresh sessions | First failures | Replacements | Restarts | Terminal failures |
| --- | ---: | ---: | ---: | ---: | ---: |
| Ubuntu 24.04 candidate and signed trials | 65 | 0 | 0 | 5 | 0 |
| Windows Server 2025 candidate and signed trials | 63 | 0 | 0 | 5 | 0 |
| Windows Server 2025 startup sample | 256 | 0 | 0 | 0 | 0 |

Four Windows runners each started 64 fresh Firefox 162.0.2 profiles with the normal launcher and two-second pause. Each profile had two distinct output files during the session. All temporary directories were gone after shutdown. Firefox recorded 2,302 successful child launches, zero launch failures and zero sandbox failures in these startup samples. The sample covers one build and runner image. Other environments can still fail, so keep the readiness, failure reporting and recovery rules in [REL-004](../releases.md#rel-004-firefox-trial-evidence).

To investigate a failure, use the [sanitized trial records](../../docs/lab.md#diagnosing-a-firefox-trial-failure). Reverting the launcher change requires no extension migration or release.
