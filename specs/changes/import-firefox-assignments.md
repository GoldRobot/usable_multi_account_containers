# Copy Firefox site assignments into UMAC

**Status** · Proposed design and implementation plan for review. Baseline [0.2.0](https://github.com/GoldRobot/usable_multi_account_containers/releases/tag/v0.2.0).

**Owner decisions** · Copy selected Firefox assignments to **Site rules → Assignments**. Never change inheritance rules. Ask separately for each conflict. Import is copy-only. Any cleanup of Firefox originals is a separate reviewed action and outside this implementation.

**Requirements** · Proposed IMPORT-001 through IMPORT-004 touch [ROUTE-001 through ROUTE-003](../routing.md), [SET-001 and SET-003](../settings.md), [NET-001 and NET-002](../network.md) and [SYNC-001, SYNC-003, SYNC-006 and SYNC-007](../sync.md). ROUTE-002's read-only policy remains in force.

## Problem and scope

Firefox's native assignments are local. UMAC already reads them and displays them in Settings. Copying them into UMAC lets the user edit, back up and optionally sync these rules. Import is manual. No action runs on installation or upgrade, and subsequent Firefox changes never update an imported rule automatically.

Use ordinary **Open in** assignments and the existing [routing order](../routing.md#route-003-automatic-priority). Keep the current settings, backup and sync formats. No new priority field or assignment type.

**Given** Firefox sends `example.org` to Work, an inheritance rule covers the site and the current tab is in Personal, **when** the user copies the rule, **then** Firefox still selects Work. If the Firefox original is later removed independently, a Personal tab stays in Personal because inheritance wins. Starting in No Container uses the imported Work assignment.

### IMPORT-001 · Review stored assignments

Add **Import from Firefox** to **Site rules → Assignments**. Query actual stored entries using [Firefox's contextual identities API](https://searchfox.org/firefox-main/source/toolkit/components/extensions/parent/ext-contextualIdentities.js). Show the hostname, scope, container, existing UMAC assignment and proposed result. Offer row selection and bulk selection of safe rows. Preview and cancel write nothing.

| Firefox | UMAC |
| --- | --- |
| Site | Host normalized with the existing rule validator |
| Only this site | Exact host, even though new rules normally default to domain mode |
| Include subdomains | Domain and subdomains, including the base host |
| Assigned container | Same local Firefox container, matched by its cookie store ID |

Use the stored scope. Never expand a parent into individual child entries. Never guess a target by name. Skip invalid hosts, unsupported scopes and missing identities with an explanation. No container creation, proxy edits or reading another extension's data during import.

### IMPORT-002 · Resolve conflicts and save

Compare normalized hostname and match mode **within Assignments only**. Never edit, disable, delete or create an inheritance rule. Exact and domain rules may coexist. Show overlaps separately from duplicate keys.

| Existing UMAC assignment | Action |
| --- | --- |
| None | Add an enabled rule |
| Same scope and target, enabled | Already copied. No duplicate or new ID |
| Different target, including No Container | Ask **Replace** or **Skip** for this row |
| Disabled rule, even at the same target | Ask **Replace and enable** or **Skip** |

Never replace by default. Keep the existing rule ID on replacement. Before confirming, show additions, replacements, skipped rows and sync effects. Recheck the local revision, identities and Firefox entries. Reject stale confirmation. Save the batch through the normal background settings queue. Verify the persisted result before reporting success. Copying never removes anything from Firefox.

### IMPORT-003 · Firefox stays in control

**Import from Firefox** may read native assignments. It must never set, update or remove native assignments, containers or site data. There is no cleanup checkbox, automatic deletion or background mirroring. Repeated imports, cancellation, failure, syncing the copies and restarting must leave the originals alone. Existing SYNC-004 behavior for a separate, explicit linked container deletion is unchanged. Firefox's own assignments continue to win, including when Firefox Multi-Account Containers is disabled. A later change in Firefox does not edit the UMAC copy. Reopening the importer shows the new comparison.

Keep the existing priority order. Do not introduce a priority flag or a new type of rule. If a parent Firefox assignment still covers a child after the child’s original is removed elsewhere, the parent can still override the imported rule. The preview should identify overlapping Firefox and inheritance rules. When predicting the winner, reuse the rule tester.

**Separate follow-up** · A reviewed cleanup tool can be designed independently. It would require explicit local confirmation, a verified matching copy, a preview of changes to the effective container and proxy, and recovery for partial failure. For example, removing a Firefox exception for `mail.example.org` can expose the Firefox parent for `example.org`. There is no native write operation in the import plan.

### IMPORT-004 · Two computers

With sync off, the copy stays local. With sync on, preview that the imported sites will be shared. Flag any previously unlinked target that would join sync under the existing [container mapping rules](../../src/shared.js). Its proxy details stay local. Keep routes with missing required proxies blocked.

A local save cannot confirm receipt. Show sync errors separately. On the other computer, a remaining Firefox assignment still wins. Only standard UMAC records participate in sync. Respect the existing read-only pause. No raw native records, local IDs or cleanup instructions travel with the copied rules.

## Acceptance examples

| ID | Given | When | Then | Planned check |
| --- | --- | --- | --- | --- |
| IMPORT-001 | One exact host, a parent and a Unicode alias | Preview and cancel | Correct scopes and normalized labels. Neither side changes | UI and unit tests |
| IMPORT-002 | Two target conflicts and an existing inheritance rule | Replace one row, skip another, repeat import | Only the chosen assignment changes. Inheritance is identical. No duplicate is created | Background tests |
| IMPORT-002 | A Firefox assignment changed after preview or saving fails | Confirm | No Firefox deletion. Report the stale decision or write error | Failure injection |
| IMPORT-003 | Work in Firefox and Personal by inheritance | Copy, navigate and restart with Mozilla's extension disabled | Firefox still selects Work. Its original scope and target are unchanged | Firefox priority trial |
| IMPORT-003 | The original is later removed by the test harness | Navigate from Personal and from No Container | Personal inherits. No Container uses the Work assignment. Check the actual proxy | Routing and browser tests |
| IMPORT-004 | Different local IDs and a conflicting native assignment on the other computer | Deliver a shared rule | Correct mapping. The peer's Firefox rule wins. No remote cleanup | Two-profile Firefox trial with simulated delivery |

## Plan and tasks

- [ ] Approve the proposed behavior. Keep the current specs authoritative until then.
- [ ] Write failing tests first. Extend [routing cases](../../tests/routing.test.js), [Firefox priority checks](../../tests/browser/firefox_priority.py) and the [two-profile trial](../../tests/browser/sync_pair.py). Confirm the import gap on 0.2.0 and preserve existing precedence tests.
- [ ] Build the preview and conflict comparison as pure functions. Add background review and apply commands, then the Settings UI. Add no per-navigation queries or new permissions.
- [ ] Assert zero native writes in the import path. Cover changed records, overlapping scopes, sync conflicts and network consequences. Update current specs and user guidance.
- [ ] Run Node, Python and Firefox checks on Linux and Windows via GitHub Actions. Create assignments with Firefox Multi-Account Containers, disable it, copy, restart and verify the original assignments, actual container and proxy. Only the test harness may remove a synthetic original in a disposable profile to exercise fallback. Include default-store and named downloads.
- [ ] Record results and limitations. Merge and release are separate decisions.

## Results

Planning only. No migration executed. The baseline [routing decision](../../src/routing.js) and [background settings queue](../../src/background.js) already supply the routing and save paths.
