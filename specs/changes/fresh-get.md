# Open an existing page with a fresh GET

**Status** · Implemented and verified on the [popup improvements](popup-loading-status.md) branch

**Decision** · An explicit reopen can start a new GET for a fully loaded website when UMAC missed the original request. Keep observed GET behavior and refuse known POST and other non-GET methods. This refines [ROUTE-005](../routing.md#route-005-explicit-commands) and the scope of [TAB-001](../tabs.md#tab-001-safe-transfer).

## Expected result

**Given** a page already open before UMAC started, **when** the user chooses **Reopen once** in a permitted container, **then** open the currently displayed HTTP(S) URL with its query and fragment using one new GET. Never resend request data. **Assign and reopen** retains the ordinary preview, winner, save and undo logic. A loaded winner that already matches needs no navigation.

Show a short explanation in the existing popup. Treat each completed URL and container as a snapshot. Recheck before preview and execution, including changes within the same document. No estimation from address bar text. Keep in-flight unknown requests, known non-GET requests, internal URLs, embedded credentials and private tabs excluded. No changes to automatic routing, Firefox priority, container limits, required proxies or tab retention.

## Verification plan

1. Extend [background tests](../../tests/background.test.js) and [navigation checks](../../tests/navigation.test.js) for explicit actions, stale URLs, form methods and automatic routing.
2. Run the existing [popup workflow](../../.github/workflows/firefox-popup.yml) against the previous branch code. In disposable Firefox, load a page before installation, change its address through history, click a toolbar command and observe the request at the lab server. Exercise a real POST separately.
3. Implement and verify on Linux and Windows with the earlier loading and draft checks. Update current requirements and user documentation. No storage migration or new permission.

## Results

The [previous branch in Firefox](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51610360883) passed the loading and POST checks but offered no explicit reopen controls for a page loaded before installation. The [background regressions](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51610360879) also exposed the missing behavior.

The [combined popup trial](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51610664447) passed on Ubuntu 24.04 and Windows Server 2025 in Firefox 162.0.2 with temporary installs. The server observed one GET after **Reopen once**. Firefox displayed the latest URL with its query and fragment in the selected container. The known form produced a single POST and both reopen controls were absent. Loading status, draft retention and invalidation on a changed destination passed. The [unit checks](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51610664405) covered assignment, undo, stale data and automatic transfer restrictions. Local checks passed with 242 Node tests, 10 Python tests, web-ext lint and the unsigned build.

No personal profile, operating system screenshot overlay or published update was used. No new setting or permission is needed.
