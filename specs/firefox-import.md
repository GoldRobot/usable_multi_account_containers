# Firefox site assignment import

See the [approved change](changes/import-firefox-assignments.md) and [implementation and test evidence](changes/import-firefox-assignments-plan.md). The optional priority switch (IMPORT-005) remains in [NiceToHave](../docs/NiceToHave.md). [Automatic priority](routing.md#route-003-automatic-priority) stays unchanged.

## IMPORT-001 Firefox list

Show each stored Firefox entry in the [unified assignment list](settings.md#set-005-one-assignment-list) with hostname, scope and local container. Color it green (**In UMAC**) when either saved UMAC list matches the hostname, including a disabled rule or a different target. Otherwise show yellow (**No UMAC match**). Show the matching rules beneath the entry. Only the [offline tester](#import-006-offline-rule-tester) determines this status.

Offer **Import as exact rule** and **Import as subdomain rule** independently of Firefox scope. Preserve the normalized host and live cookie store ID. Explain unavailable identities, invalid hosts and exact-only IPs or single labels. Show broader coverage, network route, blocked proxies and sharing effects inline before copying. Never infer identity from a display name.

**Given** a domain assignment on `example.org` and Firefox entries for `a.mail.example.org` and `otherexample.org`, **when** changing the assignment to exact mode, **then** the child changes from green to yellow and the lookalike stays yellow.

Checks · [IMPORT-001 list and interactive](../tests/firefox-import.test.js) · [IMPORT-001 IPs](../tests/firefox-import.test.js) · [exercise](../tests/browser/firefox_import.py)

## IMPORT-002 Copy with review

Copy one entry into Assignments using the selected scope. Compare by normalized hostname and mode. Add a new enabled rule immediately if free, without confirmation. For the same enabled target show **Already copied** and disable only that mode’s copy button. Require explicit replacement or skip for a different target or a disabled assignment, including No Container. Preserve the ID on replacement. Copy never changes Firefox or inheritance. Recheck the revision, identity and stored entry before applying the review once. Verify local storage before publishing the copy to sync.

**Given** a parent domain already makes a child green, **when** importing the child as an exact assignment, **then** it gets its own rule without replacing the parent. A changed review or failed write cannot report success.

Checks · [IMPORT-002 green parent](../tests/firefox-import.test.js) · [IMPORT-002 skip](../tests/firefox-import.test.js) · [IMPORT-002 an unverified](../tests/firefox-import.test.js)

## IMPORT-003 Local removal

Only a separate **Remove rule** confirmation may remove one stored Firefox assignment on this computer. Show the original scope and target, warn about missing or narrower coverage, and preview the outcome including a covering parent or applicable inheritance. Recheck before deletion and verify the remaining entries. Stop on changed data or an uncertain result. Never retry automatically. Firefox accepts a hostname for deletion and cannot make the final check and removal atomic. Preserve copies, other sites, containers and tabs.

**Given** Firefox sends a site to Work and a saved inheritance rule covers it, **when** the original is removed after copying, **then** a named Personal tab can inherit while No Container uses the Work copy. A remaining Firefox parent still takes priority.

Checks · [IMPORT-003 remove only](../tests/firefox-import.test.js) · [IMPORT-003 a covering parent](../tests/firefox-import.test.js) · [IMPORT-003 native removal](../tests/firefox-import.test.js) · [stale_removal](../tests/browser/firefox_import.py) · [native_trial](../tests/browser/firefox_import.py)

## IMPORT-004 Sync

A copy participates in [normal settings sync](sync.md) only when enabled. Explain sharing and new links on the row before copying. Map targets by shared UUID. Keep Firefox originals, local removals, cookie store IDs and proxy credentials local. Respect the read-only pause for both actions. Preserve a local save on upload failure and keep missing proxies blocked.

**Given** different Firefox targets for the same host on two computers, **when** a copy arrives, **then** the receiver shows the matching UMAC rule in green and continues using its own Firefox target.

Checks · [IMPORT-004 copy travels](../tests/firefox-import.test.js) · [IMPORT-004 incompatible](../tests/firefox-import.test.js) · [IMPORT-004 local save](../tests/firefox-import.test.js) · [IMPORT-004 a missing proxy](../tests/firefox-import.test.js) · [pair_trial](../tests/browser/firefox_import.py)

## IMPORT-006 Offline Rule Tester

Return Firefox, all matching UMAC assignments and all matching UMAC inheritance separately from the active decision. Use the same hostname predicate as navigation. Show scope, enabled state, target where applicable, effective route and network consequences. Batch visible sites at one revision. Discard stale responses. On failure show **Unable to check** and **Retry** without either color. Never contact destinations or open tabs. Keep this enumeration out of network listeners.

**Given** a saved disabled inheritance rule and an active Firefox assignment, **when** the user removes the last UMAC match, **then** the Firefox row turns yellow and Firefox still wins, even if an older check finishes last.

Checks · [IMPORT-006 one comparison](../tests/ui.test.js) · [IMPORT-006 enumerate](../tests/firefox-import.test.js) · [inspect](../tests/browser/firefox_import.py) · [check_refresh](../tests/browser/firefox_import.py)

## IMPORT-007 Selected Firefox assignments

Capture the visible selected Firefox entries and one mode for the entire import. Skip unsupported entries with reasons. Apply [the same copy rules](#import-002-copy-with-review) to each host. When any conflict exists, show one review with the number of free additions and each conflict's host, mode, old and new destinations and enabled states. Default each to **Skip** and require an explicit choice per replacement. Never offer Replace all. Cancel or Escape discards the whole batch, including free additions.

Use a single-use token and recheck the revision, Firefox records, live identities and sync state on the background queue. Reject a stale batch before writing and ask for a refresh. Save accepted changes together once and verify local storage. Report added, replaced, unchanged and skipped totals with reasons separately from any sync issue. Keep filters and refresh the list and tester results. Never allow bulk Firefox deletion.

**Given** one new site, an identical enabled copy and two conflicts, **when** replacing one and skipping the other, **then** one verified write adds one rule, replaces one, keeps one unchanged and skips one. Both Firefox originals and UMAC inheritance stay intact.

Checks · [IMPORT-007 free additions](../tests/firefox-import.test.js) · [IMPORT-007 subdomain batch](../tests/firefox-import.test.js) · [IMPORT-007 forbid bulk removal](../tests/firefox-import.test.js) · [IMPORT-007 quota failure](../tests/firefox-import.test.js) · [one_click](../tests/browser/firefox_import.py) · [unified_table](../tests/browser/firefox_import.py)

## IMPORT-008 Review Firefox coverage

In Both and Firefox, include visible Firefox entries in Review redundant rules. Only the nearest strictly broader Firefox domain that covers subdomains and targets the same live container can establish redundancy. Check hidden parents and exceptions. Never infer subdomain scope for an exact or unspecified record. Ignore invalid, ambiguous and unavailable identities. Firefox 162 exposes exact sites. The subdomain trial requires a build that supports the scope flag.

Show **Also covered by UMAC** separately when the winning enabled UMAC assignment at the hostname targets the same identity. Explain that this comparison applies at the hostname and that inheritance can change routing after removal. Keep Firefox entries out of local batches. Use [individual removal](#import-003-local-removal) with before and after route previews, fresh checks and local verification. See the [decision](changes/assignment-cleanup.md).

**Given** a Firefox Work parent covering subdomains and an exact Firefox Work child, **when** reviewing only the visible child, **then** show the hidden parent. Confirming removal removes only the child. With an exact parent, show only any independent UMAC coverage.

Show the single-site confirmation inside [the open review](settings.md#set-007-reviewed-removal-of-redundant-assignments). Focus **Cancel**. Cancel or Escape returns to the same entry if present. A verified removal returns to the updated list with the next review action in view. No destructive action receives automatic focus. Block repeated submission. On stale data, read-only Sync or uncertain removal, explain the problem and offer **Refresh** without retrying the removal. The ordinary table confirmation is unchanged.

**Given** several filtered Firefox matches, **when** the user removes one and cancels the next confirmation, **then** the window stays open on the second match. Only the first original was removed.

Checks · [IMPORT-008 nearest](../tests/firefox-import.test.js) · [IMPORT-008 local](../tests/firefox-import.test.js) · [IMPORT-008 repeated](../tests/firefox-import.test.js) · [IMPORT-008 checked](../tests/firefox-import.test.js) · [IMPORT-008 ambiguous](../tests/firefox-import.test.js) · [review_firefox](../tests/browser/firefox_import.py) · [continue_review](../tests/browser/firefox_import.py) · [subdomain_trial](../tests/browser/firefox_import.py)
