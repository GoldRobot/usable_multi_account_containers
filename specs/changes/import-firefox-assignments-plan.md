# Firefox assignment import · implementation plan and regression tests

**Stage** · Tests before implementation, 24 December 2026. The [approved change](import-firefox-assignments.md) governs behavior. The message names and UI hooks below are proposed engineering choices used by the tests. The optional switch, IMPORT-005, stays in [NiceToHave](../../docs/NiceToHave.md). Firefox retains priority.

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
python3 tests/browser/firefox_import.py --case native --firefox /path/to/firefox --addon /path/to/umac-0.2.0.xpi --mac /path/to/mac-8.4.1.xpi
python3 tests/browser/firefox_import.py --case pair --firefox /path/to/firefox --addon /path/to/umac-0.2.0.xpi
```

All actions use fresh disposable profiles, synthetic data and controlled lab endpoints. The native trial explicitly disables browser-driven switching and uses Mozilla's actual extension to create an assignment, then disables it. The two trials run independently, so a failed assertion in one cannot suppress the other.

## Baseline evidence

Run the new assertions against the unchanged 0.2.0 source and the signed package. Record failures separately from any setup failures. Later assertions requiring successful import can only run once the feature exists.
