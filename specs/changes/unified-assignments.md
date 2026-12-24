# One assignment list and bulk Firefox imports

**Status** · Approved for implementation against [0.2.1](https://github.com/GoldRobot/usable_multi_account_containers/releases/tag/v0.2.1). The [current import requirements](../firefox-import.md) describe the released behavior.

**Owner decisions** · Remove the routine import confirmation. Show UMAC and Firefox assignments together with a **Both / UMAC / Firefox** filter. Allow selected Firefox rows to be imported as exact or subdomain rules. Do not offer editing of Firefox rules.

**Requirements** · Propose SET-005 and IMPORT-007. Refine [SET-001](../settings.md#set-001-rule-editor-and-tester), [IMPORT-001, IMPORT-002 and IMPORT-004](../firefox-import.md). Preserve IMPORT-003, IMPORT-006, [routing priority](../routing.md#route-003-automatic-priority) and [sync safeguards](../sync.md). The optional routing switch stays in [NiceToHave](../../docs/NiceToHave.md).

## Problem and scope

Today a separate Firefox section makes comparison difficult. Even a free assignment needs two clicks. A user should be able to find both sources together and choose the import scope once for one or many sites.

**Given** Firefox assigns `mail.example.org` to Work and UMAC has a parent domain rule for `example.org` in Personal, **when** the user clicks **Import as exact rule**, **then** UMAC adds an enabled exact Work assignment immediately. The parent stays unchanged. Firefox still wins. The row was already green before the copy.

## SET-005 · One list in Site rules → Assignments

Replace the separate Firefox section with a single table. Label each row **Firefox** or **UMAC**. Sort by normalized hostname, Firefox first for ties, then exact before domain within each source. Keep separate rows for identical entries. Inheritance retains its own tab.

| Source filter | Visible rows | Actions |
| --- | --- | --- |
| Both | Both sources, interleaved by host | Each row retains its own actions |
| UMAC | UMAC assignments | Existing enable, edit, delete and bulk tools |
| Firefox | Stored Firefox assignments | Import as exact rule, Import as subdomain rule, Remove rule |

- Start on **Both** on first use and after upgrading from 0.2.1. Remember the choice on this installation only. Exclude it from sync and backups. Switching views changes visibility only.
- Apply search, container and scope filters to each row's own values. For the state filter, show Firefox rows under **All states** and **Enabled**. Only UMAC rows can be disabled. Never show an edit or enable switch on Firefox rows.
- Keep the [Rule Tester](../firefox-import.md#import-006-offline-rule-tester) as the sole source of Firefox highlighting. Test visible Firefox hosts against **all** saved UMAC rules, including filtered-out and disabled rules and inheritance. Keep green **In UMAC**, yellow **No UMAC match**, and neutral **Unable to check** with Retry. Discard stale replies.
- **Select all** selects visible rows only. Show separate selected counts for each source. In a mixed selection, import acts only on Firefox rows. Edit and delete act only on UMAC rows. Label actions with the affected source and count. Clear selection on filter or list changes, and after applying a batch. No hidden or newly arrived row can join an operation.
- Keep **Remove rule** on a Firefox row separate, local and individually confirmed under [IMPORT-003](../firefox-import.md#import-003-local-removal). No bulk Firefox removal.

## IMPORT-007 · One-click and bulk copies

Offer **Import selected as exact rules** and **Import selected as subdomain rules**. Apply the same rules as the individual buttons. Capture the selected visible Firefox entries once. Preserve each normalized host and live container ID. Never derive a parent hostname or guess by display name.

Only an assignment with the same normalized host and chosen mode can conflict. A matching color alone cannot disable an import.

| UMAC assignment for this key | Result |
| --- | --- |
| None | Add an enabled assignment immediately, without a confirmation dialog |
| Same target, enabled | Disable that mode's individual import button and indicate **Already copied**. Count as unchanged in a batch |
| Different target, including No Container | Offer **Replace** or **Skip** |
| Disabled, even at the same target | Offer **Replace and enable** or **Skip** |
| Invalid host, missing identity or unsupported scope | Explain and skip. IPs and single labels allow exact copies only. Never silently change mode |

**Conflict handling** · If there are conflicts, show one review with a choice per conflicting site. Show the old and new targets, mode and state. Default each conflict to Skip. Show the number of free additions. Applying the choices also imports those additions. Cancel or Escape leaves the entire selection unchanged. No Replace all or second confirmation. Preserve IDs on replacement.

**Feedback and safety** · Show broader subdomain coverage, any blocked proxy, sync sharing and new container links inline before the action. These notices require no extra click. Use the existing background queue and recheck the revision, Firefox records, live identities and sync state before saving. A stale selection stops the whole operation and asks for a refresh. Prevent duplicate submissions. Save the accepted changes together once and verify local storage before reporting success. Report added, replaced, unchanged and skipped counts with reasons. Keep the current filters and refresh both sources and colors immediately.

Import never writes Firefox assignments, inheritance, containers or proxy settings. Keep the current read-only pause and missing-proxy blocks. Share ordinary copies through existing sync when enabled. Report upload failures separately from local saves. No new permissions, format changes, automatic migration or per-navigation work.

## Acceptance examples

| ID | Given | When | Then | Planned check |
| --- | --- | --- | --- | --- |
| SET-005 | Both sources store the same host | Switch to Firefox and reopen Settings | Only Firefox rows appear. The other computer keeps its own choice | Settings UI |
| SET-005 | A disabled UMAC parent and a Firefox child | Filter to Firefox only | The child stays green. The hidden parent appears in its match details | Rule Tester and list |
| SET-005 | Two Firefox rows and a UMAC row selected | Import selected as exact rules | Only the two Firefox entries supply copies. No native writes | Mixed selection |
| IMPORT-007 | Two free hosts and one IP | Import all as subdomain rules | Two domain rules saved without a dialog. IP skipped with a reason | Browser and storage |
| IMPORT-007 | One free host, two conflicts and an identical copy | Replace one conflict and skip the other | One addition, one replacement, one skipped, one unchanged. One verified save | Background queue |
| IMPORT-007 | The same selection | Cancel conflict review or receive a changed target before applying | No batch changes. Never overwrite the newer record | Stale review |
| IMPORT-007 | Sync enabled and a new link disclosed | Copy without a conflict and simulate quota failure | The local copy stays saved. Sync error visible. Firefox priority unchanged | Two profiles |

## Plan and tasks

- [x] Review the proposed defaults, mixed selection and conflict behavior.
- [ ] After approval, map the change to [UI](../../tests/ui.test.js), [background](../../tests/firefox-import.test.js) and [Firefox](../../tests/browser/firefox_import.py) regressions. Demonstrate the gaps on 0.2.1 before implementation.
- [ ] Implement the unified table and copy path. Update the current requirements and [user guide](../../README.md).
- [ ] Verify on Linux and Windows, including restart, sync and unchanged local removal safeguards. Record evidence before considering a merge or release.

## Results

See the [implementation plan and evidence](unified-assignments-plan.md). No configuration changes are needed. If a copy was unwanted, edit or delete the UMAC assignment. Replacing an existing assignment requires restoring its earlier target and enabled state manually or from a prior backup. A UMAC backup cannot restore a separately removed Firefox assignment.
