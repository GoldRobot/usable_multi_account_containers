# Updating two Firefox installations from GitHub Releases

The GitHub repository is public. Anyone can download the XPI. Mozilla signs the file for **unlisted distribution** and can review it. The release includes the extension code, with no user settings, real proxy credentials or browser profile. This setup needs no sync service, Firefox policy or GitHub token on either computer.

Start with persistent **test profiles**. A Mozilla signature verifies the package. Network isolation still has [open acceptance checks](acceptance.md), particularly for the first connections on startup. Keep sensitive traffic out of the test profiles.

## Updating to 0.2.9

Choose **about:addons → gear → Check for Updates**. Open the [toolbar popup](../README.md#toolbar-container-actions) from any regular tab. Click a container’s name or **Limit** checkbox to change its routing limit. Click **＋** to open a tab in that container.

Existing limits, rules, proxy settings and Sync preferences are preserved. No new permissions or migration are required. The signed update checks start from 0.2.8 with one limited and one unrestricted container and compare every toolbar row against saved settings after updating and restarting Firefox.

## Updating to 0.2.8

Review **Settings → Containers → Routing → Limit to designated sites** for each container. When no rule matches, an unchecked container now keeps links, typed or pasted addresses, new tabs and redirects with its cookies and network settings. Check the box to open those destinations in No Container. Firefox assignments, inheritance and local assignments still take priority. See [How routing works](../README.md#how-routing-works).

The update preserves the existing checkbox values. No new permissions or settings migration are required. To check now, use **about:addons → gear → Check for Updates** on each computer.

The live tests start from signed 0.2.7 on Linux and Windows. Each profile has one limited and one unrestricted container. Firefox must preserve both settings, the original assignment and its enabled or inactive state across the update and restart. The offline tester checks the new routing decision for each container. The signed file upgrade separately checks live requests and their proxy endpoints.

## Updating to 0.2.7

Choose **about:addons → gear → Check for Updates**. No new permissions or settings migration are required.

In [Review redundant rules](../README.md#review-redundant-rules), keep working through the filtered list after removing rules. Confirm each Firefox removal separately. To leave a confirmation without removing the rule, choose **Cancel** or press Escape. To leave the review, choose **Close** or press Escape in the list.

The automatic update checks start from signed 0.2.6 on Linux and Windows. They verify the original www rule, enabled or inactive, and the saved default container or absence of a default after restart.

## Updating to 0.2.6

Check for updates from the gear menu in **about:addons**. Your saved rules and default container stay unchanged. No new permissions or settings migration are required.

Open [Site rules → Assignments](../README.md#domain-assignments-and-cleanup) to paste an HTTP(S) address, review redundant rules from either source, or select existing UMAC rules to shorten with **Clean up www.**. Review the wider coverage before applying a rename. Firefox removals require individual confirmation and stay on this computer.

The live update trials start from signed 0.2.5 with a stored `www.` domain. The enabled case has a starred container and the inactive case has no star. Both must retain their original settings and signed package after restart.

## Updating to 0.2.5

Choose **about:addons → gear → Check for Updates** on each computer. Open **Settings → Containers** and click a star to choose the [default for new rules](../README.md#default-container-for-new-rules). Existing rules and ordinary navigation stay unchanged. Firefox Sync shares the starred container by its portable identity. Both computers need 0.2.5 to use the preference.

The release checks exercise the editor, toolbar and two disposable Firefox profiles with simulated Sync delivery. Signed installation checks persistence after restart. The four live upgrade checks begin with signed 0.2.4 and verify that an upgrade leaves the preference unset.

## Updating to 0.2.4

Use **about:addons → gear → Check for Updates**. Your saved rules, Firefox imports and permissions stay unchanged. New domain assignments in Settings and **Assign and reopen** drop one leading `www.` and show the result as you type. See [Domain assignments and cleanup](../README.md#domain-assignments-and-cleanup). Cleanup only removes rules you select. Enabled Sync shares those removals.

The release checks exercise the preview, actual route after reopening, a filtered review, cancellation, backup restore and two disposable Firefox profiles with simulated delivery. They run before signing and again with the signed extension. The four live upgrade checks start from 0.2.3.

## Updating to 0.2.3

Firefox checks the GitHub feed automatically. To check now, use **about:addons → gear → Check for Updates**. Your rules, proxy settings and permissions stay the same.

- A service worker can return a page request to Firefox. UMAC now keeps the selected container and verifies the reported proxy even when Firefox delivers events in a different order. This fixes a false proxy error when opening links in background tabs. A required proxy still blocks fallback to Firefox’s global proxy or a direct connection.
- The toolbar distinguishes **Waiting for Firefox…** from **Connecting to**. If the same page finishes loading, your draft and preview stay in place. If a GET fails, the popup shows Firefox’s error and offers **Retry** in the same tab when the route is still valid. UMAC never retries automatically.
- If the page was already loaded when UMAC started, **Reopen once** and **Assign and reopen** can issue a fresh GET. Known form submissions stay protected against replay.

Before signing, both systems exercise the [toolbar](../tests/browser/popup_loading.py), [failed requests and retries](../tests/browser/page_failure.py), [service worker links](../tests/browser/worker_navigation.py) and [proxy fallback](../tests/browser/proxy_fallback.py). The signed installation check repeats the toolbar trial. The live update checks start from 0.2.2 with enabled and inactive assignments.

## Updating to 0.2.2

Firefox checks the GitHub feed automatically. To check now, use **about:addons → gear → Check for Updates**. The first visit to **Site rules → Assignments** shows **Both** sources. Each installation remembers its own filter. [Copy individual or selected sites](../README.md#copy-firefox-assignments) without changing the Firefox originals. No new permissions or configuration migration are required.

Before publication, the installation jobs repeat both Firefox assignment trials on the signed XPI. These use disposable profiles, a disabled Firefox Multi-Account Containers extension for the native trial and simulated sync delivery for the two-profile trial.

## Updating to 0.2.0

Use **about:addons → gear → Check for Updates** on each computer. The update preserves existing settings and leaves [Firefox Sync](../README.md#share-settings-through-firefox-sync) off until you review and confirm setup on that computer. No new permissions are required. The release workflow exercises sync before signing and again after signed installation. It relays real extension storage records between disposable profiles without signing in to a Mozilla account.

## Updating to 0.1.9

Open **about:addons → gear → Check for Updates** in Firefox. When you middle-click an assigned bookmark, Firefox may still briefly open a temporary tab. It closes as soon as Firefox accepts the navigation in the correct container. Background clicks leave your current tab selected. If you pin, move or reselect the temporary tab during the switch, the extension leaves it alone.

Both tab preferences keep their saved values. **Keep empty destination tabs open** controls the final blank tab after a download or blocked installation. Even when the option is off, an active destination stays open and keeps focus. This update needs no new permissions.

## Updating to 0.1.8

Open **about:addons → gear → Check for Updates** in Firefox. Version 0.1.8 adds **Site rules → Keep empty destination tabs open**. It starts enabled and preserves your previous choice for the original tab. This includes empty tabs left by successful downloads and blocked installations. Turn the new option off to restore 0.1.7's automatic cleanup. Firefox may still decline an XPI installation after a container switch without displaying an error.

## Updating to 0.1.7

In Firefox, open **about:addons → gear → Check for Updates**. **Site rules → Keep original tab when switching containers** defaults to on. Uncheck it to close the original once the destination displays a page. An attachment or an unsuccessful XPI install keeps the original page in both modes.

The Linux and Windows jobs exercise real left and middle clicks from an assigned GitHub Releases page. They check the GitHub redirect, the response in No Container, the remaining tabs, focus, unsaved input and Back. Firefox can decline an inline XPI after a cross-container redirect loses its click gesture. The test never grants install permission. Separate tests check the saved bytes of ordinary redirected downloads and Firefox's signed update from the GitHub feed.

## Moving from 0.1.1–0.1.5 to 0.1.6

The installed version handles the update download. If it blocks the XPI, use another browser to download the [signed 0.1.6 XPI](https://github.com/GoldRobot/usable_multi_account_containers/releases/download/v0.1.6/umac-0.1.6.xpi) and install it over the existing copy in Firefox. Keep the existing rules and proxy settings.

Starting in 0.1.6, unrelated assignments and proxy profiles do not block background downloads. A matching destination assignment can still direct the request through a required proxy. The release checks now save files with both the unsigned and signed package in Firefox, covering named and default stores, redirect hops, a conflicting Firefox assignment, unrelated browser downloads and page-initiated HTTP proxy authentication.

### Previous versions

In [Firefox 162.0.2 on Ubuntu and Windows](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51324492619), Firefox upgraded 0.1.1 to 0.1.2 automatically with a saved, inactive assignment and no configured proxy. With an **enabled site assignment**, Firefox found the update but the extension's proxy guard blocked the XPI download (`NS_ERROR_PROXY_CONNECTION_REFUSED`). Restarting and repeating the check did not resolve it. A container with an assigned proxy profile activates the same guard for background requests. The guard remains in versions 0.1.2 through 0.1.5. [Testing 0.1.3 to 0.1.4](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51337929310) reproduced the enabled-rule failure on both platforms. [Supplementary tests](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51339950191) verified automatic updates with a Firefox-managed assignment and inheritance alone, and file upgrades with active local rules and proxy settings.

**Keep your rules and protections in place.** If the download stalls, save the [signed XPI](https://github.com/GoldRobot/usable_multi_account_containers/releases/latest) and install it over the existing extension using **about:addons → gear → Install Add-on From File**. Leave the old version installed until Firefox replaces it. [Both systems retained the enabled assignment after this file upgrade and restart](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51324743332). Check the version in the Settings sidebar.

## One-time setup

1. Review the [workflow](../.github/workflows/firefox-release.yml), then merge the branch into `master`. Pushes to `automation/github-releases` or a branch under `verify/` run verification only. Once the workflow is on the default branch, **Actions → Firefox release → Run workflow** tests a proposed version without signing or publishing by default. Leave **Publish this version after all checks pass** unchecked for a dry run.
2. On the [Mozilla developer site](https://addons.mozilla.org/developers/), sign in and complete the developer agreement. Generate a JWT issuer and secret on [API credentials](https://addons.mozilla.org/en-US/developers/addon/api/key/). For an existing submission, use its owner's account.
3. Go to [Settings → Environments](https://github.com/GoldRobot/usable_multi_account_containers/settings/environments). Create `amo-unlisted`. Under **Deployment branches and tags**, choose **Selected branches and tags** and add a **Tag** rule matching `v*.*.*`. Leave required reviewers off for automatic signing.
4. Add the following two **environment secrets**. Keep the values out of the repository, workflow YAML, command history and chats.

| Secret name | Value from Mozilla |
|---|---|
| `AMO_JWT_ISSUER` | JWT issuer |
| `AMO_JWT_SECRET` | JWT secret |

5. Allow GitHub Actions to run the pinned actions in the workflow. The publish job needs the built-in token's `contents: write` permission. No personal access token is required. Restrict permission to create or change version tags to trusted maintainers. Only tag reviewed code, including workflow and dependency changes. GitHub runs the workflow from the tagged commit.
6. Reserve the repository's **Latest** release for this extension. Firefox follows [releases/latest/download/updates.json](https://github.com/GoldRobot/usable_multi_account_containers/releases/latest/download/updates.json). It returns 404 until the first release. Keep the repository public, keep its URL stable and retain the release assets.

## Publish a reviewed version

After merging, use a clean checkout and choose a new three-part version. The version must be higher than all earlier stable releases and unused for this add-on on Mozilla. For example, if 0.1.3 is the current release and 0.1.4 is free, run the following.

```bash
git switch master
git pull --ff-only origin master
git tag v0.1.4
git push origin refs/tags/v0.1.4
```

The tag supplies the release version. No source version edit is needed. The build inserts the version and `browser_specific_settings.gecko.update_url` into a staging copy before verification and signing. The stable ID is `usable-multi-account-containers@goldrobot`. Normal development builds are unchanged.

Watch [Actions](https://github.com/GoldRobot/usable_multi_account_containers/actions). Push one tag at a time and let signing start before moving `master`. The workflow requires the tagged commit to match the current tip of `master` when the signing job checks out the source.

| Step | What must pass |
|---|---|
| Verify | Run the unit, sensor and packaging tests and Firefox trials on Linux and Windows. Test the rule editor and popup defaults. Type into real Firefox tabs, click links and follow redirects. Check the selected containers and first requests, including missing sources and unassigned sibling hosts. Both systems test [HTTPS service worker navigation over SOCKS5](../tests/browser/worker_navigation.py) and [protection against direct and browser proxy fallback](../tests/browser/proxy_fallback.py). Linux also runs self-hosted lint, the test DoH resolver and TLS proxy trials. Windows uses local host mapping. |
| Sign | Check the release version and commit. Rebuild on a fresh runner and compare the file fingerprint. Pass the credentials only to Mozilla's unlisted signing command. Require the same file list, identical JSON manifest data without duplicate keys and byte-for-byte equality for every other source file. Generate the update feed with the signed XPI's SHA-256 and version-specific HTTPS URL. |
| Install | On Linux and Windows, have Firefox check and install the XPI in a disposable profile. Confirm the active signed version and verify that a synthetic assignment survives a browser restart. Test assigned toolbar bookmarks with a delayed response, confirm focus before the response, and verify downloaded bytes. |
| Firefox priority | On both platforms, use Mozilla's signed Multi-Account Containers 8.4.1 to assign a test site to B over a local assignment for A. Disable Mozilla's extension. Require B's tab and proxy, restart the same profile, confirm Mozilla's extension remains disabled, then remove the Firefox assignment and require A's tab and proxy. |
| Publish | Check both asset digests and the remote tag. Upload the signed XPI and `updates.json` before marking the GitHub Release latest. Fetch both public URLs without credentials and compare the downloads. |
| Upgrade | On Ubuntu and Windows, install the previous public XPI in a fresh profile and save a test rule. Trigger Firefox's periodic update check, observe the public feed and XPI requests, and verify the new signed version, Settings label, unchanged rule and target container. Restart the same profile and check again. Compare the installed file with the published SHA-256. |

Starting with 0.1.5, the installation job also installs the previous signed release, saves active assignments, inheritance and proxy profiles, then installs the signed candidate from file. It checks settings and exercises routing in that upgraded profile before publication.

A failure before publication leaves the previous public feed in place. Both the public download check and the live update tests run **after** publication. Inspect the release first. A signed artifact may also be accessible through public Actions runs.

The release workflow runs two independent upgrade checks on each operating system, one with an inactive assignment and one with an enabled assignment. Each check requires a successful automatic update. A failed check after publication leaves the release available. Review which configuration failed before retrying.

## Repeat the priority check

Open [Actions → Firefox assignment priority](https://github.com/GoldRobot/usable_multi_account_containers/actions/workflows/firefox-priority.yml). Run it on `master` with a signed release such as `v0.1.3`. Both operating systems test the release in disposable profiles. The browser’s own navigation switching is off so the extension has to select the Firefox target itself. Only the test site in the temporary profile is modified.

## Repeat an automatic update test

Use [Actions → Firefox automatic update](https://github.com/GoldRobot/usable_multi_account_containers/actions/workflows/firefox-upgrade.yml) → **Run workflow** on `master`. Set the starting tag to an older signed release with the GitHub feed, such as `v0.1.2`, and the target to the current **Latest** release, such as `v0.1.3`. Choose `inactive` or `enabled` for the synthetic site assignment. The test has read-only repository access. It cannot sign, publish or roll back a release.

The test enables automatic extension updates in disposable profiles and asks Firefox to run its normal background check immediately. Firefox downloads the new package using the URL embedded in the old extension. The test does not simulate the periodic timer or check either personal profile, its policies or its network. Once a newer version is latest, a live test must target that version.

## Install on each computer once

1. Use Firefox Release 162 or newer. In `about:profiles`, create a persistent test profile. If you already set up the earlier folder-based policy, remove only this add-on's entry from `ExtensionSettings` on each computer, fully restart and check `about:policies`. Preserve unrelated settings.
2. From [Latest release](https://github.com/GoldRobot/usable_multi_account_containers/releases/latest), save the signed `umac-0.1.1.xpi` or newer XPI. The source archives do not install as signed extensions.
3. Open `about:addons` → gear → **Install Add-on From File**. Choose the XPI, review permissions and confirm. Install over any older signed version with the same ID. An earlier build without this feed needs this one-time manual update. Replace any temporary install by restarting first.
4. In the add-on details enable **Automatic Updates**. Configure rules and proxy credentials locally on each device. Only the extension updates through GitHub.
5. For the next release, repeat the Git commands with a higher tag, such as `v0.1.4`. Firefox checks periodically. To test sooner, select **Check for Updates** from the gear menu. From 0.1.2 onward, the Settings sidebar shows the installed version. Verify it and your test rules on both machines, also with the proxy protections enabled. New permissions can require confirmation. Before relying on isolation, follow the [Windows and startup checklist](windows.md).

## Recovery

- GitHub suppresses push-triggered runs for tags created by a workflow using its built-in token. To publish an existing, unused tag in that case, explicitly dispatch the workflow on that tag. For example, run `gh workflow run firefox-release.yml --ref v0.1.1 -f tag=v0.1.1 -f publish_existing_tag=true`. Signing requires the selected ref to be a tag matching the input and the commit to equal the tip of `master`. A dispatch on a branch cannot publish.
- If signing times out, check the [Mozilla dashboard](https://addons.mozilla.org/developers/) before retrying. If Mozilla already signed this version, add `-f retrieve_signed=true` to the dispatch above. This downloads the approved unlisted package and verifies the AMO checksum without another submission.
- If a fix to the release tools was required after signing, use a temporary tag named `v0.1.1-recovery` on the corrected master commit. Dispatch the workflow on that ref with `tag=v0.1.1`, `publish_existing_tag=true` and `retrieve_signed=true`. Substitute your original version throughout. This requires the original tag to be an ancestor with unchanged source, builder and locked dependencies. The release still points at the original tag. Recovery tags never initiate signing on push.
- If the install or publish job fails, inspect the logs. For a transient failure use **Re-run failed jobs** while the signed artifact is retained. Verify that there is no existing published release or conflicting draft for the tag. A full workflow rerun can attempt a second Mozilla submission.
- If updates stall, check the public feed and XPI from a signed-out browser, the exact add-on ID, higher version, permissions, policy overrides and any proxy or firewall blocking GitHub's download redirects. Avoid a private token in either URL. Keep Firefox signature checks enabled.
- To recover from a broken version, stop sensitive activity and publish corrected code with a higher version. Never move a published tag or replace an existing release's XPI.

[Mozilla automated updates](https://extensionworkshop.com/documentation/manage/updating-your-extension/) · [Unlisted signing](https://extensionworkshop.com/documentation/develop/getting-started-with-web-ext/) · [GitHub environments](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/manage-environments) · [Stable asset links](https://docs.github.com/en/repositories/releasing-projects-on-github/linking-to-releases)
