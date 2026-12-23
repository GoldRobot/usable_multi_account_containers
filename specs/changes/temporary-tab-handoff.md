# Close temporary tabs promptly when switching containers

**Status** · Proposed for review · 24 December 2026 · Baseline [0.1.8](https://github.com/GoldRobot/usable_multi_account_containers/releases/tag/v0.1.8).

**Requirements** · Proposed TAB-004 extends [TAB-001](../tabs.md#tab-001-safe-transfer) and [TAB-002](../tabs.md#tab-002-original-page-and-focus). [TAB-003](../tabs.md#tab-003-empty-destination) governs the final empty tab. [SET-002](../settings.md#set-002-preferences-and-upgrades) keeps both preferences independent.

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

- [x] Resolve which tab the preference controls and how to handle an active blank destination.
- [ ] First write a failing [transfer test](../../tests/transfers.test.js) that withholds the response and display events. Assert B is gone while A and C remain. Cover background focus, stale events and failure paths.
- [ ] Add a Firefox toolbar trial on Linux and Windows. Record tab IDs, containers, focus, event order and server cookies. Hold the response until the tab assertions finish. Use a timeout only to detect failure.
- [ ] Implement the smallest change in [event handling](../../src/events.js), [tab creation](../../src/background.js) and [transfer cleanup](../../src/transfers.js). Bound temporary state to the pending operation and discard it on completion, cancellation or expiry.
- [ ] Update the current tab spec and user guide together with the fix. Run the [verification checks](../README.md#verification) and the affected Firefox trials, including real download bytes and redirect routes.

## Results and recovery

**Baseline only** · Firefox 162.0.2 on Linux created B with each signed add-on. In two trials per add-on with a 550 ms server delay, B remained selected for 686–847 ms with UMAC 0.1.8 and 62–72 ms with Mozilla Multi-Account Containers 8.4.1. Judge success by event order, since timing varies.

Implementation and browser verification are pending. If early closure loses tabs or changes focus unexpectedly, restore the previous transfer behavior. No settings rollback is required.
