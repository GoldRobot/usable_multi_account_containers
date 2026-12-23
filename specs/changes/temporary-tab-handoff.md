# Close temporary tabs promptly when switching containers

**Status** · Approved on 24 December 2026 · Regression reproduced on [0.1.8](https://github.com/GoldRobot/usable_multi_account_containers/releases/tag/v0.1.8) · Implemented and verified on Ubuntu and Windows for 0.1.9.

**Requirements** · TAB-004 extends [TAB-001](../tabs.md#tab-001-safe-transfer) and [TAB-002](../tabs.md#tab-002-original-page-and-focus). [TAB-003](../tabs.md#tab-003-empty-destination) governs the final empty tab. [SET-002](../settings.md#set-002-preferences-and-upgrades) keeps both preferences independent.

## Problem and scope

After a middle-click on a toolbar bookmark, Firefox may briefly show a No Container tab. Its lifetime should be independent of the site's response time.

**Owner decision** · The empty-destination checkbox only controls cleanup of C. Ordinary pages and removal of B behave the same in both modes.

| Tab | Example | Rule |
| --- | --- | --- |
| A · Original | The named tab selected before the click | Preserve it when Firefox opens a separate tab. |
| B · Temporary | A new blank tab opened by Firefox for this navigation | Close as soon as C takes over safely. |
| C · Destination | The tab UMAC opens in the assigned container | Keep a displayed page. If blank, see below. |

## TAB-004 Early replacement

**Given** an empty Work tab, a Firefox assignment to Personal and no local rules, **when** a toolbar middle-click creates B and the server withholds its response, **then** A stays open, C starts loading in Personal and B closes before the response is released.

1. Limit early closure to a newly observed, unused blank tab on its first automatic cross-container GET. A blank URL, a short lifetime or the most recent tab ID alone is insufficient. Support toolbar bookmarks even when Firefox supplies no opener ID.
2. Cancel the request in the wrong container. Verify that C exists in the correct window and container and Firefox has accepted the navigation. If B still has focus, transfer focus to C before closing B. A background click must stay in the background. Do not wait for a response or a displayed document.
3. Recheck ownership before acting. If B was reused, moved, pinned or selected again, leave it alone. Respect later focus changes. If creation, navigation setup or required activation fails, preserve B. If eligibility is uncertain, use the existing safe transfer rules. Never retry a canceled request in the wrong container.
4. Existing tabs, including an empty tab used for address entry, retain TAB-002 behavior. A left-click that reuses A creates no B. Continue to require a matching response and displayed document before retiring a populated source. Re-evaluate [every redirect](../routing.md#route-004-sources-and-redirects) and keep [network isolation](../network.md#net-001-route-and-isolation) intact.

## If C finishes empty

**Owner decision** · An active destination stays open and focused even with **Keep empty destination tabs open** off. Never switch back to A just to close C.

| State at the delayed cleanup check | Option on | Option off |
| --- | --- | --- |
| Active blank C | Keep focus on C | Keep focus on C |
| Completed, untouched blank C in the background | Keep C | Close C after the existing safety checks |
| Loading, reused, moved or user-selected C | Leave alone | Leave alone |

A blank result may follow a download, blocked XPI or failed navigation. It cannot establish download success. Keep [download detection](../../docs/NiceToHave.md) deferred. No new settings, permissions, persistent tab history, backup fields or migrations.

## Acceptance examples

| Requirement | Given | When | Then | Planned check |
| --- | --- | --- | --- | --- |
| TAB-004 | A in Work or Personal, Firefox assigns Personal, local lists empty | Middle-click opens B in front | Select C and close B before the server replies. Only Personal's cookie reaches the server. | Firefox toolbar trial |
| TAB-004 | Firefox opens B in the background | C starts loading | Close B without changing the selected tab. | Firefox toolbar trial |
| TAB-001, TAB-004 | C fails to open, or B changes during setup | Transfer resumes | No premature removal, duplicate request or focus theft. | [Background tests](../../tests/background.test.js) |
| TAB-002 | Existing empty or populated tab | Left-click or type an address | No early closure. Same-container navigation stays in place. Preserve populated sources according to the original-tab setting. | [Address trials](../../tests/browser/address.py) |
| TAB-003, TAB-004 | Both checkboxes in all four combinations | A switch ends in an attachment or rejected XPI | Preserve A and its history. Remove eligible B regardless of preferences. Apply the empty-tab rule only to C. | [Downloads](../../tests/browser/downloads.py) and [XPI clicks](../../tests/browser/release_clicks.py) |
| TAB-003, TAB-004 | C took focus automatically and the checkbox is off | C completes blank | C remains open and selected. An untouched background C closes under the same setting. | [Transfer tests](../../tests/transfers.test.js) and Firefox toolbar trial |
| TAB-003 | The user reuses, moves or reselects C | Delayed cleanup runs | Leave C and the user's focus alone. | [Transfer tests](../../tests/transfers.test.js) |

## Plan and tasks

### Regression tests

- [x] Resolve which tab the preference controls and how to handle an active blank destination.
- [x] Exercise TAB-004 through the [background event harness](../../tests/background.test.js). Create B without an opener, cancel its first GET and start C. Withhold response and display events. Check tab ownership and focus before either event. Cover setup failures and changes to B during the transfer.
- [x] Exercise TAB-003 separately with [controlled cleanup timers](../../tests/transfers.test.js). Keep an active blank C even with cleanup enabled. Check the background case and protect reused tabs.
- [x] Run the [Firefox toolbar trial](../../tests/browser/bookmark_handoff.py) on Linux and Windows. Hold the server response, verify the assigned cookie and record which tabs exist and which has focus. Release the response even on failure. Confirm whether B disappears only after release. A timeout alone cannot establish the regression.

### Reproduction

Run `npm test` and the separate [Firefox workflow](../../.github/workflows/firefox-handoff.yml). The workflow uses the signed, checksum-verified 0.1.8 XPI for the original source tree and tests unpacked extension code once that tree changes. Both platforms run even if a different check fails.

To run the same browser cases locally with the [lab prerequisites](../README.md#verification), use `python3 tests/browser/bookmark_handoff.py --firefox /path/to/firefox --addon /path/to/umac-0.1.8.xpi`. Use `--addon src` for the current source. Compare the HELD and RELEASED events. Four page cases cover same and different starting containers. Eight attachment cases check the saved bytes, tab IDs and focus with all four preference combinations.

### Implementation after reproducing the failure

1. In [transfer tracking](../../src/transfers.js), associate a newly observed blank tab with its first navigation. Treat ambiguous cases conservatively. Expire this short-lived state on use, cancellation, reuse, closure or timeout.
2. In [tab creation](../../src/background.js), validate the navigation token, container, window and current focus after Firefox accepts C. Transfer foreground focus before removing B. Preserve B on failure and respect later user actions.
3. In [transfer cleanup](../../src/transfers.js), separate B's lifetime from C's final state. Make late callbacks harmless after B closes. Keep the existing response and display checks for populated sources and protect active destinations.
4. Re-run the same tests unchanged against the candidate. Verify [redirected downloads](../../tests/browser/downloads.py), [XPI clicks](../../tests/browser/release_clicks.py), ordinary navigation and both preferences on both operating systems. Update the [tab spec](../tabs.md) and [user guide](../../README.md) with the fix.

## Results and recovery

**Baseline only** · Firefox 162.0.2 on Linux created B with each signed add-on. In two trials per add-on with a 550 ms server delay, B remained selected for 686–847 ms with UMAC 0.1.8 and 62–72 ms with Mozilla Multi-Account Containers 8.4.1. Judge success by event order, since timing varies.

### Regression evidence · 24 December 2026

The [test commit](https://github.com/GoldRobot/usable_multi_account_containers/commit/56bd016551cfb3a505ae6c96d92d35a3dd705ea5) preserves the 0.1.8 extension source. Each Firefox job verified the XPI checksum and installed the signed release in a disposable profile. Both ran Firefox 162.0.2.

| Suite | Ubuntu 24.04 | Windows 2025 | Observed on each platform |
| --- | --- | --- | --- |
| Node | [Log](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51435660978/job/158939654977) | [Log](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51435660978/job/158939655247) | 141 passed, 7 failed. Four early closure failures and three simulated late responses after the user pinned, moved or reselected B. |
| Signed Firefox | [Log](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51435661096/job/158939655115) | [Log](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51435661096/job/158939655672) | B was still open in all 12 held responses. In all six foreground cases B retained focus. |

For the four pages, B closed only after the server replied. For the eight attachments, B remained open after the download. With empty retention off, C closed instead. With it on, both B and C remained. The server observed one GET with Personal's cookie per case and all eight files matched the expected bytes.

### Implementation

The extension observes new blank tabs for up to 1.5 seconds. Only the first automatic cross-container GET can qualify. This limit expires the observation and never triggers tab closure. Once Firefox accepts the destination URL, UMAC checks both tabs and transfers focus if necessary. Later response and cleanup callbacks cannot close the old placeholder. Existing tabs still use guarded transfer. No settings migration is required.

### Verification of the fix · 24 December 2026

The [implementation](https://github.com/GoldRobot/usable_multi_account_containers/commit/8fef415e5adfe369ea5ccc2ed48aec2c86739684) passed the same regression cases with unpacked extension code in Firefox 162.0.2.

| Suite | Ubuntu 24.04 | Windows 2025 | Observed on each platform |
| --- | --- | --- | --- |
| Unit tests | [Log](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51437957074/job/158947571616) | [Log](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51437957074/job/158947571049) | All 150 Node and 10 Python tests passed, including the seven previously failing cases. |
| Toolbar bookmarks | [Log](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51437957175/job/158947571154) | [Log](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51437957175/job/158947571441) | B closed before the response in all 12 cases. Six foreground clicks selected C before closing B. Six background clicks left A selected. |

Each case sent one GET with Personal's cookie. All four pages displayed and all eight downloads matched the expected bytes. Foreground destinations stayed selected even with empty retention off. Unused background destinations followed the preference. Firefox may still briefly show B before the switch.

**Recovery** · Revert the early transfer if it loses tabs or changes focus unexpectedly. No settings rollback is required.
