# Site rules and navigation

Applies to normal HTTP(S) page navigations. A [download without a tab](network.md#net-002-downloads-without-a-tab) has different constraints. **No Container** means Firefox's default cookie store.

## ROUTE-001 Host matching

Accept bare hosts. Normalize case, Unicode equivalents and a trailing DNS dot. Match on label boundaries. In each list an enabled exact rule wins, then the longest matching enabled domain. Reject duplicate normalized host and mode pairs within one list, even if disabled. New rules and **Assign and reopen** default to **Domain and subdomains**. IPs and single labels require **Exact host**. Preserve existing modes on edit.

**Given** a Work rule for `example.org` and an exact No Container exception for the base host, **when** opening `news.example.org`, **then** Work wins. Neither rule matches `otherexample.org`.

Checks · [New rules default to subdomains](../tests/routing.test.js) · [ROUTE-001 youtube.com](../tests/routing.test.js) · [Exact No Container overrides](../tests/routing.test.js) · [Disabled normalized duplicates](../tests/routing.test.js) · [IDN, case and terminal separator](../tests/routing.test.js)

## ROUTE-002 Firefox assignments

Never include native associations in [shared settings](sync.md). Firefox drops associations for a container when an explicit linked deletion removes that container.

Routing, testing and copying leave Firefox's assignments unchanged. Only a separate [confirmed local removal](firefox-import.md#import-003-local-removal) may delete an individual assignment. Prefer a direct match, then the longest parent covering subdomains. A matching Firefox assignment wins over inheritance, local rules and manual choices, including after Firefox Multi-Account Containers is disabled. Preserve the local rules underneath it.

**Given** Firefox assigns a site to Work and the extension assigns it to Personal, **when** Mozilla's extension is disabled and Firefox restarts, **then** Work still wins. Removing the association restores Personal if no inheritance applies.

Checks · [Firefox wins for all launch types](../tests/routing.test.js) · [Firefox exact and longest](../tests/routing.test.js) · [assign_then_disable](../tests/browser/firefox_priority.py) · [check_priority](../tests/browser/scenarios.py)

## ROUTE-003 Automatic priority

With no Firefox match, inherit a known named source only for an enabled inheritance match. This beats a local assignment, even an explicit No Container rule. Otherwise follow the local assignment, then fall back to No Container. Never prompt for an automatic choice. A missing target or required proxy [blocks its route](network.md#net-001-route-and-isolation).

**Given** Work is the source and a site has inheritance plus an assignment to Personal, **when** typing the address, **then** it stays in Work. Starting in No Container uses Personal.

These examples run against the production decision function in [the spec tests](../tests/specs.test.js). Each row describes one destination. A dash means no assignment. Unknown means the source could not be identified.

| Source | Firefox | Inherit | Local | Destination | Winner |
| --- | --- | --- | --- | --- | --- |
| Work | Personal | yes | None | Personal | Firefox |
| Unknown | Work | no | Personal | Work | Firefox |
| Work | - | yes | Personal | Work | Inheritance |
| Work | - | yes | None | Work | Inheritance |
| Personal | - | yes | - | Personal | Inheritance |
| None | - | yes | Personal | Personal | Local |
| Unknown | - | yes | Work | Work | Local |
| Work | - | no | Personal | Personal | Local |
| Work | - | no | None | None | Local |
| Work | - | no | - | None | Default |
| Unknown | - | yes | - | None | Default |
| None | - | no | - | None | Default |

`None` means No Container. An explicit local `None` and an unmatched destination have distinct winners.

Checks · [ROUTE-003 decision table](../tests/specs.test.js) · [A known named tab inherits](../tests/network.test.js) · [rules](../tests/browser/address.py)

## ROUTE-004 Sources and redirects

Apply the same priority to typed or pasted URLs, links, new tabs and popups. Use the actual tab container or an identified opener for the first new-tab navigation. Re-evaluate each redirect using the previous effective container as its source. Sharing a hostname or parent domain gives no implicit inheritance.

An internal continuation with status zero, the same request and tab, and an identical URL keeps the current navigation token, inheritance source and any **Reopen once** choice. Continue to [verify the selected proxy](network.md#net-006-verify-the-selected-proxy). A change of URL or a server redirect still gets a fresh decision.

**Given** a page explicitly reopened in Work, **when** its service worker passes that same navigation to Firefox, **then** it stays in Work in either event order. The next real redirect uses the normal rules.

**Given** GitHub opens in Work, **when** it redirects to unassigned `release-assets.githubusercontent.com` without an inheritance match, **then** the destination opens in No Container. A matching inheritance rule would keep Work.

Checks · [A redirect inherits the last effective hop](../tests/network.test.js) · [A known opener supplies its store once](../tests/network.test.js) · [A late redirect event](../tests/network.test.js) · [ROUTE-004 internal](../tests/network.test.js) · [ROUTE-004 real](../tests/network.test.js) · [A matching host or registrable domain](../tests/routing.test.js) · [probe](../tests/browser/release_clicks.py)

## ROUTE-005 Explicit commands

Bind both commands to the current pending destination if present. Reject stale actions. **Reopen once** offers eligible named containers, honors Firefox assignments and container limits, and spends the override on one attempt. **Assign and reopen** previews the winner, saves the intended rule and recalculates. Leave a loaded, unchanged winner alone and retry a stalled one. Allow undo until another settings change.

The [toolbar popup](changes/popup-loading-status.md) shows the container independently from request status. On a blank tab explain that text in the address bar can precede a request or remain after one stops. If Firefox reports loading without a recorded request, show **Waiting for Firefox…**. Neither state can authorize a command. For a known pending GET show **Connecting to** with the hostname and the eligible commands. Completion of that same request alone keeps the selections, preview and expanded form. A new destination or settings revision requires fresh review. Keep the standard Firefox popup lifetime.

For a [previously loaded page](changes/fresh-get.md) with no recorded navigation, both explicit commands may use the displayed HTTP(S) URL. Explain that reopening starts a fresh GET. Preserve the query and fragment. Revalidate the completed tab, URL, container and command token before saving or opening. Refresh the preview when a history update changes that URL. Keep the same Firefox priority, limits, proxy checks and undo rules. Never replay a known non-GET request or treat an unobserved load as a completed page.

**Given** a tab that was open when UMAC started, **when** its displayed URL changes without a new page request, **then** discard the old preview. A subsequent **Reopen once** opens the new URL with a fresh GET and leaves settings unchanged.

**Given** a pending GET and an open assignment preview, **when** that exact request finishes with the same destination and settings, **then** remove the connecting label without resetting the preview or warning about a change.

**Given** an exact Personal rule, **when** saving a broader Work rule for the same destination, **then** the broader rule persists and the exact Personal rule still wins.

Checks · [Both commands bind](../tests/navigation.test.js) · [Reopen once is spent](../tests/navigation.test.js) · [Reopen once rechecks](../tests/navigation.test.js) · [A broader losing rule](../tests/background.test.js) · [ROUTE-005 popup distinguishes](../tests/background.test.js) · [ROUTE-005 loading hints](../tests/background.test.js) · [ROUTE-005 a completed page](../tests/background.test.js) · [ROUTE-005 assignment for](../tests/background.test.js) · [ROUTE-005 stale existing](../tests/background.test.js) · [ROUTE-005 an existing page](../tests/background.test.js) · [trial](../tests/browser/popup_loading.py) · [existing_page](../tests/browser/popup_loading.py)
