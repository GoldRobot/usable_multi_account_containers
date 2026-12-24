# Open an existing page with a fresh GET

**Status** · Approved for the [popup improvements](popup-loading-status.md) branch

**Decision** · An explicit reopen can start a new GET for a fully loaded website when UMAC missed the original request. Keep observed GET behavior and refuse known POST and other non-GET methods. This refines [ROUTE-005](../routing.md#route-005-explicit-commands) and the scope of [TAB-001](../tabs.md#tab-001-safe-transfer).

## Expected result

**Given** a page already open before UMAC started, **when** the user chooses **Reopen once** in a permitted container, **then** open the currently displayed HTTP(S) URL with its query and fragment using one new GET. Never resend request data. **Assign and reopen** retains the ordinary preview, winner, save and undo logic. A loaded winner that already matches needs no navigation.

Show a short explanation in the existing popup. Treat each completed URL and container as a snapshot. Recheck before preview and execution, including changes within the same document. No estimation from address bar text. Keep in-flight unknown requests, known non-GET requests, internal URLs, embedded credentials and private tabs excluded. No changes to automatic routing, Firefox priority, container limits, required proxies or tab retention.

## Verification plan

1. Extend [background tests](../../tests/background.test.js) and [navigation checks](../../tests/navigation.test.js) for explicit actions, stale URLs, form methods and automatic routing.
2. Run the existing [popup workflow](../../.github/workflows/firefox-popup.yml) against the previous branch code. In disposable Firefox, load a page before installation, change its address through history, click a toolbar command and observe the request at the lab server. Exercise a real POST separately.
3. Implement and verify on Linux and Windows with the earlier loading and draft checks. Update current requirements and user documentation. No storage migration or new permission.
