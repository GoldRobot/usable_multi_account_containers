# Windows Firefox test output

**Status** · Implemented on 25 December 2026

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
