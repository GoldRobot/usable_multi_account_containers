# Check the first Firefox tab before running a trial

**Status** · Implemented on 25 December 2026

**Requirements** · [REL-004](../releases.md#rel-004-firefox-trial-evidence), [REL-002 and REL-003](../releases.md)

**Owner decision** · Implement the six startup improvements, retain regression coverage, verify on Linux and Windows and merge into master. Leave the published version unchanged.

## Problem and scope

The [Windows verifier](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51778329682/job/160071634784) replaced five fresh Firefox processes before testing. The launcher slept for two seconds and treated the first empty list or missing ID alike. A valid ID alone let setup proceed.

In the [startup experiment](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51781077729), five of 64 launches without an add-on returned one blank tab with a null ID. All five stayed unusable for 15 seconds. Three occurred with the delay and two without. [Control observations](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51782085324) and a [paired output comparison](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51783041630) did not reproduce the fault. The underlying Windows trigger remains unknown.

Only the disposable browser launcher, its evidence and its tests change. Preserve extension code, permissions, saved settings, backups, network policy, packaging, signing and delivery. Keep all existing tests, independent assertions, functional deadlines and observation intervals.

## Acceptance examples

| Requirement | Given | When | Then | Check |
| --- | --- | --- | --- | --- |
| REL-004 | A fresh Windows launch | The port appears | Connect immediately and check the first tab and its document before setup | Healthy launch with a clock spy |
| REL-004 | An empty tree or null first ID | The ID appears on a subsequent sample | Distinguish the two states and reuse the same session | Scripted tree changes |
| REL-004 | A persistent missing first ID | A fresh Windows start is unusable | Close the failed process before the next start. Allow five launches total and report exhaustion | Recovery and exhaustion controls |
| REL-004 | A valid ID | The document is loading, missing or replaced | Require a completed, readable document and a stable first ID. Do not select another tab | Readiness and identity controls |
| REL-002, REL-003 | A restart in an existing profile | The ID is late or never appears | Preserve the process and profile. Never repeat installation, update or the restart | Scripted restart and signed trials |
| REL-004 | A malformed reply, transport error or trial failure | The error reaches the launcher | Propagate the error. Never rerun a functional case | Inject errors before and after setup |
| REL-004 | Public CI logs | Startup succeeds, recovers or fails | Report bounded timings, state, attempts and outcome without tab IDs, addresses, profile data or raw messages | Read captured standard error |

## Plan and tasks

1. Establish the baseline. Add deterministic process and WebDriver tests and reproduce the gaps before changing the launcher.
2. Remove the fresh Windows sleep. Confirm missing IDs briefly, verify document readiness and keep recovery outside the test body. Add sanitized startup evidence.
3. Update REL-004 and the lab guide. Run the full suites and compare the packaged extension and all prior tests with master.
4. Verify the candidate and the existing signed packages on both systems. Recheck the merge and all triggered workflows.

## Results

Baseline on [9becd57](https://github.com/GoldRobot/usable_multi_account_containers/commit/9becd57a6c80bc4a5a72eec2894f8c8f6e9f6c56) passed 300 Node tests, 15 browser harness tests and six release tool tests.

Before implementation the new tests observed a two-second sleep on an otherwise ready Windows launch, a replacement process on a transient miss, no document read, malformed IDs accepted or retried and no structured recovery record.

The fresh Windows check samples missing IDs at 50 ms intervals for half a second. Only an empty list or a null ID can lead to another process after a clean exit. Restart checks retain the Windows pause and 15-second wait in one process. A document gets up to 15 seconds to complete on its original tab before setup. Errors and a change of identity fail immediately.

Local verification passed `npm test` (300), `python3 -m unittest discover -s tests/browser` (25) and `python3 -m unittest discover -s tests/release` (6).
