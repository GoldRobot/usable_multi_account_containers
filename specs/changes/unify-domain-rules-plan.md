# Domain assignment implementation and verification

[Approved scope](unify-domain-rules.md) · SET-006 and SET-007 · Baseline [0.2.3](https://github.com/GoldRobot/usable_multi_account_containers/releases/tag/v0.2.3)

## Order of work

1. Run [assignment regressions](../../tests/domain-rules.test.js) against the unchanged source. Run the [Firefox trial](../../tests/browser/domain_rules.py) on Linux and Windows independently of the unit tests. Verify the signed baseline by SHA-256. Require separate failures for the absent preview and the absent review tool.
2. SET-006 uses one pure function on the original draft at each preview and save. Use an offline snapshot of the [Public Suffix List](https://publicsuffix.org/list/), including private rules, wildcards and exceptions. Reject unknown suffixes when stripping. Share the display between Settings and the toolbar. Preserve the address, explicit exact mode, existing rows and imports. Check conflicts on the background queue.
3. SET-007 indexes enabled domains on demand. Only visible rows may be selected. Compare strict parent labels across the full list and recompute the surviving parents for the whole selection. Preview effective routes using the offline tester. Bind the reviewed selection to a one-use token and current revision before one verified save. No new permissions, persistent fields or request listeners.
4. Verify stale reviews, cancellation, exceptions, mixed sources, backup round trips and sync. In disposable Firefox, check the text, saved rules, container IDs and requests at a loopback proxy. Test the unsigned candidate and repeat with the signed extension. Run all master checks before tagging 0.2.4. Verify both automatic upgrade cases from 0.2.3 after publication.

## Reproduce

Run `npm test`, both Python unit suites and `npm run lint` as in the [verification guide](../README.md#verification). Run `python3 tests/browser/domain_rules.py --firefox /path/to/firefox --addon src` or pass a signed XPI. Never use a personal profile. Startup, existing connections and live Mozilla Sync delivery remain outside these trials.

Recovery uses the existing backup and sync procedures. A cleanup edits assignments only. A changed review or failed write must never claim success. After publishing, correct release defects in a newer version without replacing the signed assets.
