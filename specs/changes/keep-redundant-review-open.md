# Keep Review redundant rules open

**Status** · Approved on 2026-12-25. Implemented for 0.2.7.

**Owner decision** · Keep the review open for both sources, including when the last match is removed. Keep Firefox confirmation individual.

**Requirements** · [SET-007](../settings.md#set-007-reviewed-removal-of-redundant-assignments) and [IMPORT-008](../firefox-import.md#import-008-review-firefox-coverage). Preserve [IMPORT-003](../firefox-import.md#import-003-local-removal) and [Sync](../sync.md).

## Problem and scope

Reviewing several Firefox rules takes a series of trips back to the assignments table. Opening a Firefox confirmation closes the review, so even cancelling loses your place. Removing selected UMAC rules also closes the review.

Keep **Review redundant rules** open until the user chooses **Close** or presses Escape in the list. Keep the current source, search and filters. Preserve the position in the list when rows disappear. Do not change **Clean up www.**, the ordinary assignments table actions or the eligibility rules.

## Agreed interaction

- **Firefox** · **Review removal…** shows the existing one-site confirmation inside the same window, including the route previews and local removal warning. **Cancel** or Escape returns to that row. **Remove rule** removes only that site after the existing live checks. Never offer bulk removal of Firefox originals.
- **UMAC** · **Remove selected** applies only the checked rules in one verified save. Keep Firefox actions unavailable while a UMAC selection is pending. Clear the selection after success. No other rule becomes selected automatically.
- **Continue reviewing** · After a verified change, refresh the underlying table and recompute both groups against current data, including hidden parents and exceptions. Announce what changed. Keep the next surviving row near the same position and focus its checkbox or **Review removal…** button. If there is no next row, use the previous one. Never focus a destructive confirmation automatically.
- **Finish** · When the last match disappears, show **No more rules to review in this view** and focus **Close**. Closing discards only unconfirmed choices. Confirmed changes stay saved.
- **Recovery** · Block repeated submissions while a request is pending. If data changed, Sync became read-only or Firefox could not verify a removal, show the problem in the window. Discard stale choices and offer **Refresh**. Never repeat a removal automatically. If a save succeeded but the list failed to refresh, explain that the change was saved and retry only the refresh.

## Acceptance examples

| Given | When | Then |
| --- | --- | --- |
| Three Firefox matches in a filtered list | Confirm the middle removal, then cancel the next one | The same window stays open. The next match remains in view. Only the middle original was removed. |
| A UMAC parent, child and grandchild for Work | Remove just the child | The grandchild stays unchecked and now shows the surviving parent. It can be reviewed immediately. |
| A Firefox entry shown only because of a matching UMAC destination | The supporting coverage changes during review | Refresh the comparison before offering another removal. A stale confirmation cannot delete a different entry. |
| One remaining match | Remove it, then close | The empty message appears first. The filtered assignments table reflects the confirmed change. |
| A pending confirmation | Press Escape twice | The first press returns to the list. The second closes the review. No write occurs. |

## Plan and verification

1. Reproduce the closure in the [domain trial](../../tests/browser/domain_rules.py) and [Firefox review trial](../../tests/browser/firefox_import.py). Exercise two consecutive removals without reopening, mixed sources, scrolling, keyboard focus, cancellation, stale data and the final empty state.
2. Keep the review and confirmation inside the existing Settings dialog. Refresh from the verified state and request a fresh preview for each new action. Retain the single-use checks and existing failure handling. Leave unrelated editors unchanged.
3. Update the current requirements and user guide. Run the unit suites and disposable Firefox trials on Linux and Windows, including native parent coverage on Nightly.
4. Recheck the merged commit. Follow [REL-001 through REL-003](../releases.md) for signing, installation, file upgrade and automatic updates from 0.2.6. Verify both rule states on both systems after restart.

No new permissions, saved preferences, migration or backup changes. UMAC removals follow existing Sync settings. Firefox originals stay local and cannot be restored from a UMAC backup.

## Verification

The original 289 Node tests passed. New [UMAC](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51656667116) and [Firefox](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51656667162) trials reproduced the loss of the review on signed 0.2.6 on both systems. The UMAC trial removed a parent. The Firefox trial cancelled a single-site confirmation.

The [keyboard trial](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51657437496) showed that Escape could trigger a dialog cancellation that Firefox would not allow the handler to prevent. Handling the key inside the open review first fixed this. On [Linux and Windows](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51657651916), stable and Nightly passed two consecutive removals in a long filtered list, stale-target protection, refresh, focus and both levels of Escape.

Run `npm test` for the mixed-source checks, including invalidation of earlier selections. The [domain trial](../../tests/browser/domain_rules.py) also checks a failed refresh after a verified save, the final empty state, a separate multi-rule batch, backup and simulated Sync. The [release workflow](../../.github/workflows/firefox-release.yml) repeats the interactions with signed packages and checks both live upgrade cases on each OS.
