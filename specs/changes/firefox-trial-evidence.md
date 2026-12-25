# Diagnose Firefox tab timeouts

**Status** · Decided on 25 December 2026

**Requirements** · [ROUTE-002 and ROUTE-004](../routing.md), [TAB-002 and TAB-004](../tabs.md), [NET-001 and NET-006](../network.md), [REL-001 and REL-002](../releases.md)

**Owner decision** · Implement the six test and CI improvements on Linux and Windows. Include a narrow TAB-004 correction for a blank tab already known to be active before its first activation event. Protect ambiguous cases and genuine user reselection. Keep every regression check, merge after verification and leave the release unchanged.

## Problem and scope

On the [first Windows attempt](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51672690259/job/159728693713) Firefox's assignment had just been removed. On the [second](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51672690259/job/159731503382) a real redirect was expected. Both hit the same nine-second tab check. The original logs cannot identify the missing event. [Fresh profiles](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51772412402) showed that a successful replacement can report NS_ERROR_ABORT. [Parallel browsers](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51773305184) also exposed a separate setup timeout.

Keep the real browser, network and anti-fallback checks. No change to settings, Sync, backups, permissions, installation or update behavior. Collect evidence only in the disposable test environment.

## Acceptance examples

| Requirement | Given | When | Then | Check |
| --- | --- | --- | --- | --- |
| REL-001, NET-001 | A failed trial with synthetic traffic | CI discards standard output | Standard error retains bounded, sanitized timing, tab and endpoint evidence and the trial still fails | Inject a failure and sensitive values |
| TAB-001 | A navigation using WebDriver's non-waiting mode | Firefox reports an abort or another error | Only recognized cancellation can proceed to independent verification. Other errors fail immediately | Feed recorded response shapes to the driver |
| ROUTE-002 | A fresh default tab | A Firefox assignment wins and is then removed | Verify B then A, focus, document and exactly one correct proxy request each, both immediately and from a ready source | Native trials in separate profiles |
| TAB-002, TAB-004 | Firefox created a foreground blank tab | Its first activation arrives after the GET | Complete the handoff before the response when the window matches and there was no intervening focus change | Background event tests |
| TAB-002, TAB-004 | Initial focus is uncertain or the user returns | A new destination starts | Keep the source and user focus through a late response | Background event tests |
| ROUTE-004, NET-006 | A redirects to B | The final page opens | Require the ordered requests, actual 302, B's completed document and correct network routes. Reject missing or duplicate hops | Redirect trial and negative controls |
| REL-002 | Firefox cannot supply a startup context or a later step stalls | The job fails | Identify the failing phase and command. Preserve the existing launch boundary and never retry a functional failure | Inject startup, setup and navigation failures |

## Plan and tasks

1. Reproduce the missing diagnostics and false error classification. Add deterministic event ordering, readiness and redirect checks.
2. Keep the existing nine-second tab check, observation windows, restart checks and both concurrent account pairs. Add evidence and the separate readiness trial.
3. Run the Node and Python suites, compare the candidate and run unsigned Firefox verification on both platforms. Recheck the diff and the workflows after merging.

## Results

Baseline on 0.2.8 passed 298 Node tests, four browser harness tests and six release tool tests.
