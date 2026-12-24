# Explain a failed page and retry it explicitly

**Status** · Implemented and verified on the [toolbar branch](popup-loading-status.md) alongside [fresh GETs](fresh-get.md)

**Scope** · [NET-005](../network.md#net-005-page-failures-and-retry), [NET-001](../network.md#net-001-route-and-isolation), [ROUTE-005](../routing.md#route-005-explicit-commands) and [TAB-001](../tabs.md#tab-001-safe-transfer). Keep automatic navigation and normal Firefox popup dismissal unchanged.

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

## Results

The [initial browser test](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51613143309) on the toolbar branch reproduced the generic proxy warning. Firefox reported `NS_ERROR_NET_RESET` for two of six same-host loads and the other four loaded normally. The [first implementation](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51613848699) kept the code and destination but lost the badge as Firefox displayed its error page. The toolbar now restores the warning for the current failed page. A [Windows check](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51614192377) also saw the page title and a cleared badge before the notice had cleared. The final test waits for Firefox’s completion event, checks UMAC’s completed destination and requires both the notice and badge to clear.

The [combined Firefox trial](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51614636015) used Firefox 162.0.2 on Ubuntu 24.04 and Windows Server 2025. Each extension ran alone in fresh profiles with a container HTTP proxy A and either a separate Firefox proxy C or Firefox configured for a direct connection. Loopback servers recorded each request. Multi-Account Containers 8.4.1 was signed. UMAC used a temporary installation.

| Fault injected at A | Mozilla Multi-Account Containers | UMAC |
| --- | --- | --- |
| Drop the first GET before headers | Two hits on A and a loaded page | Two hits on A and a loaded page |
| Keep dropping two of six links with browser proxy C configured | Ten hits on A for each dropped link, then a successful request through C | Ten hits on A per failed link, then a reset error |
| Repeat without browser proxy C | Reset error, no direct hit | Reset error, no direct hit |
| Stop A | Reached C when configured. Otherwise Firefox reported a refused proxy connection | Refused proxy connection on initial load and explicit retry. No C or direct hit |

The repeated attempts on A belonged to the same Firefox navigation. Mozilla's [error handler](https://github.com/mozilla/multi-account-containers/blob/8.4.1/src/js/background/assignManager.js#L433-L443) removes canceled request state. Its [proxy handler](https://github.com/mozilla/multi-account-containers/blob/8.4.1/src/js/background/assignManager.js#L205-L228) permits [Firefox's default proxy failover](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/proxy/onRequest). The number of attempts depends on Firefox and the failure. These tests do not establish the cause of an individual failure outside the lab.

With A restored, clicking **Retry** in the real toolbar sent one new GET on A in the same tab, removed its warning and kept the other failed tab's warning. Navigating successfully in the other tab cleared it independently. Both platforms also passed the waiting, connecting, draft preservation, fresh GET and form protection checks.

[Automated checks](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51614635964) passed on both platforms. Local verification passed with 249 Node tests, 10 Python tests, web-ext lint and the unsigned build. No new permissions, settings migration, signing or release.
