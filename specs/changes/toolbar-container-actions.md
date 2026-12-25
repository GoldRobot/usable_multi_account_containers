# SET-010 · Container limits and new tabs in the toolbar popup

**Status** · Verified on Ubuntu 24.04 and Windows Server 2025 · 26 December 2026

**Owner decision** · Approved the combined toolbar list and release 0.2.9. Allow one-click changes to **Limit to designated sites** for any container, even when no container tab is open. Combine the controls with **New tab** in one list.

**Related requirements** · [ROUTE-003](../routing.md#route-003-automatic-priority), [ROUTE-004](../routing.md#route-004-sources-and-redirects), [ROUTE-005](../routing.md#route-005-explicit-commands), [SYNC-001](../sync.md#sync-001-optional-sharing), [SYNC-007](../sync.md#sync-007-format-compatibility) and [NET-005](../network.md#net-005-page-failures-and-retry).

## Toolbar popup

Open the toolbar popup from any regular tab. Below the current container name, show one row per available Firefox container. Replace the existing **New tab** dropdown and button with the **＋** buttons in this list.

**Current tab · No Container**

| Container | Limit | New tab |
| --- | :---: | :---: |
| Personal | ☐ | ＋ |
| Work | ☑ | ＋ |
| Banking | ☑ | ＋ |
| Shopping | ☐ | ＋ |

Use each container’s Firefox icon and colour, preserve the existing order and highlight the current container when applicable. Keep the list expanded and let long lists scroll. Keep **Reopen once** and **Assign and reopen** below it.

## Behaviour

- **Limit** uses the existing **Limit to designated sites** setting. Clicking the checkbox or its label saves immediately. Keep the popup open and preserve the list position so the user can change several containers. Changing a limit never opens, moves or reloads a tab.
- **Unchecked** keeps destinations with no matching rule in that container with its cookies and network settings. **Checked** sends them to No Container. Explain both states on hover and keyboard focus. Apply the change to future navigations in all tabs of that container. Preserve Firefox assignments, inheritance, explicit local rules and proxy requirements.
- **＋** opens one new tab in the selected container and closes the popup on success. It leaves every limit unchanged. Give each control a container-specific accessible name, such as “Open a new tab in Work” or “Limit Work to designated sites”.
- Show the list on blank, loading and failed tabs, including tabs in No Container. Omit No Container and missing containers from the rows. If no containers exist, retain the prompt to create one in Settings. Keep private windows excluded and leave link and tab menu previews unchanged.
- Recheck the container identity, settings revision and write access before saving. Prevent duplicate submissions. If the save fails or the row is stale, show the current saved state and an explanation. Disable only the limit controls when settings are read-only.
- After a save, refresh **Reopen once** eligibility and any assignment preview. Apply existing rules for invalidating stale **Retry** and **Undo assignment** actions.
- Keep Settings, backups and opt-in Firefox Sync consistent through the existing per-container setting. Preserve current values and defaults. No migration or additional permissions are needed.

## Acceptance examples

| Given | When | Expected result |
| --- | --- | --- |
| Only a No Container tab is open | Check Work | Work is limited immediately. The popup stays open and no tab opens. |
| Work is limited | Click ＋ beside Work | One Work tab opens. Work stays limited and the popup closes. |
| Work and Personal are both limited | Uncheck Work | The next unmatched link in Work stays there. Personal remains limited. |
| A container is deleted or Sync changes its settings while the popup is open | Use the stale checkbox | Refresh the list and explain the conflict. No other container changes. |
| Settings are read-only | Open the popup | Checkboxes are disabled. New tabs remain available for valid containers. |

## Plan and verification

- [x] Confirm the combined layout and baseline. All 300 Node, 48 browser harness and six release tool tests passed before the change.
- [x] Reproduce the missing row controls in Firefox and test independent actions, stale state, failed saves, backup, Sync and read-only access through the background.
- [x] Apply one explicit boolean to one live identity through the existing verified save path. Reuse the current tab creation command.
- [x] Render the list, show Firefox colours and icons, retain scroll and keyboard focus, and revalidate the destination and preview. Retain the Settings editor.
- [x] Update the current requirements, user guide and release notes.
- [x] Verify on Linux and Windows with the [toolbar trial](../../tests/browser/popup_loading.py) and [paired Sync trial](../../tests/browser/sync_pair.py). Check saved values after reopening, the actual new tab’s container, routing, backup round trips and opt-in Sync.

## Results

Before implementation, eight new Node cases failed and the real Linux toolbar trial reported missing rows on loading and blank tabs. The completed regression suite adds ten Node cases, including Retry and Undo invalidation. All 310 Node, 48 browser harness and six release tool tests passed locally.

In Firefox 162.0.2 on Linux the toolbar trial verified row order, names, icons, new tabs, limits, scroll retention, a simulated write refusal and a recalculated open assignment preview. Two disposable profiles with different local IDs transferred the edited limit to the paired identity and preserved the local proxy. The Sync trials use synthetic delivery through real Firefox storage. An unsupported WebDriver activation in a new check was replaced with Firefox’s own tab activation API. Existing page-failure, Settings and Sync trials passed.

## Verification

The [candidate](https://github.com/GoldRobot/usable_multi_account_containers/commit/1cc37a90491648227778b3716ecb3239907787d4) retained all 354 prior tests by name. Both [unit jobs](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51848831527) passed `npm test`, `python3 -m unittest discover -s tests/browser` and `python3 -m unittest discover -s tests/release` with 310, 48 and six tests respectively.

| Firefox 162.0.2 | Release scenarios | Popup and paired Sync | Fresh sessions | Relaunches |
| --- | ---: | --- | ---: | ---: |
| [Ubuntu 24.04](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51848831520/job/160296625338) | 17 | Passed | 46 | 0 |
| [Windows Server 2025](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51848831520/job/160296625058) | 15 | Passed | 44 | 0 |

Both runners and the clean local build produced the same file fingerprint with `python3 tools/release.py build v0.2.9`. The locked web-ext linter reported zero warnings or errors for both source and staged builds.

Additional disposable Linux checks covered an empty list, duplicate long names, focus restoration and an edit held until Firefox removed the selected container. The stale edit was rejected and the remaining container was unchanged. In a separate local copy of the address-bar trial, six changes made through the real popup produced the expected containers and endpoints for all 24 requests.

The merge adds only this record to the tested tree. Signing, publication and live update results are tracked independently in the [release workflow](https://github.com/GoldRobot/usable_multi_account_containers/actions/workflows/firefox-release.yml).

If a change fails, reopen the popup and check the stored value in Settings → Containers → Routing. The same control there can restore the prior value.
