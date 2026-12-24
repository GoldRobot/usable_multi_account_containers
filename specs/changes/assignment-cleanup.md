# Paste URLs and review Firefox and www assignments

**Status** · Implemented for 0.2.6

**Owner decision** · 2026-12-25. Support full HTTP(S) addresses, include Firefox assignments in redundant rule review and introduce a separate, optional **Clean up www.** review for saved UMAC rules.

**Requirements** · [SET-006 and SET-007](../settings.md#set-006-new-domain-assignments), new SET-009 and IMPORT-008. Preserve [SET-005 and SET-008](../settings.md), [ROUTE-001 through ROUTE-005](../routing.md), [IMPORT-003 and IMPORT-007](../firefox-import.md) and [Sync](../sync.md).

## Problem and scope

0.2.5 rejects a pasted address, only checks UMAC for redundancy and has no way to shorten earlier www rules together. Keep the two reviews separate. A redundant rule already has equivalent coverage. A rename can send the parent and sibling hosts to a new container and proxy.

Keep the field editable. Show removed URL parts in grey with strikeout. Hide query and fragment details from the preview. Only the normalized hostname belongs in stored settings, backups and Sync. Apply existing www shortening only to new domain assignments. Exact hosts and edits retain www. Leave Firefox imports, inheritance, the navigation URL, proxy host fields and persisted validation unchanged.

Evaluate visible candidates against hidden rules too. A Firefox original requires an individual review and confirmation on this computer. Report matching UMAC coverage separately because removing Firefox priority can expose inheritance and local exceptions. UMAC bulk actions cannot delete Firefox entries.

## Acceptance examples

| Requirement | Given | When | Then | Check |
| --- | --- | --- | --- | --- |
| SET-006 | `https://www.nexusmods.com/` | Toggle exact then domain | Preview www.nexusmods.com then nexusmods.com. Keep the typed value. | [Editor](../../tests/browser/domain_rules.py) |
| SET-006 | A port, path, query and fragment | Assign and reopen | Store the host and reopen the original destination. Reject credentials, unsafe suffixes and malformed URLs. | [Domain tests](../../tests/domain-rules.test.js) |
| IMPORT-008 | Firefox parent includes subdomains | Review its child in a filtered view | Offer one confirmed local removal only when the nearest such parent targets the same identity. | [Firefox tests](../../tests/firefox-import.test.js) |
| IMPORT-008 | An enabled UMAC copy alone | Review a Firefox site | Show the match separately. Preserve Firefox priority and show the effect of removal. | [Native trial](../../tests/browser/firefox_import.py) |
| SET-009 | www.example.org assigned to Work | Select a rename | Save example.org with the original ID and target. Show the wider coverage and route. | [Domain tests](../../tests/domain-rules.test.js) |
| SET-009 | The parent already goes to Work | Select the child | Keep the parent and remove only the redundant child. | [Editor](../../tests/browser/domain_rules.py) |
| SET-009 | Disabled rule, unsafe suffix, disabled or different parent, exact host | Select all eligible | Skip these rules. Cancel, stale data and read-only Sync cannot apply changes. | [Domain tests](../../tests/domain-rules.test.js) |

## Plan and tasks

1. Reproduce the gaps with Node tests on the background queue and with disposable Firefox profiles on Ubuntu and Windows using the signed 0.2.5 baseline.
2. Share URL parsing between assignment preview and save. Keep the rule matcher and actual requests unchanged.
3. Check native coverage using the full Firefox list. Reuse single-site removal, live checks and the offline tester. Keep native and local operations separate.
4. Plan www renames and removals from the saved list. Show skips and the combined outcome, require an explicit selection and revalidate it before a single verified write. Test round trips through backup and simulated Sync delivery.
5. Update current requirements and user guidance. Run unit tests, lint, packaging and both browser platforms. Recheck master, sign and repeat on the signed package before publication. Verify both public update cases per OS.

## Recovery and limits

No new permissions, stored fields or upgrade migration. Export a backup before a batch. Restore it with reviewed mappings to recover local rules. Firefox originals are outside that backup. Firefox removal is individually verified but the API cannot make checking and deleting atomic. Browser Sync trials relay records between disposable profiles without a live Mozilla account.

## Results

- The unchanged 0.2.5 suite passed 275 tests. Eleven new Node examples failed before implementation. The signed 0.2.5 [editor baseline](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51647154564) reproduced the missing URL preview and cleanup button on both platforms. The [Firefox review baseline](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51647554972) reproduced the missing action on Linux stable and both Nightly platforms. Windows stable timed out starting the restarted baseline browser.
- Firefox 162.0.2 does not accept a subdomain flag on a native assignment. The initial fixture failed on both systems. Test a real exact parent on stable and a real subdomain parent with Firefox Nightly 164.0a1. The [six import trials](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51647927433) passed on Ubuntu 24.04 and Windows Server 2025, including separate UMAC coverage, cancellation and individual removal.
- [Domain checks](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51647927421) passed on both systems. The URL preview kept the input editable and the popup reopened the original address through proxy A. Cancel preserved settings. A selected rename changed a sibling from proxy A to B. The second profile received the rename and deletion with its own local identity. [Toolbar regression checks](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51647927529) and [unit checks](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51647927436) passed.
- Additional checks exercise editing a URL, deselecting all, mixed browser and UMAC actions, and every eligible selection across 256 four-level www chains. Release verification repeats both editor and native trials with the signed extension. Automatic update trials check that an old www rule and a starred or unset default survive restart.

Local recheck · `npm test` passed 289 tests. The browser and release Python suites passed 4 and 6 tests. `npm run lint` reported no add-on errors, warnings or notices. `python3 tools/build.py` succeeded and two `python3 tools/release.py build v0.2.6` runs produced identical unsigned archives.
