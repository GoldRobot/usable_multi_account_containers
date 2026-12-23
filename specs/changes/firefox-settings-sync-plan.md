# Firefox settings sync · implementation plan and regression tests

**Stage** · Tests before implementation, 24 December 2026. The [approved behavior](firefox-settings-sync.md) governs the change. The interfaces below are proposed engineering choices so the tests can exercise concrete inputs and outputs. No 0.1.9 installation participates in sync.

## Build in this order

1. **Protect the existing profile.** Keep the [local settings](../../src/settings.js), backup schema and sync format independently versioned. Start disabled, including after an upgrade. Retain the local rule, proxy and preference values. Save a private recovery copy before joining. Never derive enrollment or a device ID from a backup. A settings copy cannot restore closed tabs or deleted site data.
2. **Define the portable data.** Generate a separate device ID per participating installation and one UUID per linked container. Persist each UUID to local Firefox ID mapping. Use explicit field selection in both directions. Reject unknown or private fields. Use the existing hostname normalization and match modes. Test the mapping and local proxy guard before activating an imported rule.
3. **Implement first connection.** Add a single switch in Settings at `#sync`. The user chooses Merge, Download or Upload. Show the proposed mapping, missing proxies, conflicts and destructive effects. Bind a preview token to the reviewed local and incoming revisions. Reject stale, canceled or ambiguous previews. On reconnect, review again. Never treat an empty cache as proof of deletion.
4. **Reconcile changes.** Load the local base and pending edits before handling storage events. Serialize events and commands on the [background queue](../../src/background.js). Combine independent changes, suppress echoes, keep both sides of conflicts and publish explicit resolutions. Apply a valid snapshot only after validating all references. Refresh the settings revision on changes so an old form cannot bypass a pause.
5. **Apply Firefox changes safely.** Rename mapped identities in place and preserve each device's local proxy details. Persist pending operations before touching Firefox. Recheck the UUID mapping, active revision and conflicts before the irreversible step. Close only the linked tabs across all windows, opening a neutral tab first if necessary. Verify closure before removing the identity. Retry unresolved operations after restart. Never compensate a failed write by deleting an existing identity. Hold affected routes blocked during incomplete changes.
6. **Finish and verify.** Expose outstanding setup, conflicts, retry and incompatibility in Settings and errors in the popup. Update current requirements and user documentation with the implementation. Run the existing routing, network, download, backup, signed upgrade and release checks. Keep release authorization separate.

## Proposed format 1

Use the existing add-on ID and [storage permission](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/storage). Before enrollment, disclose synchronized hostnames, names and the effects of remote deletion. Review the final data flow against [Mozilla's consent guidance](https://extensionworkshop.com/documentation/develop/firefox-builtin-data-consent/) before shipping. Keep the existing private-window exclusion. Never put personal accounts, proxy logins or browser profiles in CI.

| Location | Contents |
| --- | --- |
| Local `settings` | Working settings using local Firefox IDs and local proxy IDs. The request path reads only validated local state. |
| Local `syncState` | Enrollment, device ID, UUID mapping, last common portable state, revisions seen per device, pending changes, conflicts and recovery progress. |
| Local `syncRecovery` | Pre-join settings and local mapping for recovery on this installation only. Exclude from transport and exported backups. |
| Sync `sync.head.<device>` | Latest format, sequence number, number of parts and revisions the writer has seen. Each device writes only its own keys. |
| Sync `sync.<format>.<device>.<seq>.<index>` | Indexed JSON text parts for one immutable revision. The [fixture](../../tests/helpers/sync.js) uses a single part. |

- A snapshot holds both tab preferences, assignment and inheritance lists, container UUIDs and appearance, restrictions, proxy name links, unique profile names, explicit rename pairs and deleted container UUIDs. Preserve No Container as a special target. Reject local IDs, endpoints, credentials, Firefox assignments and browsing state in incoming records. An unused local proxy's contents survive an unlink.
- Publish complete parts before announcing the head. Allow events to arrive in any order. Never mix revisions. Check [Firefox storage limits](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/storage/sync) including encoded keys and escaped values before writing. Retain a working revision and local unsent edits on quota or write failures. Reclaim superseded parts safely. Keep deletion and rename history until peers acknowledge it. If space runs out, report and stop publishing instead of dropping unacknowledged edits.
- Compare each proposal with the common base. Never let a timestamp silently decide a conflict. Match independently added rules by list, normalized hostname and mode. Retain identity across edits to existing rules. A contested deletion must not close tabs. Missing or older records alone have no authority to remove data. A successful local write cannot prove that the other browser received it.
- Treat missing named proxies as explicitly unconfigured. Show `0.0.0.0:0` only as a placeholder. Keep port zero invalid for ordinary profiles. Enforce [the existing block](../../src/network.js) for pages and downloads before initiating a connection. A chain of renames preserves the local server and credentials. Resolve collisions before applying a rename.
- Check every head for format compatibility before decoding parts or allowing edits. An incompatible head pauses both directions on that installation. Guard backend writes as well as UI controls, including popup, menu, restore and undo. Retain working routes, native priority, export and local opt-out. Recheck on startup and subsequent events. Apply compatible changes after validation and reconciliation.

### Message boundaries used by the tests

Settings calls `syncPreview` with a mode and reviews the returned token, proposed mapping and unresolved choices. `syncCancel` invalidates the token. `syncApply` commits a reviewed, unambiguous choice. `syncResolve` selects a proposal by conflict ID. `syncDisable` detaches locally. The existing `state` message returns a `sync` summary including status, conflicts and pending deletions. The service must distinguish ready, incomplete, invalid, error and incompatible states.

## Regression map

The [Node tests](../../tests/sync.test.js) run the actual background listeners and request guards with [simulated Firefox APIs](../../tests/helpers/background.js). The transport delivers records and injected failures. It does not merge, map, validate or enforce policy. Prepared enrollment fixtures isolate later behavior from the missing setup UI.

| ID | Checks written for this stage |
| --- | --- |
| SYNC-001 | Off by default, both preferences retained, portable fields only, local native winner, no changes after opt-out. |
| SYNC-002 | Cancel and reject token reuse, preview all three modes, compare resulting rules and recovery state. |
| SYNC-003 | Ambiguous names, different local IDs, in-place rename, appearance, restrictions, restart and native priority. |
| SYNC-004 | Two windows, neutral last tab, refused closure, missing record, name reuse, stale deletion, blocked orphan target. |
| SYNC-005 | Normalized local name, placeholder and repair, named page plus named and default tabless requests, two renames and a collision. |
| SYNC-006 | Both delivery orders with independent and conflicting edits, restart, replay, edit versus delete, missing parts, invalid input, quota and local commit failure. |
| SYNC-007 | Startup and live mismatch, rejection at eight mutation paths, retained browsing and export, automatic resumption. |

The [Firefox trial](../../tests/browser/settings_sync.py) creates two disposable profiles with reversed container creation order. It seeds synthetic pairing data, reloads the extension and injects peer records through real Firefox storage. It checks the switch, a prohibited edit, the mapped rename, a named download against a loopback server and deletion with tabs in two windows, local cookies and a native assignment. It records all five outcomes separately. A broken install, failed delivery or missing positive control aborts the trial.

Run `npm test` or `node --test tests/sync.test.js`. For [Firefox lab](../../docs/lab.md) users, run `python3 tests/browser/settings_sync.py --firefox /path/to/firefox --addon /path/to/umac-0.1.9.xpi`. Use `--addon src` for the working tree. [Firefox settings sync](../../.github/workflows/firefox-sync.yml) runs separately from [Spec checks](../../.github/workflows/specs.yml) on Linux and Windows. It verifies the signed XPI checksum for the exact 0.1.9 source tree and tests unpacked code after a source change.

## Baseline results · 24 December 2026

The [regression commit](https://github.com/GoldRobot/usable_multi_account_containers/commit/5806d41ff8744742b68ec723b8c68bdf5873236d) leaves the [0.1.9](https://github.com/GoldRobot/usable_multi_account_containers/releases/tag/v0.1.9) extension source unchanged. Both Firefox jobs verified the public XPI checksum, the Mozilla signature, the installed version and a real storage change event. These are expected failing runs for the approved feature.

| Suite | Ubuntu 24.04 | Windows 2025 | Result per OS |
| --- | --- | --- | --- |
| Node 24 | [Log](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51449454173/job/158986934814) | [Log](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51449454173/job/158986935409) | 150 existing tests and 2 new controls passed. All 34 failures were new sync assertions. No tests skipped. |
| Firefox 162.0.2 | [Log](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51449454216/job/158986934581) | [Log](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51449454216/job/158986934925) | All 10 Python checks passed in this job. Both disposable profiles and the control download worked. All five browser expectations failed. |

The two passing controls show that settings stay local before enrollment and a missing record alone does not delete a container. Version 0.1.9 has no Sync switch. It accepted a settings edit with an incompatible peer format, ignored the mapped rename and assignment, and left both target tabs, the unrelated tab and both test cookies in place after an explicit deletion record.

The named download reached the direct loopback server because 0.1.9 ignored the incoming Office requirement. This test begins with no local proxy configured. It does not demonstrate a bypass of an existing local proxy. No personal account, production endpoint or real site data was used.

**Next step** · Implement the local format and pause guard first. Use the same cases to verify the fix, including the later assertions that are currently unreachable. Do not remove the two controls or weaken the existing routing tests.

## Evidence still required before shipping

The regression suite deliberately fails on 0.1.9. Only a passing implementation can exercise all later assertions. Add end-to-end UI pairing, recovery after interruption, large multibyte revisions, actual changed-version upgrades, repaired proxy traffic, and a real two-desktop Firefox Sync round trip. Keep simulated delivery and live account results separate. Neither an identity rename nor a storage event alone demonstrates cross-device delivery.
