# Explain a failed page and retry it explicitly

**Status** · Approved for the [toolbar branch](popup-loading-status.md) alongside [fresh GETs](fresh-get.md)

**Scope** · NET-005, [NET-001](../network.md#net-001-route-and-isolation), [ROUTE-005](../routing.md#route-005-explicit-commands) and [TAB-001](../tabs.md#tab-001-safe-transfer). Keep automatic navigation and normal Firefox popup dismissal unchanged.

## Decisions and examples

1. Show Firefox's error code and a plain explanation for a failed top-level request. Avoid guessing that the proxy is down. Keep specific UMAC policy and authentication warnings. Never expose credentials or raw exception messages in the badge or title.
2. Keep the failed GET in memory for that tab. Display its destination, including when the page never appeared. Only an explicit **Retry** may start another attempt. Use the same tab and revalidate the destination, container, Firefox assignment and required route. Ignore obsolete commands, unrelated resources and ordinary cancellations. Never turn a failed POST or an unknown live method into a GET.
3. Clear the obsolete network notice and badge when a current top-level request succeeds. Preserve unrelated notices and leave failures in other tabs alone. Drop a failed destination on superseding navigation or closure.
4. Keep required proxies mandatory, with no silent failover to Firefox settings, another proxy or a direct connection. No automatic retry loop, new permission, persistent URL history or change to sync and backups.

**Given** three same-host links through the same profile, **when** one connection drops, **then** only that tab offers its failed address for retry. A successful explicit retry clears its warning. Taking the proxy offline must not deliver the page via another endpoint.

## Plan

- Reproduce the old generic warning, missing retry and sticky badge with [background tests](../../tests/request-failure.test.js). Include canceled, stale, concurrent and non-GET cases.
- Compare Mozilla Multi-Account Containers 8.4.1 and UMAC in separate disposable Firefox profiles with a working browser proxy as a fallback detector. Verify actual requests using [loopback endpoints](../../tests/browser/page_failure.py).
- Update the background event handler, navigation state, toolbar, specifications and guide. Verify Linux and Windows on the same branch as the popup changes.
