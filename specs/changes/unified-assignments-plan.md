# Unified assignment list · implementation and verification

[Approved behavior](unified-assignments.md) · Baseline [0.2.1](https://github.com/GoldRobot/usable_multi_account_containers/releases/tag/v0.2.1)

## Implementation order

1. **SET-005** · Project saved UMAC assignments and stored Firefox sites into one sorted list. Keep the two sources and the inheritance tab distinct. Apply filters to each row. Remember the view in local storage outside backups and sync. Rebuild selections on every filter or snapshot change.
2. **IMPORT-007** · Reuse the Settings-only import preview and apply commands. Capture a list of stored Firefox sites and one scope at a single revision. Classify each entry using the existing host and target checks. Retain the single confirmed removal path. A list can never request removal.
3. **IMPORT-002 and IMPORT-004** · Use one short-lived review token. Auto-apply free copies and show one conflict dialog only when required. Revalidate the snapshot before writing. Accept only individually named replacements. Save and read back once through the settings queue. Report local outcomes separately from sync issues. Share only normal assignments.
4. **IMPORT-001 and IMPORT-006** · Use the existing offline tester for visible Firefox rows against the entire configuration. Keep color independent from duplicate detection. State the broader scope, proxy and sync effects inline. Reuse stale-response, error and retry checks.
5. Update [Settings](../settings.md), [import requirements](../firefox-import.md) and the [guide](../../README.md). Preserve permissions, Firefox priority, inheritance and storage formats. Verify both operating systems before publishing and check actual Firefox updates afterward.

## Regression map

| Area | Evidence to collect |
| --- | --- |
| [UI model](../../tests/ui.test.js) | Normalized order, two sources with one host, both scopes, filters and state |
| [Background](../../tests/firefox-import.test.js) | A single write, exact and domain batches, duplicate and unsupported rows, conflicts, cancel, replay, stale identities, storage failure, quota and read-only state |
| [Real Firefox](../../tests/browser/firefox_import.py) | One table, mixed selection, visibility, inline notices, no routine dialog, individual conflict decisions, colors, restart, native removal and proxy routes |
| [Two profiles](../../tests/browser/firefox_import.py) | Local source choice, peer copy and priority with simulated sync delivery |
| [Release](../releases.md) | Mozilla signature, signed install, published bytes, update from 0.2.1 with enabled and inactive rules |

Run `npm test`, both Python unit suites, `npm run lint` and `python3 tools/build.py`. The [import workflow](../../.github/workflows/firefox-import.yml) runs the native and pair trials independently of Node. It uses the digest-checked signed baseline when the extension source matches 0.2.1, then tests the candidate. Only disposable profiles and synthetic assignments are used.

## Results

- **Before implementation** · The [baseline unit run](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51601587707) passed all 223 pre-existing Node tests and failed the 11 new tests on both operating systems. With the verified signed 0.2.1 XPI, the [Firefox run](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51601587852) reproduced the missing source filter and the unwanted import dialog on Ubuntu and Windows.
- **Candidate** · [All 234 Node tests and both Python suites](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51602683333) passed. [Firefox 162.0.2 trials](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51602683391) passed both cases on Ubuntu 24.04 and Windows Server 2025. The first Windows native run timed out waiting for a WebDriver context after restart. Rerunning the same job passed the full sequence without an assertion change. It checked the source preference, scope, mixed selection, cancellation, stale removal, restart, assignment priority, actual proxy routes and downloaded bytes. Two real profiles exchanged storage records with simulated delivery. No personal Firefox account was used.
- **Local checks** · `npm test`, both Python unit suites, `npm run lint`, `python3 tools/build.py` and `python3 tools/release.py build v0.2.2` passed. Packaging retains the development manifest in source.
- **Distribution** · The [release workflow](../../.github/workflows/firefox-release.yml) repeats the native and two-profile cases with the signed extension. The [signed installation check](../../tests/browser/signed_install.py) requires Both and the seeded assignment after restart and after upgrading from 0.2.1. Check the [release runs](https://github.com/GoldRobot/usable_multi_account_containers/actions/workflows/firefox-release.yml) for public feed results.

No migration is required. Review rejected changes again against fresh settings. If sync fails after a local save, repair sync without duplicating the import.
