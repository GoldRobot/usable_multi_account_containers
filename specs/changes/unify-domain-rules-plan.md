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

## Results before signing

- [Baseline Node checks](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51632975302) reproduced the missing behavior on both operating systems. [Firefox on signed 0.2.3](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51632975738) verified the installed version and found neither control.
- The [new Node and Python checks](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51633832272) and [browser trials](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51633832375) passed on Ubuntu 24.04 and Windows Server 2025 with Firefox 162.0.2. The real toolbar saved the shortened rule and reopened the original URL through proxy A. The filtered review preserved hidden exceptions. The server saw one GET through A before and one after removal. Restoring a backup preserved legacy names. Two disposable profiles with different container IDs exchanged the saved parent and the removal using simulated Sync delivery.
- Local runs passed 263 JavaScript tests, ten Python tests, web-ext lint and packaging. Two clean 0.2.4 builds had the same unsigned SHA-256. A separate local comparison exercised all 1,024 combinations of absent, disabled and two active destinations across five related hostnames. All 29,070 comparisons of the winning destination before and after eligible selections agreed.
- The [release workflow](../../.github/workflows/firefox-release.yml) repeats the domain trial on the staged build and the signed package before publishing. See [the release guide](../../docs/github-releases.md) for automatic update checks and recovery.
