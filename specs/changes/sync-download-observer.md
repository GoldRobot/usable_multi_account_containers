# Observe both Sync downloads in Firefox

**Status** · Verified on Ubuntu 24.04 and Windows Server 2025 on 25 December 2026

**Requirements** · [SYNC-005](../sync.md#sync-005-local-proxy-configuration) · [NET-002](../network.md#net-002-downloads-without-a-tab) · [REL-004](../releases.md#rel-004-firefox-trial-evidence)

**Owner decision** · 2026-12-25. Approved all six improvements, Linux and Windows verification and merge. No release.

## Problem and scope

Firefox can finish reporting a blocked download before the settings page receives its passive request notification. The single immediate read found no matching event in the [Linux trial](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51807060465/job/160163219611). In a local investigation six of 192 blocked downloads had an empty first read and an exact event on a later read. The historical job had no later sample, so its precise event timing is unknown.

Change the disposable Sync trial only. Keep the extension, permissions, stored settings, backups, upgrades, Firefox launch policy and routing behavior unchanged. Use synthetic data. Keep URLs, container identifiers, payloads and download errors out of observer diagnostics.

## Acceptance examples

| Requirement | Given | When | Then | Test or manual observation |
| --- | --- | --- | --- | --- |
| NET-002 | A named store before Sync | Firefox downloads the direct control once | The same listener sees exactly one tabless event for that URL and store, Firefox reports success, the direct title is present and the server sees one hit | `incoming`, `test_control_requires_success_content_and_one_hit` |
| SYNC-005 | Office is missing locally | Firefox blocks the second download before the callback arrives | Accept a later exact event within one second only with an unconfigured Office profile, no success, no title and zero lab hits | `test_delayed_callback_never_replays_download`, `test_block_requires_all_network_evidence` |
| REL-004 | Empty or unrelated evidence | The observation budget expires | Fail without replaying either download or Sync | `test_missing_or_unrelated_expires` |
| REL-004 | Invalid evidence or a driver failure | Reading either request | Fail immediately on malformed, duplicate or wrong tab/store evidence or a command error | `test_invalid_evidence_fails_immediately`, `test_command_failure_is_terminal` |

## Plan and tasks

- [x] Reproduce the race and add failing regression examples.
- [x] Install one passive listener before the control and prove it works on the control.
- [x] Read immediately, then poll only evidence at 10 ms intervals for at most one second per download.
- [x] Require a unique exact URL, integer tab ID of -1 and expected store for each request.
- [x] Preserve independent content, network and placeholder checks and require explicit Firefox success or failure.
- [x] Report sanitized timing and outcome for each observation.
- [x] Exercise the regression and failure cases, verify both platforms and recheck the merge tree.

## Results

With Firefox 162.0.2 on Linux, delaying only the passive event recording by 200 ms in a disposable copy reproduced the old assertion. The updated trial passed with ordinary timing and with both event recordings delayed. Suppressing only the blocked callback failed with `blocked missing` at the one-second deadline. The temporary changes to event delivery are excluded from the repository.

Local `npm test` and `python3 -m unittest discover` with `-s tests/browser` and `-s tests/release` passed. Comparing test names retained all 344 original checks and added 10 browser harness tests. The standalone spec check and unsigned build passed. Both `tests/browser/settings_sync.py` and `tests/browser/sync_pair.py` passed with `--firefox <path> --addon src` in disposable profiles. The trials simulate Sync delivery and use real Firefox storage, requests and downloads.

Separate disposable Linux trials injected a duplicate, a wrong tab ID and a wrong cookie store into the observer. Each failed on its first blocked read with the expected reason. The direct control passed in all three.

## Verification

The [candidate](https://github.com/GoldRobot/usable_multi_account_containers/commit/cd2d6bdd832bdf8450651691582bb6837890ae51) passed the [unit checks](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51812053851) on both systems with 300 Node, 48 browser harness and six release tool tests each. Both Firefox jobs passed on the first attempt using Firefox 162.0.2. Each ran the two Sync trials, with one control download and one blocked download in the settings trial.

| Candidate job | Browser scenarios | Control observation | Blocked observation | Blocked lab hits |
| --- | ---: | --- | --- | ---: |
| [Ubuntu 24.04](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51812053918/job/160179108335) | 17 | First read, 5.0 ms | First read, 23.3 ms | 0 |
| [Windows Server 2025](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51812053918/job/160179108616) | 15 | First read, 15.0 ms | Second read, 31.0 ms | 0 |

Times measure the wait through the matching WebDriver reply. The Windows job exercised the delayed path without injected timing. Both jobs verified Firefox's failed download, the missing Office configuration and the absence of a page title. The checks cannot establish how often callbacks will be delayed on other machines.

Local `npm run lint`, `python3 tools/build.py` and `python3 tools/release.py build v0.2.8` passed. Clean builds from the baseline and candidate had identical bytes in both unsigned packages, with all 29 files unchanged in each. The two GitHub runners reported the same candidate fingerprint. The merge adds only this verification record to the tested tree. No signing, publication or signed installation and update trials were requested.

If the detector fails, use the phase, outcome and timing to isolate the missing evidence. Revert the test change if needed. Keep all routing and network checks in place.
