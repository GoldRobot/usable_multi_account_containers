# Observe both Sync downloads in Firefox

**Status** · Implemented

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
- [ ] Exercise the regression and failure cases, verify both platforms and recheck the merge.

## Results

With Firefox 162.0.2 on Linux, delaying only the passive event recording by 200 ms in a disposable copy reproduced the old assertion. The updated trial passed with ordinary timing and with both event recordings delayed. Suppressing only the blocked callback failed with `blocked missing` at the one-second deadline. The temporary changes to event delivery are excluded from the repository.

Local `npm test` and `python3 -m unittest discover` with `-s tests/browser` and `-s tests/release` passed. Comparing test names retained all 344 original checks and added 10 browser harness tests. The standalone spec check and unsigned build passed. Both `tests/browser/settings_sync.py` and `tests/browser/sync_pair.py` passed with `--firefox <path> --addon src` in disposable profiles. The trials simulate Sync delivery and use real Firefox storage, requests and downloads.

If the detector fails, use the phase, outcome and timing to isolate the missing evidence. Revert the test change if needed. Keep all routing and network checks in place.
