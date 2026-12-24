# Firefox assignment import · implementation plan and regression tests

**Stage** · Implemented on the feature branch. See the [approved change](import-firefox-assignments.md) and [current requirements](../firefox-import.md). The optional switch, IMPORT-005, stays in [NiceToHave](../../docs/NiceToHave.md). Firefox retains priority.

## Implementation order

1. **Rule Tester first (IMPORT-006).** Share hostname normalization and the exact/domain predicate with [routing](../../src/routing.js). Collect every saved match in the existing offline [test engine](../../src/events.js), including disabled entries, independently of the active route. Return Firefox, UMAC assignments and UMAC inheritance separately. Keep the existing winner, proxy checks and explicit actions. Do no extra work on normal network requests.
2. **Read-only comparison (IMPORT-001).** Show each stored Firefox assignment once in [Site rules](../../src/ui/options.js). Use one tester batch per visible snapshot. Check revision and request generation before rendering. If either UMAC list has a match, show green and **In UMAC**. Otherwise show yellow and **No UMAC match**. No inference from the Firefox winner or rendered text. Give failures a separate error and Retry. Show scopes, targets and enabled states. Both exact and domain buttons use the native host unchanged. Disable domain mode for IPs and single labels.
3. **Copy (IMPORT-002).** Preview one assignment on the [background queue](../../src/background.js). Use the chosen scope, exact stored Firefox entry and live local cookie store ID. Compare normalized host and mode within Assignments. A parent or inheritance match can turn the row green without creating a duplicate key. Preserve IDs on replacement. Reject stale, ambiguous or invalid inputs before writing. Use the existing settings save and verify the persisted copy. A skipped, failed or repeated import must leave the Firefox entry untouched.
4. **Separate local removal (IMPORT-003).** Preview the effective route without the selected native entry, including covering parents and inheritance. Warn about a missing copy. Require explicit confirmation. Re-query the stored entry and check its ID and scope immediately before removing that one hostname. Firefox can change between the read and removal. Verify afterwards and report any uncertainty. Never retry automatically, remove containers or close tabs. Cancellation and copy have no native writes. A UMAC backup cannot restore a removed Firefox entry.
5. **Sync and recovery (IMPORT-004).** Use the existing portable rule format and container UUID mapping. Disclose sync and a new container link before saving. Keep local IDs, proxy details, native records and removal instructions local. Distinguish a failed local commit from a pending sync upload. Enforce the format pause for both actions. Preserve normal proxy blocks and named-store downloads. No new permissions, format changes, automatic migration or extra service.
6. **Verification and documentation.** Update the current topic specs, routing examples and user guide with implementation. Rerun these same tests, all existing tests, lint, packaging and the full Linux and Windows Firefox trials. Record evidence before proposing a merge. Publication requires a separate request.

## Test boundaries

| Boundary | Expected behavior |
| --- | --- |
| Existing `test` message | A single `input` returns the existing decision plus `matches.firefox` (effective association or null), `matches.assignments` and `matches.inheritance` (all matching saved rules). A batch of `inputs` and `revision` returns that revision and ordered `results` identical to individual tests. Reject stale batches. |
| `nativePreview` | Accept `site`, `revision` and `mode` (exact, domain or remove). Return a single-use token bound to the reviewed entry and local state. Describe action (add, same, replace, enable or remove), target, mode, willSync and willLink. For removal include hasCopy and the tester decision after removal. |
| `nativeApply` | Accept token and explicit choice. Use confirm for add or identical, replace for a conflicting or disabled rule, skip for cancel, remove only for deletion. Never silently replace. Use the error channel on validation, write or verification failure. |
| Firefox UI | Identify visible rows by `data-firefox-site` containing the stored site. Use the three approved button labels. Review in a dialog naming the host. Actions include Import, Replace, Skip, Cancel and Remove rule. The interactive tester names Firefox, UMAC assignment and UMAC inheritance. |
| UI ordering | The Firefox trial intercepts only the disposable Settings page's tester responses to exercise a synthetic failure, retry and an older reply arriving last. The real tester calculates the results. The trial checks visible labels and computed colors. |

## Regression map

| ID | [Node background tests](../../tests/firefox-import.test.js) | [Firefox trials](../../tests/browser/firefox_import.py) |
| --- | --- | --- |
| IMPORT-001 | Parent, deep subdomain, similar suffix, IDN, IP, single label, both scopes, duplicate names and missing targets | Per-site buttons and colors. Toggle domain to exact and back. A deep child switches color while a lookalike stays yellow. |
| IMPORT-002 | Add, duplicate, skip, replace, re-enable, stable IDs, stale target, scope, settings, missing identity and disk failure | Per-row conflict handling, both import modes, unchanged inheritance |
| IMPORT-003 | Native write log, parent takeover, no-copy warning, cancellation, refusal, silent failure, restart and later Firefox edits | Mozilla extension disabled, original preserved after restart, separate removal, actual tab identity, endpoint and downloaded file |
| IMPORT-004 | UUID mapping, native winner on peer, unlinked store warning, quota, incompatible format, missing proxy and local-only deletion | Two Firefox profiles, opposing native assignments, a copied rule and remote row refresh. The harness relays real sync keys without a Mozilla account. |
| IMPORT-006 | Old priority control, separate sources, disabled matches and batch parity | Interactive result, list batch observation, failure, retry and stale responses |

## Reproduce

Run `npm test` with Node 24, or isolate the new tests with `node --test tests/firefox-import.test.js`. For browser trials install `websockets==16.0` in a Python 3.12 environment. The [browser workflow](../../.github/workflows/firefox-import.yml) runs independently of [Spec checks](../../.github/workflows/specs.yml). It checks the SHA-256 of the public signed 0.2.0 XPI when the extension source tree matches that release. A changed source tree uses the unpacked candidate instead.

```sh
python3 tests/browser/firefox_import.py --case native --firefox /path/to/firefox --addon src --mac /path/to/mac-8.4.1.xpi
python3 tests/browser/firefox_import.py --case pair --firefox /path/to/firefox --addon src
```

To reproduce the baseline failures, replace `src` with the signed 0.2.0 XPI path. All actions use fresh disposable profiles, synthetic data and controlled lab endpoints. The native trial explicitly disables browser-driven switching and uses Mozilla's actual extension to create an assignment, then disables it. The two trials run independently, so a failed assertion in one cannot suppress the other.

## Baseline evidence

[Test commit 5da454e](https://github.com/GoldRobot/usable_multi_account_containers/commit/5da454e7343d80be4f5569cdedbb26a9eaf5c345) uses the unchanged 0.2.0 extension source. Each Firefox job verified the signed XPI digest. The following failures are expected before implementation.

| Platform | Node 24 | Firefox 162.0.2 with Multi-Account Containers 8.4.1 disabled | Two Firefox profiles |
| --- | --- | --- | --- |
| Ubuntu 24.04 | [196 passed, 24 failed](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51571964311/job/159392591871) | [Missing tester results and row controls](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51571964280/job/159392591073) | [No exact import action](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51571964280/job/159392591631) |
| Windows Server 2025 | [196 passed, 24 failed](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51571964311/job/159392592437) | [Missing tester results and row controls](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51571964280/job/159392591683) | [No exact import action](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51571964280/job/159392591465) |

All 195 existing Node tests and the new Firefox priority control passed on each platform. Three new cases failed on missing structured or batch results. The other 21 stopped at the missing `nativePreview` command. No Node tests were skipped. The native jobs ran all ten Python unit tests successfully.

The browser controls verified the actual proxy and tab, default and named downloads, and preservation of the original assignments after restart. With four stored hosts, the tester lacked separate sources and the list lacked the shared batch, buttons and colors. The paired profiles kept different Firefox targets for the same site. Delivery used a simulated relay of real sync keys. An earlier setup timeout was excluded. The harness now opens a fresh Settings document after creating the native entries.

**Baseline limit** · The missing commands prevented tests of successful copies, conflict handling, later color changes, removal and sync of a copied rule from reaching those steps on 0.2.0.

## Implementation evidence

The [candidate source](https://github.com/GoldRobot/usable_multi_account_containers/commit/9f5b59f67f5c79f862ddaacf15b900e6f9cd7e96) and [expanded browser tests](https://github.com/GoldRobot/usable_multi_account_containers/commit/b5ba486ca79462e36a0ed51dd9bcd7faa8433bbf) use the same extension tree, `f3d73672f2ef22ec3d4f2e58bd8e6288aa83772e`. All 24 original failures now pass. Additional checks cover failed save verification, parent assignments, restricting removal to Settings and displaying inactive matches.

| Platform | Node 24 and Python 3.12 | Firefox 162.0.2 with Mozilla's extension disabled | Two Firefox profiles |
| --- | --- | --- | --- |
| Ubuntu 24.04 | [223 + 10 passed](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51574101659/job/159399715922) | [Passed](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51574101617/job/159399715953) | [Passed](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51574101617/job/159399715384) |
| Windows Server 2025 | [223 + 10 passed](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51574101659/job/159399716350) | [Passed](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51574101617/job/159399715657) | [Passed](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51574101617/job/159399715980) |

Both native trials observed a single tester batch for four entries, separate source labels, real row colors, retry after a failed check and rejection of an older response. They exercised both scopes, a deep child and lookalike, Skip and Replace, cancellation, and refusal after Firefox changed the target during confirmation. Original assignments survived copying and restart. After confirmed removal the actual tab, lab endpoint and downloaded bytes verified the expected routes. The receiving profile mapped the copy by UUID and kept its own Firefox winner.

**Limits** · The import trials installed the development source temporarily in disposable profiles. They relayed extension sync keys without a Mozilla account. They cannot establish live delivery timing. Firefox exposes separate read and remove operations. UMAC checks immediately before and after removal, but another component could still change the record between those calls. No new permissions or backup and sync format changes are needed.

The [verification-only workflow](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51573774692) passed on [Linux](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51573774692/job/159398604821) and [Windows](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51573774692/job/159398605203). It checked both GitHub release-link clicks, downloads, routing, proxy behavior, Settings, menu actions and sync. The two HTTPS proxy trials ran on Linux only. The workflow used its default version label for an unsigned test build. Signing, signed installation, publication and update checks were skipped by design. Local `npm test`, `npm run lint`, `python3 tools/build.py` and both Python unit suites also passed.
