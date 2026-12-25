# Check the first Firefox tab before running a trial

**Status** · Verified on Ubuntu 24.04 and Windows Server 2025 on 25 December 2026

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

### Verification on Linux and Windows

For [8f8aacc](https://github.com/GoldRobot/usable_multi_account_containers/commit/8f8aaccde5ffdda08fce8b04f2b309539bacadaf), [spec checks](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51784992938) passed on Ubuntu 24.04 and Windows Server 2025. A comparison of test names from clean checkouts confirmed that all 321 original tests remained alongside ten new tests. Lint and the development build passed. Two independently staged builds matched the baseline across all 29 packaged files with fingerprint `56fce8cd5e169860fa18f50f169d810226d995a96f2d53979f4632eff0125b1d`.

Firefox 162.0.2 completed all 17 [Linux trials](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51784992925/job/160092984690) and all 15 [Windows trials](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51784992925/job/160092984338). Both jobs also checked all 24 first requests and container IDs in the address tests. The functional checks, deadlines and workflow definitions are unchanged.

The [separate read-only verification](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51785082532) used the published packages. Both systems passed signed 0.2.8 installation and restart, Firefox priority, the file upgrade from 0.2.7 and Firefox Nightly import. Automatic updates from 0.2.7 passed with enabled rules on [Linux](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51785082532/job/160093275756) and [Windows](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51785082532/job/160093275680) and with inactive rules on [Linux](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51785082532/job/160093275319) and [Windows](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51785082532/job/160093275908). Firefox fetched the public feed, installed the expected package and preserved the settings through restart.

These counts combine the two unsigned verification jobs and the eight signed verification jobs. A fresh session can require several processes. Each functional case ran once.

| Platform | Processes | Fresh sessions | Discarded starts | Sessions recovered | Single-process restarts |
| --- | ---: | ---: | ---: | ---: | ---: |
| Ubuntu 24.04 | 70 | 65 | 0 | 0 | 5 |
| Windows Server 2025 | 85 | 63 | 17 | 15 | 5 |

All discarded processes had a null first ID on repeated observations. The [Windows signed job](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51785082532/job/160093275284) included two consecutive missing IDs before a usable Nightly start. The Windows candidate job recorded 13 discarded starts across 12 sessions and took 7 minutes 25 seconds. The earlier Windows job recorded five and took 7 minutes 1 second. Different runner conditions and recovery counts prevent attributing a speed change to the removal of the fixed delay. Firefox's underlying startup fault remains unresolved.

If startup fails, check the per-process summaries and failure trace in the [lab guide](../../docs/lab.md). Investigate exhaustion or a failed restart before repeating a job. No new release was requested or published.
