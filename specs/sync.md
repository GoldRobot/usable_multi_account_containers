# Firefox settings sync

See the [approved change](changes/firefox-settings-sync.md) and [implementation plan](changes/firefox-settings-sync-plan.md) for the decisions, failure cases and baseline.

## SYNC-001 Optional sharing

Enable separately on each computer. Default off on install and upgrade. Send only site rules, portable container identity and appearance, restrictions, proxy names and links, the default for new rules and the two tab preferences. Keep local IDs, Firefox site assignments, proxy endpoints, authentication, browser data, recovery copies and the switch local. Turning the switch off retains both configurations. Firefox controls delivery.

A [copied Firefox assignment](firefox-import.md#import-004-sync) follows the existing rule format. Review a new container link before copying. The native assignment and any separate local removal stay on the originating computer.

**Given** an existing proxy login, **when** a rule is shared, **then** the other computer receives the rule and profile name without any connection details or login.

Checks · [SYNC-001 0.1.9](../tests/sync.test.js) · [SYNC-001 publish only portable](../tests/sync.test.js) · [SYNC-001 opting out](../tests/sync.test.js) · [transfer](../tests/browser/sync_pair.py)

## SYNC-002 Review before joining

Show both configurations, proposed mappings, conflicts, missing profiles and the deletion warning. Offer merge, download or upload. Require current, unambiguous choices and save a local recovery copy before applying. Cancellation preserves both sides. A blank cache is insufficient evidence to delete anything.

**Given** a reviewed upload, **when** another change arrives before confirmation, **then** require another preview.

Checks · [SYNC-002 reconnect](../tests/sync-pair.test.js) · [SYNC-002 review invalidated](../tests/sync-pair.test.js) · [join](../tests/browser/sync_pair.py)

## SYNC-003 Portable container identity

Pair by a unique name during setup or ask for an explicit mapping. Create missing containers. Maintain a local mapping from shared UUID to Firefox cookie store. Preserve No Container as a special target. Use the UUID for subsequent edits, including native changes. Reusing a name must never reuse a deleted identity.

**Given** Work has different Firefox IDs on both devices, **when** it becomes Team, **then** both stores retain their respective IDs and links.

Checks · [SYNC-003 two identically](../tests/sync.test.js) · [SYNC-003 incoming rename](../tests/sync.test.js) · [SYNC-003 two independently](../tests/sync-pair.test.js) · [incoming](../tests/browser/settings_sync.py)

## SYNC-004 Linked deletion

Only an explicit uncontested deletion of a linked UUID triggers automatic tab closure in all normal windows and removal through Firefox. Preserve a neutral tab if necessary. Check the mapping and closure, retain failed work for retry and remember deletions across restart. Keep missing rule targets blocked. Firefox erases the removed container's own data and site assignments.

**Given** open Work and Personal tabs, **when** an explicit Work deletion arrives, **then** close Work immediately even with unsaved edits and preserve Personal. Missing sync keys never authorize this.

Checks · [SYNC-004 close only linked](../tests/sync.test.js) · [SYNC-004 refused closure](../tests/sync.test.js) · [SYNC-004 retry needs](../tests/sync-pair.test.js) · [SYNC-004 a missing](../tests/sync.test.js) · [incoming](../tests/browser/settings_sync.py) · [trial](../tests/browser/sync_pair.py)

## SYNC-005 Local proxy configuration

Compare unique trimmed names case-insensitively. Apply explicit old and new names in place, keeping local contents. Ask about collisions. Retain local proxy contents on remote removal. An unconfigured placeholder at `0.0.0.0:0` is never an endpoint.

**Given** an incoming Office link with no local match, **when** a request needs Office, **then** block it before any fallback until a valid local profile is configured.

An incoming Office link with no local configuration must leave an unconfigured Office profile. For a known named store, verify the real tabless download failed, returned no page title and reached no lab endpoint.

Checks · [SYNC-005 missing name](../tests/sync.test.js) · [SYNC-005 resolve a normalized](../tests/sync.test.js) · [SYNC-005 unconfigured](../tests/sync-pair.test.js) · [trial](../tests/browser/sync_pair.py) · [test_block_requires_all_network_evidence](../tests/browser/test_sync_download.py) · [test_delayed_callback_never_replays_download](../tests/browser/test_sync_download.py) · [incoming](../tests/browser/settings_sync.py)

## SYNC-006 Offline and conflicting changes

Keep pending changes locally. Compare with the last common configuration. Merge independent edits and coalesce identical edits. Preserve both sides of disputes for a decision, including edit versus delete and conflicting additions for the same normalized host and mode. Never apply partial or invalid data. Show failures, retain local edits on quota errors and allow retry.

**Given** conflicting targets for the same site, **when** another independent change arrives, **then** apply it while keeping the disputed targets available for review.

Checks · [SYNC-006 a local edit](../tests/sync.test.js) · [SYNC-006 a later independent](../tests/sync-pair.test.js) · [SYNC-006 multi-part](../tests/sync-pair.test.js) · [SYNC-006 quota rejection](../tests/sync.test.js)

## SYNC-007 Format compatibility

Version shared data independently of the add-on. Pause both directions and make settings read-only on an unsupported format. Keep the last working routes, native priority, export and local opt-out available. Recheck on startup and incoming changes and automatically resume when compatible.

**Given** unsupported peer data, **when** an open popup attempts an assignment, **then** reject the write without overwriting peer data or applying a deletion.

Checks · [SYNC-007 incompatible startup](../tests/sync.test.js) · [SYNC-007 keep an explicit](../tests/sync-pair.test.js) · [incompatible](../tests/browser/settings_sync.py)

## SYNC-008 Default container

Share the [new rule preference](settings.md#set-008-default-for-new-rules) only after opt-in. Show it during setup and resolve disputes like other preferences. Map the portable UUID on each computer. A missing local identity gives no preselection. Explicit linked deletion clears the star. Validate the optional revision head field against live shared identities. Null clears the choice. Older writers omit the field and their unrelated edits must preserve the choice. Keep the strict v1 payload unchanged.

**Given** Work has different local IDs, **when** starring Work on the first computer, **then** the other marks its own Work. Clearing that star propagates in reverse. Competing choices require review.

Checks · [SYNC-008 outgoing](../tests/default-assignment.test.js) · [SYNC-008 incoming](../tests/default-assignment.test.js) · [SYNC-008 concurrent](../tests/default-assignment.test.js) · [SYNC-008 reviewed](../tests/default-assignment.test.js) · [SYNC-008 starring](../tests/default-assignment.test.js) · [SYNC-008 missing](../tests/default-assignment.test.js) · [SYNC-008 opting out](../tests/default-assignment.test.js) · [paired](../tests/browser/domain_rules.py)
