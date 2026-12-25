# Local settings and recovery

## SET-001 Rule editor and tester

Keep assignment and inheritance lists separate. Make bulk edits affect only visible selected UMAC rows. The tester must use the navigation decision logic offline and explain the winning rule, any overridden local assignment, the network route and permitted choices. Hide credentials. Only available named targets are eligible for reopen commands. The assignment editor also supports No Container.

Show [all matching sources](firefox-import.md#import-006-offline-rule-tester) separately, including disabled and overridden rules. Use the same offline result for highlighting the Firefox list. Copying an assignment preserves its Firefox original and the entire inheritance list.

**Given** Firefox overrides a local Work assignment, **when** testing the address, **then** show the Firefox winner and the saved Work rule without contacting the destination.

Checks · [Rule tester identifies](../tests/ui.test.js) · [Offline decision emits](../tests/routing.test.js) · [Bulk editing changes](../tests/ui.test.js) · [Reopen choices exclude](../tests/ui.test.js)

## SET-002 Preferences and upgrades

Persist both [tab preferences](tabs.md) as independent booleans locally and in backups. Default each missing preference to on for new settings, upgrades and imports. Preserve explicit off values. Reject invalid types.

**Given** a 0.1.7 backup with original-tab retention off, **when** restoring it, **then** original-tab retention stays off and empty-destination retention starts on.

Checks · [0.1.7 preferences and backups](../tests/settings.test.js) · [Old settings and backups](../tests/settings.test.js)

## SET-003 Profile privacy

Store settings locally. Optional [Firefox Sync](sync.md) shares only portable fields. Anyone with access to the profile may read stored passwords, including the pre-sync copy. Keep accounts separate when cloning or changing endpoints. Export rules, profile links, endpoints and identity metadata. Exclude credentials, sync enrollment, cookies and site data. A backup can reveal sensitive hostnames.

**Given** a profile requiring authentication, **when** exporting and restoring it, **then** its route stays blocked until credentials are provided again, even if an old profile has the same ID.

Checks · [Storage round trip](../tests/settings.test.js) · [An unresolved import](../tests/settings.test.js) · [Renaming preserves](../tests/ui.test.js)

## SET-004 Safe restore

Validate the entire backup, preview replacement and require explicit identity mapping or creation. Reject collisions and preserve unmapped identities' policies. Commit settings together and on failure roll back only newly created identities. Never delete existing identities or clear site data. Treat missing mappings as unresolved. Browser identity creation and extension storage lack a shared crash-atomic transaction.

**Given** two requested new identities, **when** a later creation or the settings write fails, **then** keep the previous settings and clean up only identities created by that attempt.

Checks · [The entire backup](../tests/settings.test.js) · [A matching ID or name](../tests/settings.test.js) · [Creation, query and storage failures](../tests/settings.test.js) · [An unmapped local identity](../tests/settings.test.js)

## SET-005 One assignment list

In Site rules → Assignments, label and interleave Firefox and UMAC rows by normalized hostname. Keep duplicates visible. For ties show Firefox first and exact before domain within each source. Offer **Both**, **UMAC** and **Firefox**. Default to Both, including upgrades from 0.2.1. Remember this view in local storage only, outside sync and backups. Match search, destination, scope and state against each row. Count Firefox rows as enabled. The tester checks visible Firefox sites against all saved rules.

Select only visible rows. Label counts and operations by source. Reset selection when the view, filters or list change and after applying a batch. Keep edits, enable switches and bulk deletion exclusive to UMAC. Allow [copying](firefox-import.md#import-007-selected-firefox-assignments) and individual confirmed removal on Firefox rows. Inheritance keeps its own list.

**Given** a mixed selection, **when** switching to Firefox and selecting all again, **then** only visible Firefox sites can supply copies. Reopening Settings keeps the filter on this installation. The other computer still uses its own view.

Checks · [SET-005 interleave](../tests/ui.test.js) · [unified_table](../tests/browser/firefox_import.py) · [native_trial](../tests/browser/firefox_import.py) · [pair_trial](../tests/browser/firefox_import.py) · [check_install](../tests/browser/signed_install.py)

## SET-006 New domain assignments

Accept a bare hostname or a full HTTP(S) URL in the assignment editor and Assign and reopen. Extract the normalized hostname before choosing the initial mode and validating the rule. Show discarded components struck through without repeating query or fragment details. Reject malformed addresses and credentials. Only the hostname enters settings, backups and Sync. Edits keep the full hostname.

In Add assignment and Assign and reopen, remove one leading `www.` from a new domain rule after hostname normalization. Show the grey struck prefix, final name and coverage while typing, pasting and prefilling. Keep the editable input and original URL intact. Check the same draft before saving. Block shortening to an invalid, private, public or unverified suffix and prevent collisions with existing domain assignments. Preserve exact hosts, edits, imports, inheritance, backups and synchronized rules. See the [decision](changes/unify-domain-rules.md) and [offline data](../docs/domain-rules.md).

**Given** `www.example.org`, **when** the user switches from domain to exact and back, **then** the saved name changes from `example.org` to `www.example.org` and back in the preview. Saving stores `example.org` once.

Checks · [SET-006 pasted](../tests/domain-rules.test.js) · [SET-006 URL input](../tests/domain-rules.test.js) · [SET-006 toolbar](../tests/domain-rules.test.js) · [SET-006 edited](../tests/domain-rules.test.js) · [SET-006 Settings](../tests/domain-rules.test.js) · [SET-006 unsafe](../tests/domain-rules.test.js) · [SET-006 Assign](../tests/domain-rules.test.js) · [trial](../tests/browser/domain_rules.py)

## SET-007 Reviewed removal of redundant assignments

Offer review in all three source views. Group visible UMAC candidates separately from [Firefox coverage](firefox-import.md#import-008-review-firefox-coverage). Check each source against its full list. Only an enabled domain covered by the nearest broader enabled domain with the same container ID is eligible. Keep exact, disabled, Firefox and inheritance rules outside the UMAC batch. Show each surviving parent and preview selected routes in the offline tester. Explain sync and future parent edits. Recheck the revision and the full selection, then make one verified write. Cancel, stale data and read-only sync cannot apply a selection.

**Given** a parent, child and grandchild assigned to Work, **when** both narrower rules are selected, **then** show Work on the surviving parent for both. If the child points to Personal instead, neither rule is redundant.

Keep the [review window](changes/keep-redundant-review-open.md) open after a verified save. Refresh the table and both groups using the current source, search and filters. Announce the change, clear the selection and preserve the position of the next surviving row, falling back to the previous one. With no matches left, show an empty message and focus **Close**. Close or Escape in the list discards pending choices only. Never repeat a write on refresh. If a verified save is followed by a failed refresh, report both outcomes in the window.

**Given** the same chain, **when** only the child is removed, **then** the unchecked grandchild shows the surviving parent and can be reviewed without reopening the list.

Checks · [SET-007 review](../tests/domain-rules.test.js) · [SET-007 selected](../tests/domain-rules.test.js) · [SET-007 stale](../tests/domain-rules.test.js) · [SET-007 cleanup](../tests/domain-rules.test.js) · [trial](../tests/browser/domain_rules.py) · [paired](../tests/browser/domain_rules.py)

## SET-008 Default for new rules

Choose one available named container with the star in Containers. Selecting another moves the star. Pressing the filled star clears it. Start without a default on a fresh install or upgrade from before 0.2.5. Preserve an existing choice during updates. Preserve the identity across renames and restarts. A removal clears it even when an existing rule retains the missing target. Backups use the reviewed identity mapping, with no default in older files. See [sharing](sync.md#sync-008-default-container) and [the approved behavior](changes/default-assignment.md).

Prefill new assignments and the toolbar, tab and link **Assign and reopen** previews. Keep the selection editable and require an explicit save. Recheck the revision and target. Never replace or enable an existing rule through a preselection. Preserve the www guard, existing edits, bulk choices, Firefox copies, inheritance, New tab, Reopen once and automatic routing.

**Given** Work is starred, **when** saving a new assignment to Personal, **then** the saved rule targets Personal and the next new rule starts in Work. A disabled assignment with the same host and mode still requires an explicit replacement.

Checks · [SET-008 optional](../tests/default-assignment.test.js) · [SET-008 backup](../tests/default-assignment.test.js) · [SET-008 automatic](../tests/default-assignment.test.js) · [SET-008 tab](../tests/default-assignment.test.js) · [SET-008 a stronger](../tests/default-assignment.test.js) · [trial](../tests/browser/domain_rules.py) · [check_install](../tests/browser/signed_install.py)

## SET-009 Clean up www.

In Both and UMAC views, review visible saved assignments beginning with one complete `www.` label. Use the same offline suffix guard as SET-006. For an enabled domain with no domain rule at the shortened host, offer to rename it in place. If that parent has an enabled domain rule with the same target ID, offer to remove the redundant child. Show skip reasons for exact or disabled rules, disabled or conflicting parents and unsafe suffixes. Keep imports unchanged until explicitly reviewed. Preserve Firefox originals, inheritance and all unrelated settings.

Start unchecked. Allow individual choices and Select all eligible rules. Preview the combined result, including surviving parents, routes and the wider coverage from each rename. Confirm only the reviewed IDs. Validate the revision, permissions to write and the entire selection again before one verified save. Share confirmed UMAC edits under normal Sync rules. Cancel, Escape, stale reviews or a read-only pause cannot apply a batch. No migration on install, update, restore or Sync delivery. See the [decision and verification plan](changes/assignment-cleanup.md).

**Given** a Work rule for `www.example.org` and no rule for `example.org`, **when** applying its rename, **then** the same ID targets Work on `example.org` and its subdomains. An existing Personal domain at the parent blocks this change even if hidden.

Checks · [SET-009 classify](../tests/domain-rules.test.js) · [SET-009 rename](../tests/domain-rules.test.js) · [SET-009 nested](../tests/domain-rules.test.js) · [SET-009 all selections](../tests/domain-rules.test.js) · [SET-009 stale](../tests/domain-rules.test.js) · [SET-009 Sync](../tests/domain-rules.test.js) · [trial](../tests/browser/domain_rules.py) · [paired](../tests/browser/domain_rules.py)

## SET-010 Toolbar container actions

Show [one row per available Firefox container](changes/toolbar-container-actions.md) below the current container, including from No Container, blank, loading and failed tabs. Keep Firefox order, icons and colours. Highlight the current container and scroll long lists. Exclude No Container, deleted identities, private windows and link or tab menu previews. Offer Settings when no named containers exist.

Clicking the name or **Limit** checkbox changes only that container’s [existing limit](routing.md#route-003-automatic-priority). Explain both states on hover and keyboard focus. Verify the identity, revision and write access, save once and read back the change. Preserve the popup, focus, list position and open tabs. Recheck Reopen once and recalculate any assignment draft for the same destination. A settings change invalidates prior retry and undo actions. Keep the existing backup and [opt-in Sync](sync.md#sync-001-optional-sharing) formats and defaults.

**Given** only a No Container tab, **when** checking Work, **then** Work becomes limited without opening a tab. Clicking **＋** on Work opens one Work tab, closes the popup and preserves the limit.

**Given** a stale row or failed write, **when** changing the limit, **then** show the error and refresh the stored state. During a read-only Sync pause, disable limit changes and leave new tabs available.

Checks · [SET-010 change one limit](../tests/toolbar.test.js) · [SET-010 reject stale](../tests/toolbar.test.js) · [SET-010 disappearing](../tests/toolbar.test.js) · [SET-010 storage refusal](../tests/toolbar.test.js) · [SET-010 update unmatched](../tests/toolbar.test.js) · [SET-010 backup keeps](../tests/toolbar.test.js) · [SET-010 sync the limit](../tests/toolbar.test.js) · [SET-010 read-only](../tests/toolbar.test.js) · [SET-010 saving a limit](../tests/toolbar.test.js) · [SET-010 changing a limit](../tests/request-failure.test.js) · [container_actions](../tests/browser/popup_loading.py) · [trial](../tests/browser/popup_loading.py) · [trial](../tests/browser/page_failure.py) · [incompatible](../tests/browser/settings_sync.py) · [trial](../tests/browser/sync_pair.py)
