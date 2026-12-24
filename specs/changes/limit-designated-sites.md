# Keep unmatched destinations in an unrestricted container

**Status** · Decided on 2026-12-25

**Requirements** · [ROUTE-003](../routing.md#route-003-automatic-priority), [ROUTE-004](../routing.md#route-004-sources-and-redirects), [ROUTE-005](../routing.md#route-005-explicit-commands) and [NET-001](../network.md#net-001-route-and-isolation)

## Owner decision

In 0.2.7 an unassigned link leaves Work even with **Limit to designated sites** unchecked. The switch only restricts **Reopen once**. Use that same switch for automatic routing after Firefox, inheritance and local assignments have been checked. Apply it consistently to links, typed or pasted addresses, new tabs, popups and redirects.

Keep the existing per-container setting, including the unchecked default, saved choices, backups and Firefox Sync. After updating, unchecked containers keep unmatched destinations with their cookies and network profile. To restore the old automatic behavior, check the limit in that container. This also restricts **Reopen once** as before. No new permissions or migration.

## Acceptance examples

| Given | When | Then |
| --- | --- | --- |
| Work with the limit off | Click an unassigned link to another site or type its URL | Stay in Work and use its network profile from the first request. |
| Work with the limit on | Open the same link | Open in No Container using Firefox network settings. |
| Work with either setting | A local rule assigns the site to Personal or explicitly to No Container | Follow that assignment unless Firefox or inheritance takes precedence. |
| A known Work opener or redirect from Work | The new destination has no matching rule | Use Work's limit. An unrelated tab in No Container gets no such source. |
| Work with the limit off and a missing required proxy | Open an unmatched link | Block the request without switching containers or trying a direct connection. |

## Plan and verification

1. Reproduce the mismatch in the executable priority table, route decisions and request controller. Cover both switch states, opener identity, redirects, explicit exceptions and a missing proxy.
2. Change the shared automatic decision and its explanation. Keep manual commands, private window exclusion, downloads without tabs and proxy checks unchanged. Update the editor, user guide and Windows checklist.
3. Exercise real link clicks and typed addresses in disposable Firefox profiles on Linux and Windows. Check container IDs and observed network endpoints. Keep the existing download and tab transfer checks by explicitly configuring the intended routing.
