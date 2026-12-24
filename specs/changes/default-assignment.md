# Default container for new assignments

**Status** · Approved 25 December 2026 for 0.2.5, implemented and tested on Ubuntu and Windows. The owner included Firefox Sync.

**Requirements** · SET-008 and SYNC-008. Preserve SET-001, SET-004, SET-006, ROUTE-003, ROUTE-005, IMPORT-002 and SYNC-001 through SYNC-007.

## Problem and scope

Today each new assignment begins with **Choose a container**. Mark one named container in Settings → Containers with an accessible star. Selecting another moves the star. Selecting the same star again clears it. Start with none on a new installation or upgrade. Follow the local identity through renames and clear a lost identity. Never substitute another container with the same name.

Prefill **Open in** for new exact and domain assignments and the shared **Assign and reopen** form in the toolbar and tab and link menus. Preview immediately, preserve explicit choices, require a click to save and recheck the draft before executing. A preselection may never replace or enable an existing assignment. Keep the existing guard on shortening www. Leave navigation, proxy policy, edits, bulk actions, imports, inheritance, New tab and Reopen once unchanged.

Keep the preference locally and include it in reviewed JSON backups using the existing explicit mapping. With Sync enabled, use the portable container UUID. Share a clear as well as a selection. Compare conflicting choices and keep the local value until resolution. A computer without a mapped identity shows the placeholder. No new permissions or credentials.

## Acceptance examples and plan

| Requirement | Given | When | Then | Check |
| --- | --- | --- | --- | --- |
| SET-008 | No star | Star Work and enter www.example.org | Work and example.org appear, saving opens the original URL through Work | Firefox editor and toolbar |
| SET-008 | Work starred | Pick Personal, change scope and save | Only this assignment uses Personal, the next starts in Work | Firefox editor |
| SET-008 | A saved rule or a stale preview | Try the automatic target | No replacement or activation | Node and Firefox |
| SET-008 | Work renamed, deleted or restored | Reopen Settings | Preserve the ID, clear a deletion, remap a backup | Node and Firefox |
| SYNC-008 | Different local IDs | Share, change, then clear the star | Use local IDs on both sides and transfer only UUIDs | Two disposable profiles |
| SYNC-008 | Older peer, concurrent choices or corrupt data | Receive revisions | Preserve compatibility, review disputes, reject malformed data | Node |

1. Reproduce the gap on unchanged 0.2.4 in Node and signed Firefox on Ubuntu and Windows.
2. Implement validation, mapping and the reviewed Sync preference. Wire the star and assignment forms. Keep preselection out of the router.
3. Run all unit checks and the browser trial on both platforms. Recheck the staged and signed builds, then verify both update cases from 0.2.4.
4. Clear the star to recover the previous interface. Retain the existing release recovery process. Never replace published assets.

## Verification before signing

- [Baseline Node cases](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51639860930) failed against the unchanged source. [Signed Firefox baseline](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51639860856) verified 0.2.4 and reproduced the missing star on both platforms.
- [Candidate checks](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51640389449) and the [browser trial](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51640389541) passed on Ubuntu 24.04 and Windows Server 2025 with Firefox 162.0.2. The editor kept the manual override. The toolbar showed the route before saving, required a choice for the disabled exact rule and reopened the original URL via proxy A. Paired profiles with different IDs exchanged selections and a clear. This exercises Firefox storage with simulated delivery. Live Mozilla account delivery remains untested.
- Local comparison with the actual 0.2.4 Sync reader confirmed that choosing Work, switching to Personal and clearing the star left its v1 payload readable each time. The 0.2.5 reader recovered the UUIDs and the clear. Additional checks cover opt-out, a missing local identity with another container of the same name, and a stronger local or Firefox assignment.

Run the [verification commands](../README.md#verification) and [release workflow](../../.github/workflows/firefox-release.yml) for the signed package. See the [release guide](../../docs/github-releases.md#updating-to-025) for upgrade and recovery instructions.
