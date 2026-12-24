# Verify the selected proxy independently of callback order

**Status** · Decided

**Requirements** · [NET-006](../network.md#net-006-verify-the-selected-proxy), [NET-001](../network.md#net-001-route-and-isolation), [NET-003](../network.md#net-003-profiles-and-authentication), [NET-005](../network.md#net-005-page-failures-and-retry), [ROUTE-004](../routing.md#route-004-sources-and-redirects), [ROUTE-005](../routing.md#route-005-explicit-commands)

**Owner decision** · 2026-12-24. Separate the choice of container from checks on Firefox’s selected proxy. Enforce the configured route. Leave connectivity, transport retries and ordinary network errors to Firefox.

## Problem and scope

When a service worker lets a navigation continue on the network, Firefox can report an internal redirect to exactly the same URL with status zero. A second proxy selection can arrive before that notification. Clearing the selection then causes UMAC to cancel a correctly routed page. The old popup can blame a healthy proxy.

Use the current rules and the navigation context to choose the container. Preserve the context for an internal continuation. Validate Firefox’s reported route against the current profile even if the earlier proxy callback is absent from memory. Keep the existing restrictions on credential handling, private windows, tabless traffic, denied channels and stale settings. No new permissions, probes, settings, migration, sync or backup changes.

## Acceptance examples

| Requirement | Given | When | Then | Check |
| --- | --- | --- | --- | --- |
| NET-006 | A protected topic in Work | Firefox reports the expected route with no prior lookup record | The request and its headers pass | [Network tests](../../tests/network.test.js) |
| ROUTE-004, ROUTE-005 | A worker passes a topic GET through | The same-URL notification arrives before or after proxy selection | Keep the navigation token, original context and selected store. Re-evaluate real redirects | [Network tests](../../tests/network.test.js) |
| NET-001, NET-003 | A required route | The endpoint, DNS setting, identity, isolation key or settings revision differs | Stop before releasing credentials or using a different route | [Network tests](../../tests/network.test.js) |
| NET-006 | A reachable browser default proxy or direct endpoint | Firefox reports that default despite a required proxy, or SOCKS5 goes offline | Block substitution. Neither the request nor retry reaches a fallback endpoint | [Fallback test](../../tests/browser/proxy_fallback.py) |
| NET-005, NET-006 | A working SOCKS5 profile | Middle-click same-site topics before and after reload | One request per click through the intended proxy and no false notice. An offline proxy still produces a Firefox error | [Service worker](../../tests/browser/worker_navigation.py) and [page failure](../../tests/browser/page_failure.py) |

## Plan and tasks

- [x] Record the decision and scope.
- [ ] Exercise both event orders deterministically. Reproduce the problem with a synthetic service worker, real middle clicks and a loopback SOCKS5 endpoint.
- [ ] Separate proxy checks from navigation state in the event controller. Keep the original route across exact internal continuations. Update the user guide.
- [ ] Run the local suites, build and lint. Exercise Firefox on Ubuntu and Windows. Record results and remaining limits.

## Results

Pending. No release requested.
