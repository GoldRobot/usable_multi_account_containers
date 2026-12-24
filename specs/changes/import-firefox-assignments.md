# Copy Firefox site assignments into UMAC

**Status** · Approved on 24 December 2026 and implemented on the feature branch. See the [current requirements](../firefox-import.md), [implementation plan and test results](import-firefox-assignments-plan.md) and [0.2.0 baseline](https://github.com/GoldRobot/usable_multi_account_containers/releases/tag/v0.2.0).

**Owner decisions** · Copy selected Firefox assignments to **Site rules → Assignments**. Never change inheritance rules. Ask separately for each conflict. Import is copy-only. Show two explicit import modes and a separate removal action. Use a green background for Firefox rows with any matching UMAC rule and yellow for rows with none. The built-in Rule Tester supplies the color and distinguishes Firefox rules from UMAC rules.

**Requirements** · IMPORT-001 through IMPORT-004 and IMPORT-006 touch [ROUTE-001 through ROUTE-005](../routing.md), [SET-001 and SET-003](../settings.md), [NET-001 and NET-002](../network.md) and [SYNC-001, SYNC-003, SYNC-006 and SYNC-007](../sync.md). The only approved exception to ROUTE-002's read-only policy is explicit local removal under IMPORT-003. IMPORT-005 is deferred to [NiceToHave](../../docs/NiceToHave.md).

## Problem and scope

Firefox's native assignments are local. UMAC already reads them and displays them in Settings. Copying them into UMAC lets the user edit, back up and optionally sync these rules. Import is manual. No action runs on installation or upgrade, and subsequent Firefox changes never update an imported rule automatically.

Use ordinary **Open in** assignments and keep the existing [routing order](../routing.md#route-003-automatic-priority). Keep the current rule, backup and sync formats. No new priority field or assignment type.

**Given** Firefox sends `example.org` to Work, an inheritance rule covers the site and the current tab is in Personal, **when** the user copies the rule, **then** Firefox still selects Work. If the Firefox original is later removed independently, a Personal tab stays in Personal because inheritance wins. Starting in No Container uses the imported Work assignment.

### IMPORT-001 · Compare and import individual assignments

Show the Firefox assignments in **Site rules → Assignments**. Query actual stored entries using [Firefox's contextual identities API](https://searchfox.org/firefox-main/source/toolkit/components/extensions/parent/ext-contextualIdentities.js). Show the hostname, Firefox scope, container and any matching UMAC rules. Each row has three actions.

| Action | Result for a Firefox entry assigning `example.org` to Work |
| --- | --- |
| **Import as subdomain rule** | Copy to Work using Domain and subdomains. Covers `example.org`, `mail.example.org` and deeper descendants. |
| **Import as exact rule** | Copy to Work using Exact host. Covers only `example.org`. |
| **Remove rule** | Remove only this Firefox assignment on this computer after confirmation. Preserve the UMAC copy. |

The clicked button chooses the UMAC scope independently of the Firefox scope. An exact-only Firefox entry can be copied as a broader rule without changing the original. Never strip a subdomain from the stored hostname. Importing `mail.example.org` in domain mode cannot match `example.org` or `shop.example.org`. Disable the subdomain action for IP addresses and single-label hosts. Show the reason.

Turn a Firefox row **green** and show **In UMAC** if **any saved UMAC rule matches the row's hostname**. When the tester finds no matching UMAC rule, use a **yellow** background and show **No UMAC match**. Read only the UMAC matches reported by the built-in Rule Tester (IMPORT-006). Check both Assignments and Inheritance. A rule can match regardless of its target container, enabled state or whether it wins a routing decision. Show the matching rule's list, hostname, scope and enabled state, plus the target for assignments. Label a different container or a disabled rule explicitly.

Use [UMAC's hostname matching rules](../routing.md#route-001-host-matching) after normalization. An exact rule covers only its own host. A domain rule covers its host and descendants at any depth, with a dot separating each label. Compare the Firefox row's actual hostname against the UMAC rule's scope. An entry for a child never covers its parent or siblings.

| Saved UMAC rule | Firefox row | Background |
| --- | --- | --- |
| Domain and subdomains on `example.org` | `example.org`, `mail.example.org`, `a.mail.example.org` | Green |
| Domain and subdomains on `example.org` | `otherexample.org`, `example.org.evil.test` | Yellow |
| Exact host on `example.org` | `example.org` | Green |
| Exact host on `example.org` | `mail.example.org` | Yellow |
| Domain and subdomains on `mail.example.org` | `example.org`, `shop.example.org` | Yellow |

Each example assumes the listed UMAC rule is the only one saved. Refresh the indicator after edits, imports, removals and incoming sync changes. Green means a hostname match. It does not imply identical routing, a duplicate import or permission to remove anything. Both import actions remain available for valid scopes.

Use the existing host normalizer and the actual local Firefox cookie store ID. Never guess a target by name. Skip invalid hosts and missing identities with an explanation. Import never creates containers, edits proxies or reads another extension's private data.

### IMPORT-002 · Resolve conflicts and save

Compare normalized hostname and match mode **within Assignments only**. Never edit, disable, delete or create an inheritance rule. Exact and domain rules may coexist. For example, a domain rule on `example.org` turns `mail.example.org` green. Importing `mail.example.org` as an exact assignment still creates a separate entry if that exact key is free. The parent stays unchanged.

| Existing UMAC assignment | Action |
| --- | --- |
| None | Add an enabled rule |
| Same scope and target, enabled | Already copied. No duplicate or new ID |
| Different target, including No Container | Ask **Replace** or **Skip** for this row |
| Disabled rule, even at the same target | Ask **Replace and enable** or **Skip** |

Compare against the mode selected by the import button. Never replace by default. Keep the existing rule ID on replacement. Show the chosen scope, any replacement and sync effects. Recheck the local revision, identities and Firefox entry. Reject stale confirmation. Save each confirmed change through the normal background settings queue. Verify the persisted result before reporting success. Copying never removes anything from Firefox.

### IMPORT-003 · Keep import and removal separate

Both import actions read native assignments. Neither may set, update or remove native assignments, containers or site data. There is no cleanup checkbox, automatic deletion or background mirroring. Repeated imports, cancellation, failure, syncing the copies and restarting must leave the originals alone. Existing SYNC-004 behavior for a separate, explicit linked container deletion is unchanged. Firefox's own assignments continue to win, including when Firefox Multi-Account Containers is disabled. A later change in Firefox does not edit the UMAC copy. Reopening the importer shows the new comparison.

If a parent Firefox assignment still covers a child after the child’s original is removed elsewhere, the parent can still override the imported rule. The preview should identify overlapping Firefox and inheritance rules. When predicting the winner, reuse the rule tester.

**Confirmed removal** · The separate **Remove rule** button removes the local Firefox assignment. Confirm the hostname, scope, container and expected routing impact, including any parent that would take over. Warn when there is no UMAC copy. Recheck the exact stored entry before removal and verify the outcome afterwards. Firefox removes by hostname alone. Never delete a parent in place of a child, a UMAC rule or the container. Stop on changed data or failure. No bulk or remote removal.

### IMPORT-004 · Two computers

With sync off, the copy stays local. With sync on, preview that the imported sites will be shared. Flag any previously unlinked target that would join sync under the existing [container mapping rules](../../src/shared.js). Its proxy details stay local. Keep routes with missing required proxies blocked.

A local save cannot confirm receipt. Show sync errors separately. On the other computer, Firefox assignments retain priority. Only standard UMAC records participate in sync. Respect the existing read-only pause. No raw native records, local IDs or cleanup instructions travel with the copied rules.

### IMPORT-006 · Use the built-in Rule Tester for highlighting

The Firefox list and the interactive **Rule Tester** must consume the same offline test result. Extend the existing [background test command](../../src/background.js) and [test engine](../../src/events.js). Reuse [UMAC's routing logic](../../src/routing.js) for host and subdomain matching. The Firefox list must never implement its own hostname comparison, infer a match from the selected container or parse a displayed explanation.

For each tested hostname, return separate structured results and label them in the [tester](../../src/ui/model.js).

| Result | What to show | Counts toward green |
| --- | --- | --- |
| Firefox assignment | Matching native site, scope, container and whether UMAC is using it | No |
| UMAC assignment | Matching saved hosts, scopes, targets and enabled states | Yes |
| UMAC inheritance | Matching saved hosts, scopes and enabled states | Yes |
| Effective route | Winning source, reason, actual target and proxy or block | No |

After a successful check, a row is green if either UMAC match list contains an entry and yellow if both are empty. Report disabled, overridden and inapplicable matches separately from the active winner. A disabled rule never directs traffic. An inherited destination still requires an eligible named source. A change in the winning route does not by itself change the row color. A tester failure shows **Unable to check** with a retry option and uses neither result color.

**Given** Firefox assigns `mail.example.org` to Work, **when** the tester also finds the UMAC domain rule `example.org` → Personal, **then** show both sources, identify Firefox as the winner and color the row green. Removing the UMAC rule makes the row yellow even though the same Firefox assignment still wins.

Evaluate the visible rows together against a consistent settings revision. Discard stale results after edits or incoming changes. Keep this comparison in the offline tester. Do not fetch sites, perform DNS lookups, open tabs or add extra work to each navigation.

## Acceptance examples

| ID | Given | When | Then | Planned check |
| --- | --- | --- | --- | --- |
| IMPORT-001 | Firefox assigns only `mail.example.org` to Work | Try both import modes | Exact covers only the host. Domain mode adds its descendants. No sibling matches | UI and unit tests |
| IMPORT-001 | One matching rule and one missing | Compare and import | Green and yellow rows have distinct text. A successful import turns the yellow row green immediately | Settings UI |
| IMPORT-001 | Only a parent domain rule exists | Compare the base, deep descendants and similar suffixes, then change it to exact | Only the base and true descendants start green. Only the base stays green | Host matching and Settings UI |
| IMPORT-001 | Matching inheritance, disabled or different-target rule | Compare the row, then remove the last matching rule | Green with the match details, then yellow | Settings UI |
| IMPORT-002 | A parent makes a Firefox child row green | Import the child as an exact assignment | Add the child without replacing the parent or changing inheritance | Background tests |
| IMPORT-002 | Two target conflicts and an existing inheritance rule | Replace one row, skip another, repeat import | Only the chosen assignment changes. Inheritance is identical. No duplicate is created | Background tests |
| IMPORT-002 | A Firefox assignment changed after preview or saving fails | Confirm | No Firefox deletion. Report the stale decision or write error | Failure injection |
| IMPORT-003 | Work in Firefox and Personal by inheritance | Copy, navigate and restart with Mozilla's extension disabled | Firefox still selects Work. Its original scope and target are unchanged | Firefox priority trial |
| IMPORT-003 | The original is later removed by the test harness | Navigate from Personal and from No Container | Personal inherits. No Container uses the Work assignment. Check the actual proxy | Routing and browser tests |
| IMPORT-004 | Different local IDs and a conflicting native assignment on the other computer | Deliver a shared rule | Correct mapping. The peer's Firefox rule wins. No remote cleanup | Two-profile Firefox trial with simulated delivery |
| IMPORT-006 | Firefox is the only match | Test the hostname in both views | Firefox wins. The Firefox row stays yellow and says **No UMAC match** | Tester and list integration |
| IMPORT-006 | Firefox Work and UMAC Personal both match | Compare both views and then remove only the UMAC match | Both sources identified. Green becomes yellow while the winner stays Work | Tester and list integration |
| IMPORT-006 | A newer test finishes before an older batch | Render the list | Only the current revision sets the colors. No browser navigation or DNS requests | Background and UI tests |

## Plan and tasks

- [x] Approve the behavior. Keep the topic specs aligned with the running version until implementation.
- [x] Write failing [background tests](../../tests/firefox-import.test.js) and [Firefox trials](../../tests/browser/firefox_import.py) using the existing priority and two-profile harnesses. Preserve existing precedence tests.
- [x] Extend the built-in Rule Tester with separate Firefox and UMAC matches. Test parity between the [interactive results](../../tests/ui.test.js) and the list colors.
- [x] Build the preview and conflict comparison as pure functions. Add background review and apply commands, then the Settings UI. Add no per-navigation queries or new permissions.
- [x] Assert zero native writes in the import path. Cover changed records, overlapping scopes, sync conflicts and network consequences. Update current specs and user guidance.
- [x] Run Node, Python and Firefox checks on Linux and Windows via GitHub Actions. Create assignments with Firefox Multi-Account Containers, disable it, copy, restart and verify the original assignments, actual container and proxy. Verify removal separately using synthetic assignments only, including cancel and stale confirmation. Include default-store and named downloads.
- [x] Record results and limitations. Merge and release are separate decisions.

## Results

See the [before and after evidence](import-firefox-assignments-plan.md#baseline-evidence). The [import commands](../../src/firefox-import.js) run on the [background settings queue](../../src/background.js). The [Firefox list](../../src/ui/firefox-import.js) uses the [offline tester](../../src/events.js).
