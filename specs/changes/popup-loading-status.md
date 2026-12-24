# Show what Firefox has confirmed in the toolbar popup

**Status** · Verified on a branch based on [0.2.2](https://github.com/GoldRobot/usable_multi_account_containers/releases/tag/v0.2.2)

**Owner decision** · Keep the usual Firefox toolbar popup and improve the information it shows during loading. Firefox controls dismissal when focus changes. No floating window, automatic reopening, extra timer, permissions or stored preference.

## Problem and scope

[ROUTE-005](../routing.md#route-005-explicit-commands) requires a current request before offering a replay. The tab's container can be known while the address bar contains text and no request has reached UMAC. The old message is the same on an empty tab and while Firefox is loading without a recorded request. Finishing an observed request rebuilds the form and can discard work.

**Given** a named new tab with an address typed but no request yet, **when** Firefox starts a permitted GET and later completes it, **then** the popup goes from an explanation to the connecting hostname and finally the hostname. Keep selections and previews for that same request. Never treat address bar text as authority for a command.

## Plan and checks

1. Reproduce the difference between a named empty tab, a loading tab without a request record, a confirmed GET and a canceled request with the [background tests](../../tests/background.test.js).
2. In [disposable Firefox profiles](../../tests/browser/popup_loading.py), start a request before the extension is installed. Type a synthetic URL in a named tab and hold the next response. Check the actual popup, the displayed hostname, the available controls and the state of the form when the same GET completes.
3. Return only a display hint when the destination is missing. Update the connection label in place. Keep stale command checks, private window exclusions, routing and context menus intact.
4. Update the current spec and guide. Verify the [popup trial](../../.github/workflows/firefox-popup.yml) and unit suites on Ubuntu and Windows. No migration or release is needed for review.

## Results

[Unit baseline](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51608872383) reproduced the missing state indicator. In the [signed 0.2.2 baseline](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51608872433), Firefox 162.0.2 on Ubuntu and Windows showed the old message in both cases. When the held GET finished, both lost the draft and showed a change warning. The popup test uses the real browser action. It does not invoke an operating system screenshot overlay.

[Candidate browser checks](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51609100958) passed on Ubuntu 24.04 and Windows Server 2025 with Firefox 162.0.2. The browser displayed the new explanations, preserved the preview when the same request finished, and discarded stale controls on a different destination. Windows needed a second Firefox launch before the test began. The [unit suites](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51609100940) passed on both platforms. Local checks passed with `npm test` (236 tests), both Python unit suites, `npm run lint` and `python3 tools/build.py`. The candidate used a temporary installation. The public release remains unchanged.
