# Local settings and recovery

## SET-001 Rule editor and tester

Keep assignment and inheritance lists separate. Make bulk edits affect only visible selected rows. The tester must use the navigation decision logic offline and explain the winning rule, any overridden local assignment, the network route and permitted choices. Hide credentials. Only available named targets are eligible for reopen commands. The assignment editor also supports No Container.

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
