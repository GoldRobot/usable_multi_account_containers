# Network routes and downloads

Scope is the requests Firefox exposes to the extension while its listeners are active. A cookie store identifies a browsing context. A proxy profile selects a network route. They can differ for downloads without a tab.

## NET-001 Route and isolation

Treat a [synced placeholder](sync.md#sync-005-local-proxy-configuration) as a missing proxy for all intercepted requests, including downloads.

Use the winning container's network settings before contacting the destination. Embedded requests use the page's actual store, even for an assigned third-party hostname. With no selected proxy, use Firefox settings, which may be direct. For a required proxy, block intercepted traffic when the identity, access, profile or credentials are missing. Never fall back to a different proxy or direct connection on failure.

**Given** a page in Work using proxy A, **when** it loads an image from a Personal site, **then** the image stays on A. A new top-level navigation to Personal uses its own route.

Checks · [An ordinary Work link](../tests/network.test.js) · [Inherited and permitted](../tests/network.test.js) · [Missing profiles, missing native targets](../tests/network.test.js) · [No proxy in Work](../tests/network.test.js)

## NET-002 Downloads without a tab

Keep the existing cookie store. A known named store keeps its own network route across redirects. For the default store, select only the network route on each hop using the Firefox assignment, then the local assignment, then Firefox settings. Unrelated rules and profiles must leave ordinary downloads and updates working. Deny speculative or unknown-store requests that cannot be safely attributed.

**Given** a default-store download from a Work-assigned host, **when** it redirects to an unassigned host, **then** use Work's proxy for the first hop and Firefox settings for the second. Both use default-store cookies, which may therefore pass through Work's proxy.

In the Sync trial, establish the named-store control before applying the incoming link. Require one exact request with integer tab ID `-1` and the original cookie store for each download. The control must succeed with the direct title and exactly one server hit.

Checks · [Tabless named stores](../tests/network.test.js) · [Default-store background channels](../tests/network.test.js) · [Tabless channels reject](../tests/network.test.js) · [trials](../tests/browser/downloads.py) · [test_control_then_immediate_block](../tests/browser/test_sync_download.py) · [test_control_requires_success_content_and_one_hit](../tests/browser/test_sync_download.py)

## NET-003 Profiles and authentication

Require proxy-side DNS for configured routes. Support SOCKS4a with optional user ID, SOCKS5 with optional login, and HTTP or HTTPS with optional Basic. Keep credentials and connection isolation separate by profile, including profiles sharing an endpoint. Reject ambiguous credentials and stop on authentication conflicts. Only the selected, verified proxy may receive its credentials. Never answer an origin challenge with them.

**Given** two accounts on the same endpoint, **when** a request selects the second profile, **then** it must never reuse the first profile's cached login.

Checks · [Shared SOCKS profile](../tests/network.test.js) · [Anonymous proxy blocks](../tests/network.test.js) · [Basic is bound](../tests/network.test.js) · [TLS proxy refuses](../tests/network.test.js) · [Tabless credentials follow](../tests/network.test.js)

## NET-004 Listener boundaries

Exclude private windows from routing, proxy selection and tracking. Guard intercepted traffic during initialization and on listener faults. Do not change Firefox's global network preferences.

**Given** a private window, **when** it issues a request, **then** the extension leaves it to Firefox and creates no navigation record.

Checks · [Private windows never move](../tests/background.test.js) · [A missing proxy API](../tests/background.test.js) · [Speculative, unattributed](../tests/network.test.js)

## NET-005 Page failures and retry

Show a failed top-level request's recognizable Firefox error code and explain it without attributing the problem to a particular server. Keep UMAC policy and proxy login warnings specific. Do not copy URLs or arbitrary error text into the toolbar title. A successful current page request clears only that tab's network warning and badge. Ignore ordinary cancellations, superseded requests and embedded resources.

Remember a failed GET destination in memory for its tab, even if Firefox displays no page. Offer **Retry** only for that same request, container and settings revision. Recheck Firefox assignments and network requirements when starting the request. Invalidate previous previews, prevent duplicate submissions and discard the destination on another navigation or tab closure. Never replay a form, an unknown method, a private request or a policy denial. Do not add automatic retries or alternate routes. Firefox may attempt a connection more than once.

**Given** parallel links to one host through proxy A, **when** two connections keep failing and the user retries one successfully, **then** the same tab loads through A, its warning clears and the other failed tab still offers its own retry. If A is offline, neither attempt may reach the destination through the browser's default route.

Checks · [NET-005 one failed page](../tests/request-failure.test.js) · [NET-005 only a successful](../tests/request-failure.test.js) · [NET-005 aborted loads](../tests/request-failure.test.js) · [NET-005 a required proxy](../tests/request-failure.test.js) · [NET-005 Firefox error page](../tests/request-failure.test.js) · [NET-005 failure expires](../tests/request-failure.test.js) · [NET-005 diagnostic codes](../tests/request-failure.test.js) · [trial](../tests/browser/page_failure.py)

## NET-006 Verify the selected proxy

Choose the container using the [routing rules](routing.md#route-004-sources-and-redirects) and preserved navigation context. For a page, confirm the actual container matches the permitted target. Use that container's current profile to check the proxy Firefox reports at the request and header stages. Retain the distinct [tabless rules](#net-002-downloads-without-a-tab) and the actual store for embedded requests.

Require the configured host, port, transport, current profile and settings isolation key, plus proxy-side DNS for SOCKS. A complete match is sufficient for proxy verification regardless of whether a prior proxy callback was recorded. Missing, stale, direct or conflicting metadata for a required proxy must stop the request. Keep the checks on request identity and credentials before releasing headers. Never probe reachability or add a fallback. Let Firefox handle connection attempts and network errors.

**Given** a working SOCKS5 profile, **when** Firefox passes a service worker request to the network and reports the expected proxy before or after the internal redirect notification, **then** the topic opens once in the intended container. A mismatched route remains blocked.

**Given** a working Firefox default proxy or a working direct connection, **when** Firefox reports that default route for a page requiring SOCKS5, **then** UMAC must cancel it even if the configured route was selected earlier. With SOCKS5 offline, neither an initial request nor an explicit retry may reach the default endpoints.

Checks · [NET-006 current](../tests/network.test.js) · [NET-006 required](../tests/network.test.js) · [NET-006 header](../tests/network.test.js) · [NET-006 browser fallback](../tests/network.test.js) · [trial](../tests/browser/worker_navigation.py) · [fallback](../tests/browser/proxy_fallback.py)

## Limits of the evidence

Existing streams, startup before registration, hidden channels and system DNS are outside a blanket isolation guarantee. Browser-owned downloads can skip the header hook needed for HTTP Basic and fail. Plain HTTP Basic exposes credentials on the network. A colored tab, an error page or an empty proxy log cannot establish isolation. Use the [instrumented lab](../docs/lab.md) and report the [remaining gaps](../docs/acceptance.md).
