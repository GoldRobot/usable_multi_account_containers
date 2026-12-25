# Diagnose Firefox tab timeouts

**Status** · Verified on Ubuntu 24.04 and Windows Server 2025 on 25 December 2026

**Requirements** · [ROUTE-002 and ROUTE-004](../routing.md), [TAB-002 and TAB-004](../tabs.md), [NET-001 and NET-006](../network.md), [REL-001, REL-002 and REL-004](../releases.md)

**Owner decision** · Implement the six test and CI improvements on Linux and Windows. Include a narrow TAB-004 correction for a blank tab already known to be active before its first activation event. Protect ambiguous cases and genuine user reselection. Keep every regression check, merge after verification and leave the release unchanged.

## Problem and scope

On the [first Windows attempt](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51672690259/job/159728693713) Firefox's assignment had just been removed. On the [second](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51672690259/job/159731503382) a real redirect was expected. Both hit the same nine-second tab check. The original logs cannot identify the missing event. [Fresh profiles](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51772412402) showed that a successful replacement can report NS_ERROR_ABORT. [Parallel browsers](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51773305184) also exposed a separate setup timeout.

Keep the real browser, network and anti-fallback checks. No change to settings, Sync, backups, permissions, installation or update behavior. Collect evidence only in the disposable test environment.

## Acceptance examples

| Requirement | Given | When | Then | Check |
| --- | --- | --- | --- | --- |
| REL-001, NET-001 | A failed trial with synthetic traffic | CI discards standard output | Standard error retains bounded, sanitized timing, tab and endpoint evidence and the trial still fails | Inject a failure and sensitive values |
| TAB-001 | A navigation using WebDriver's non-waiting mode | Firefox reports an abort or another error | Only recognized cancellation can proceed to independent verification. If the driver lost the reason, require Firefox's abort event for that exact source and URL, removal and a replacement request in another store. Other errors fail | Feed recorded response shapes to the driver |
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

On the 0.2.8 baseline all 298 Node tests, four browser harness tests and six release tool tests passed. The new delayed-activation test failed before the fix. Firefox accepted the destination but the extension skipped selection and removal. Injecting a missing frame or an invalid argument into a non-waiting navigation also confirmed that the driver swallowed both errors.

The correction uses the active state at creation and checks the window and any intervening selection. A late first activation after the GET can proceed only with that evidence. The deterministic checks also exercise reselection, an initially inactive tab and missing window information. The original 0.2.8 timeouts have no surviving browser trace, so the exact historical trigger remains unknown.

The clean checkout passed `npm test` (300), Python discovery in `tests/browser` (15) and `tests/release` (6), `npm run lint` and `python3 tools/build.py`. Comparing test names retained all 308 baseline cases. The original 14 product cases and both Linux TLS trials remain, with an additional immediate native run. All workflow job definitions are unchanged. Path filters include the new helper.

The [first unsigned check](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51776323010) passed on both systems. Two independent builds matched the candidate fingerprint `56fce8cd5e169860fa18f50f169d810226d995a96f2d53979f4632eff0125b1d`. Only `transfers.js` differed among the 29 packaged files.

On [e780304](https://github.com/GoldRobot/usable_multi_account_containers/commit/e7803049fd0ad621990be76586326c137a6e6e36), [spec checks](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51776586393), [held-response bookmark handoff](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51776586361) and [priority after restart](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51776586350) passed on Ubuntu 24.04 and Windows Server 2025. Firefox 162.0.2 kept the correct focus, isolated requests and downloaded bytes. With Multi-Account Containers disabled, Firefox's assignment used B before and after restart and the local rule resumed on A after removal.

The next [Windows verification](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51776586405/job/160068267992) passed. The [Linux job](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51776586405/job/160068267691) correctly failed on a WebDriver error without a recognized cancellation code in the last HTTP account pair. The new trace showed a replacement in A and removal of the prepared source. These events alone cannot prove the reason for cancellation.

The follow-up captures Firefox's own cancellation code. Only a matching source ID and URL, an observed removal and a request for the same URL in a different store can corroborate an otherwise unclassified interruption. Negative controls cover the wrong source, missing destination, wrong store, live source, unknown result and rejected command. A delayed-event control checks that the navigation command is sent once. Both account pairs still have to overlap at the server.

### Final verification

Replaying 48 recorded Windows cancellations through the observer and driver matched every original request. Substituting a different URL rejected every replay. The driver allows up to half a second to collect cancellation evidence after confirmed removal. The nine-second tab deadline is unchanged.

On [991df00](https://github.com/GoldRobot/usable_multi_account_containers/commit/991df00cc4f44be0f8b382732a81d2287e33a26b), [spec checks](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51778329619), [held-response handoff](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51778329635) and [assignment priority across restart](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51778329618) passed on both systems.

Firefox 162.0.2 passed all 17 [Linux trials](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51778329682/job/160071634372) and all 15 [Windows trials](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51778329682/job/160071634784), including both source timings, the assigned redirect and concurrent accounts. Both jobs also matched all 24 first requests and container IDs in the address tests, passed all 321 automated tests and produced the same package fingerprint. Five initial Windows launches returned no context ID and recovered before testing. No functional case was retried. Signing and publication were skipped.
