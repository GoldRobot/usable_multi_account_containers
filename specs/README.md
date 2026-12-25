# Spec-driven development

These Markdown files describe the expected behavior of Usable Multi-Account Containers on the current branch. The starting point is [signed 0.1.8](https://github.com/GoldRobot/usable_multi_account_containers/releases/tag/v0.1.8). Each requirement has a stable ID, an observable example and links to named checks. Use those IDs in change discussions and test reports.

| Start here | Decisions covered |
| --- | --- |
| [Routing](routing.md) | Host matching, Firefox priority, inheritance, redirects, explicit commands |
| [Tabs](tabs.md) | Safe transfer, original page, focus, blank destinations |
| [Network](network.md) | Proxy selection, tabless downloads, credentials, listener boundaries, page failures and retry |
| [Settings](settings.md) | Editor, offline testing, defaults, backup and restore |
| [Firefox assignments](firefox-import.md) | Rule Tester comparison, copying, conflicts and local removal |
| [Firefox Sync](sync.md) | Opt-in, pairing, local proxies, deletion, conflicts and compatibility |
| [Releases](releases.md) | Packaging, signing, public feed and automatic updates |

## Making a change

1. **Describe the outcome.** Locate the relevant ID. For a new feature or a choice with tradeoffs, copy the [one-page template](changes/TEMPLATE.md) into `specs/changes/<short-name>.md`. Write the user's problem, the intended behavior, what stays unchanged and any open questions. See the [0.1.8 example](changes/0.1.8-empty-destination.md).
2. **Resolve decisions.** Confirm only the parts that are unclear. Record the chosen defaults, exceptions and at least one failure case. Keep proposals separate from current requirements. [NiceToHave](../docs/NiceToHave.md) holds deferred ideas.
3. **Plan and test.** Identify the smallest code change and a failing example. For routing priority, add a row to the [executable table](routing.md#route-003-automatic-priority). For a real browser interaction, name the Firefox trial and the evidence it must collect.
4. **Implement and verify.** Make the test pass. Include the agreed spec, tests, implementation and any user-facing guidance together. Record commands, run links, limitations and any migration or recovery notes. Completed change records are history. The topic files above carry current behavior.

For a small change, the requirement and its test can hold the whole decision. A fix restoring existing behavior needs a regression test. A question, refactor or typo needs no change record. [AI contributor instructions](../AGENTS.md) use the same process.

## Writing requirements

Use the next unused number for the topic. Preserve existing IDs when refining wording. Reference a retired ID and its replacement in the change history. Place new topic files directly in `specs/` and link them in the table above.

- Start each requirement with a level-two heading such as `## TAB-003 Empty destination`. Explain the behavior in user terms, then include a **Given** / **when** / **then** scenario.
- End the requirement's examples with a single `Checks ·` line. Link each check to a file under `../tests/`. Use a unique prefix of a literal Node test title or the exact Python function name as the link text. Follow [TAB-003](tabs.md#tab-003-empty-destination).
- State what depends on Firefox and what remains unverified. A link identifies where to test a requirement. Only a passing run supplies evidence.

## Verification

Run commands in the repository root. CI uses Node 24 and Python 3.12. On Windows use `py -3.12` in place of `python3` if needed.

| Scope | Command or evidence |
| --- | --- |
| Edit a spec | `node --test tests/specs.test.js` checks the index, IDs, scenarios and test references, and runs the priority table against `decide` |
| Every change | `npm test` runs the above plus the existing Node suite. No dependency install is needed |
| Browser harness and release tooling | In a virtual environment install `python3 -m pip install websockets==16.0`, then run `python3 -m unittest discover -s tests/browser` and `python3 -m unittest discover -s tests/release` |
| Extension code | Also run `npm run lint` and `python3 tools/build.py`. Use the [Firefox lab](../docs/lab.md) for affected browser and network paths |
| Default container, assignment creation and cleanup | Run `python3 tests/browser/domain_rules.py --firefox /path/to/firefox --addon src` or pass a signed XPI. The [Firefox trial](../.github/workflows/firefox-domain-rules.yml) checks the toolbar, review, proxy, backup and two disposable profiles. See [SET-006 through SET-009](settings.md#set-006-new-domain-assignments) and [SYNC-008](sync.md#sync-008-default-container). |
| Proxy verification | Run `python3 tests/browser/proxy_fallback.py --firefox /path/to/firefox --addon src` and repeat with [worker_navigation.py](../tests/browser/worker_navigation.py). The latter needs OpenSSL. Both run in [Firefox toolbar popup](../.github/workflows/firefox-popup.yml) on Linux and Windows. |
| Toolbar and page failures | Run `python3 tests/browser/popup_loading.py --firefox /path/to/firefox --addon src` and repeat with [page_failure.py](../tests/browser/page_failure.py). The [popup workflow](../.github/workflows/firefox-popup.yml) runs the UMAC checks on Linux and Windows. |
| Optional Mozilla proxy comparison | Choose **Actions → Mozilla MAC proxy comparison → Run workflow** on `master`. The [manual workflow](../.github/workflows/firefox-mac-proxy.yml) runs `page_failure.py --mozilla` with signed Multi-Account Containers 8.4.1 on Linux and Windows. Compare the server hits with the UMAC page failure logs. |
| Optional Windows startup comparison | Choose **Actions → Windows Firefox startup timing → Run workflow**. The [manual comparison](../.github/workflows/firefox-startup.yml) checks immediate and delayed connections in paired disposable profiles. See [startup evidence](../docs/lab.md#windows-startup-comparison). |
| Firefox assignment import | Run the native and pair cases of [firefox_import.py](../tests/browser/firefox_import.py) as described in the [plan](changes/import-firefox-assignments-plan.md#reproduce). Run `--case subdomains` with Firefox Nightly to check [IMPORT-008](firefox-import.md#import-008-review-firefox-coverage). The [workflow](../.github/workflows/firefox-import.yml) uses disposable profiles on both operating systems. |
| Firefox Sync | Run `python3 tests/browser/settings_sync.py --firefox /path/to/firefox --addon src` and repeat with `tests/browser/sync_pair.py`. The [sync workflow](../.github/workflows/firefox-sync.yml) uses disposable browsers and simulated delivery. Release checks repeat both trials on the signed XPI. |
| Temporary tabs | Run `python3 tests/browser/bookmark_handoff.py --firefox /path/to/firefox --addon src` or supply a signed XPI. [Firefox TAB-004](../.github/workflows/firefox-handoff.yml) runs the toolbar cases on both platforms. See the [regression and fix](changes/temporary-tab-handoff.md) |
| Real navigation, installs and updates | Use the [Firefox verification and release procedures](../docs/github-releases.md) and [Windows checklist](../docs/windows.md). Record the OS, Firefox version, settings, expected result and actual observation |

[Spec checks](../.github/workflows/specs.yml) run the Node and Python unit suites on Linux and Windows with read-only repository access. They do not launch Firefox, use AMO credentials or publish an add-on. Both Python suites run even if Node fails. The release workflow repeats these checks before signing.

The [domain](../.github/workflows/firefox-domain-rules.yml) and [import](../.github/workflows/firefox-import.yml) workflows watch the extension, their own tests and the helpers each trial imports. Update their path lists when adding a helper. Native and paired import trials share one stable Firefox installation per OS and use separate disposable profiles. The paired trial still runs if the native trial fails. The subdomain trial runs separately on Nightly.

The [0.1.8 release run](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51383605883) is historical browser evidence for that version. [Network limitations](network.md#limits-of-the-evidence) still apply.
