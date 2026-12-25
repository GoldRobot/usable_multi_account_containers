# Usable Multi-Account Containers

For normal installation and automatic updates, use the [signed GitHub release](https://github.com/GoldRobot/usable_multi_account_containers/releases/latest) and [setup instructions](docs/github-releases.md). [Release checks](https://github.com/GoldRobot/usable_multi_account_containers/actions/workflows/firefox-release.yml) cover signed installation and updates from the previous release on Linux and Windows. Local development builds remain unsigned at 0.1.0.

**Network isolation has open acceptance checks.** Use disposable profiles and test credentials. A WebExtension cannot intercept traffic that starts before Firefox activates its listeners. Private windows are excluded and unprotected.

This Firefox desktop extension uses native containers and their colored tab indicators. It provides assignment and inheritance rules, a local rule tester, two reopening commands and reusable per-container proxy profiles. No accounts, telemetry service, Sync, native helper, keyboard shortcuts or sidebar are required. The source was written independently. The [Mozilla extension](https://github.com/mozilla/multi-account-containers) and [Containers with Transitions](https://github.com/blackhole89/multi-account-containers/tree/improvement) are behavioral references.

- [Behavior specs, examples and development workflow](specs/README.md) · [AI contributor instructions](AGENTS.md)
- [Original network acceptance report and limitations](docs/acceptance.md)
- [Firefox and network lab](docs/lab.md)
- [Windows test procedure](docs/windows.md)
- [Share settings through Firefox Sync](#share-settings-through-firefox-sync)
- [Sign tagged releases and update Firefox on Linux and Windows from GitHub](docs/github-releases.md)
- [NiceToHave](docs/NiceToHave.md)

## Build and inspect

Use Firefox Release 162 or newer for development. The verification machine used Firefox 162.0.2 on Debian 13, Node 24, Python 3.12 and web-ext 10.10.0. No bundler or network download is needed at runtime. Run these commands from the repository root.

```sh
npm test
npm run lint
npm run build
python3 -m zipfile -l dist/umac-0.1.0.xpi
```

On Windows use PowerShell and the Python launcher if the command `python3` is unavailable.

```powershell
npm test
npm run lint
py -3.12 tools/build.py
py -3.12 -m zipfile -l dist/umac-0.1.0.xpi
Get-FileHash dist/umac-0.1.0.xpi -Algorithm SHA256
```

Lint fetches the pinned web-ext tool through npx if absent. The builder checks the manifest identity, version and private-window policy, rejects unexpected package files, normalizes line endings and ZIP metadata, and prints the unsigned checksum. It reads only `src/`. All browser fixtures, credentials generated during tests, logs, signing material and build tools remain outside the XPI.

The [Firefox lab guide](docs/lab.md#diagnosing-a-firefox-trial-failure) explains startup messages in CI. The Windows test launcher sends Firefox output to separate disposable files and waits two seconds after Firefox advertises its WebDriver port. It can replace a fresh process with a persistently missing first tab ID before the test starts. Restart checks and functional tests run once.

The [Sync download checks](docs/lab.md#sync-downloads) distinguish delayed Firefox notifications from missing requests. Each download runs once.

## Try it in a disposable profile

1. Make a separate Firefox test profile using `about:profiles`. Disable other container managers there. Keep your everyday profile closed during controlled network tests.
2. Open `about:debugging#/runtime/this-firefox`, choose **Load Temporary Add-on**, and select `src/manifest.json` or the unsigned XPI. This installation disappears on restart. Do not disable Firefox signature enforcement.
3. Open **Settings → Site rules → Assignments**. Use **Both**, **UMAC** or **Firefox** to filter the list. Each installation remembers its own choice. Firefox assignments appear alongside UMAC rules by default. They keep working when Firefox Multi-Account Containers is disabled. Check the winning container’s proxy before using a site. You can leave the originals in place.
4. In **Containers**, select an existing identity or create one. **Appearance** updates the native name, icon and color. **Routing** controls the limit and network route. There is no operation to delete an existing Firefox identity or clear its site data.
5. Under **Site rules** add assignments or global inheritance entries. Enter a hostname. Assignments also accept full HTTP and HTTPS addresses. New rules and **Assign and reopen** default to **Domain and subdomains**. IP addresses and single labels use **Exact host**. Editing an existing rule preserves its match mode. Search, filter and select UMAC rows to edit, enable, disable or delete them in bulk. Review the confirmation before deleting a rule.
6. Use **Rule tester** before navigating. It lists Firefox, UMAC assignment and UMAC inheritance matches separately, including inactive and disabled rules. It shows the winning route, network consequences and permitted one-time choices without contacting the destination.

## Toolbar container actions

Open **Containers** on the Firefox toolbar. Each container has its own **Limit** checkbox and **＋** button, even if your only tab is in No Container. The current container is highlighted.

- Click the name or checkbox to change **Limit to designated sites** immediately. The popup stays open so you can change several containers. Existing tabs stay where they are.
- Click **＋** to open a new tab in that container. This closes the popup and keeps the checkbox unchanged.

When [no rule matches](#how-routing-works), check **Limit** to send the next navigation to No Container. Leave it unchecked to stay in that container with its cookies and network settings. This is the same setting as **Settings → Containers → Routing**. It follows your existing backup and Firefox Sync choices.

## Default container for new rules

In **Settings → Containers**, click ☆ beside one container. The filled star ★ marks the **Default for new rules**. Click a different star to move it or the filled star to clear it. A new installation or an upgrade from a version before 0.2.5 starts without a star. Later updates keep your choice.

For example, star Work and open **Add rule** or **Assign and reopen**. Work is already selected. Check the preview and save, or pick Personal for this rule. The next new rule still starts in Work. Unassigned sites keep their usual route. Reopen once, new tabs, edits, bulk actions and Firefox imports keep their previous behavior.

Renaming a container keeps the star. Removing it clears the star. If the identity is unavailable, choose a container manually. A backup restores the star using the container mapping you confirm. Older backups restore without a default. With Firefox Sync enabled, update both computers to 0.2.5 or later to share this preference. Competing choices appear under **Firefox Sync**.

## Domain assignments and cleanup

In **Site rules → Assignments** or **Assign and reopen**, enter a hostname or paste an HTTP or HTTPS address. The preview strikes through what will be removed. You can still edit the full input. Only the hostname is saved. The address you reopen keeps its original path, query and fragment.

| Input | New domain assignment | Exact host |
| --- | --- | --- |
| `https://www.nexusmods.com/` | `nexusmods.com` | `www.nexusmods.com` |
| `http://www.shop.example.org:8080/a?b#c` | `shop.example.org` | `www.shop.example.org` |
| `api.example.org` | `api.example.org` | `api.example.org` |

A new **Domain and subdomains** assignment drops one leading `www.` and covers the parent and sibling hosts. An unsafe suffix or an existing domain rule for that parent blocks shortening. Addresses containing credentials are rejected. Editing an assignment accepts URLs and keeps the full hostname, including `www.`. Inheritance and proxy fields still expect bare hosts.

### Review redundant rules

Choose **Both**, **UMAC** or **Firefox** and click **Review redundant rules**. The review shows visible candidates and checks hidden parents and exceptions too.

- **UMAC** lists enabled domain assignments whose nearest broader domain goes to the same container. Work on `example.org` cannot cover Work on `api.shop.example.org` if `shop.example.org` uses Personal. Select the redundant rules, check which parents survive, then click **Remove selected**. Future changes to those parents affect the sites.
- **Covered by Firefox** means the nearest Firefox parent covers subdomains and uses the same container. An exact parent never qualifies. Firefox 162 reports only exact assignments.
- **Also covered by UMAC** means the winning enabled UMAC assignment for this hostname targets the same container. Removing the Firefox rule can still expose inheritance or different rules on subdomains. Choose **Review removal…** to compare the routes. Confirm Firefox removals individually on this computer. They stay local and cannot be restored from a UMAC backup.

After each removal the review stays open, updates the list and keeps your place. Your filters stay active. In a Firefox confirmation, **Cancel** or Escape returns you to that rule. From the list, **Close** or Escape finishes the review. Changes you already confirmed stay saved.

If a rule changes while you review it or Firefox cannot verify a removal, use **Refresh** to check the current list. Refresh never repeats a removal. Make a new selection before confirming any further changes.

### Clean up www.

In **Both** or **UMAC**, click **Clean up www.** to review existing assignments. Nothing is selected initially. Select individual changes or **Select all eligible rules**, check the previews, then choose **Apply selected**.

| Action | Effect |
| --- | --- |
| Rename | When the parent has no domain rule, remove one leading `www.`. This can change the container and proxy for the parent and sibling hosts. Check the preview at the parent and test specific subdomains separately. |
| Remove | When the parent already has an enabled domain rule for the same destination, keep that parent and remove the child. |
| Skip | Keep exact or disabled rules, unsafe suffixes and rules with disabled or conflicting parents. |

The two reviews leave Firefox originals out of UMAC batches. Neither runs automatically. Export a backup before a large change. Enabled Firefox Sync shares confirmed UMAC changes.

## Copy Firefox assignments

Each Firefox row shows the stored host, its scope and its container. The background comes from the same offline Rule tester.

| Indicator | Meaning |
| --- | --- |
| Green · **In UMAC** | At least one saved assignment or inheritance rule matches this hostname. Check the details for disabled rules and different containers. |
| Yellow · **No UMAC match** | Neither UMAC list matches the hostname. Firefox can still direct it to a container. |
| **Unable to check** | The tester could not check this snapshot. Choose **Retry**. |

For example, a domain rule on `example.org` turns `deep.mail.example.org` green and leaves `otherexample.org` yellow. An exact rule on `example.org` only matches that host. Green alone does not mean you have a copy.

1. Choose **Import as exact rule** to copy just the displayed host, or **Import as subdomain rule** to include its descendants. Copying `mail.example.org` never includes its parent or siblings. IP addresses and single labels only support exact mode.
2. To copy several sites, select the Firefox rows and choose **Import selected as exact rules** or **Import selected as subdomain rules**. Select all includes only visible rows. In a mixed selection, import uses Firefox rows and editing or deleting uses UMAC rows. Changing a filter clears the selection.
3. Check the coverage, network and sync notices on each row before clicking. **Free copies save immediately.** An identical enabled copy shows **Already copied** for that mode. With conflicts, choose **Replace** or **Skip** for each site with the same host and mode. Disabled rules offer **Replace and enable**. Bulk choices start on **Skip**. Cancel or Escape discards the entire operation, including new rules. Check the counts and any reasons for skipped sites.
4. The copy is an ordinary UMAC assignment. Firefox keeps its original and its priority. Inheritance stays unchanged. With sync on, the copy can reach the other computer, which keeps its own Firefox assignments. Check **Firefox Sync** for pending changes or errors.

**Remove rule** on a Firefox row is a separate, local action. Review the predicted route before confirming. A parent Firefox rule can take over, or inheritance can keep a named tab in its current container. The UMAC copy and container stay in place. UMAC backups cannot restore a removed Firefox assignment. If Firefox reports an uncertain result, check the current list before trying again.

## How routing works

In **Settings → Containers → Routing**, use **Limit to designated sites** to choose what happens when no rule matches. It starts unchecked. For example, clicking an unassigned link in Work keeps the page in Work with its cookies and network settings. Check the box to send that link to No Container.

**Upgrading to 0.2.8** · Existing checkboxes keep their values. In 0.2.7 this setting only restricted **Reopen once**. In 0.2.8 it also controls automatic routing, including in existing unchecked containers. Check the limit on each container that should send unmatched pages to No Container.

The same priority applies to typed or pasted addresses, links, new tabs, popups and redirects. The first applicable row determines the automatic route.

| Priority | Condition | Destination |
|---|---|---|
| 1 | Firefox has a site assignment | The Firefox-assigned container, even if Firefox Multi-Account Containers is disabled |
| 2 | An enabled inheritance rule matches and the source is a known named container | Keep that container, even over an explicit local No Container assignment |
| 3 | An enabled local assignment matches | The assigned container or explicit No Container |
| 4 | The source is a known named container with the limit off | Keep the source container and its network settings |
| 5 | The limit is on or there is no known named source | No Container, using Firefox’s network settings, which may be direct |

The source is the actual tab container, a known opener for a newly created tab, or the previous effective hop for a redirect. An unknown source or No Container skips inheritance. There is no automatic chooser. Unassigned siblings follow the same rules as unrelated sites. Add a **Domain and subdomains** inheritance rule to keep matching sites in the source container even with the limit on. A missing assigned identity or unavailable required proxy blocks its route.

For example, if Work opens a site that has both inheritance and a local Personal assignment, the site stays in Work. Opening it from No Container uses Personal. A Firefox site assignment overrides both rules. Removing it restores the saved local behavior.

Within each local list, exact hosts win, followed by the matching domain with the most labels. Disabled entries are ignored. Case, one final DNS dot and Unicode equivalents normalize to a common hostname. An explicit No Container rule counts as assigned.

The toolbar shows the current container even when there is no request to reopen. Firefox can display an address before submitting it or after loading stops. **Waiting for Firefox…** means the tab is loading and UMAC has no confirmed request. **Connecting to** identifies a request UMAC has seen. When that same request finishes, the popup keeps your selections and preview. Firefox can dismiss the toolbar popup when another window takes focus.

If a page fails to load, open the toolbar to see Firefox’s error code and an explanation. For example, `NS_ERROR_NET_RESET` means the connection was reset. It does not identify which device closed it. For a failed GET, check the address and choose **Retry** to try again in the same tab and container. The destination stays in memory only for that tab. A successful page request clears its network warning and badge. Other tabs keep their own status.

Firefox can try a connection several times before reporting an error. UMAC waits for your click after that. It never switches away from a required proxy to make a retry succeed. A change to settings or Firefox assignments invalidates the retry. Forms, unknown request methods and requests stopped by UMAC’s protections cannot be retried from the popup.

Use the toolbar, a link menu or a tab menu while a page is connecting. Menu commands open a separate preview page. **Reopen once** offers permitted named containers and changes no rules. For a Firefox-assigned site it only offers the Firefox target. A limited container must already be the ordinary result. **Assign and reopen** previews the effective route, saves the chosen rule and re-evaluates the navigation. A broader rule can save while a stronger rule keeps the page elsewhere. An unchanged loaded winner stays open. A stalled winner is retried. A saved assignment can be undone through the toolbar until another settings change. A new assignment cannot reverse earlier network contact.

If a page was already loaded when UMAC started or updated, you can still use **Reopen once** and **Assign and reopen**. When the popup says **fresh GET**, reopening uses the displayed page URL, including its query and fragment. It sends no form body, so the resulting page may look different. If the address changes, review the updated destination before acting.

Only named identities appear as reopen targets. Edit a No Container assignment in settings. UMAC blocks reopening a known form POST. Open the intended container first if you need to submit a form there.

### Tabs after switching containers

**Site rules → Keep original tab when switching containers** is on by default, including after updating from 0.1.6. A page that opens in a different container gets an adjacent tab. The original keeps its history and unsaved edits. Middle-clicks stay in the background when Firefox opens them there. An empty starting tab is replaced, and links that stay in the same container work as usual.

Turn the checkbox off to close the original after a destination page opens. In either mode, downloads keep the original page. An explicit retry of a stalled request still replaces the stalled tab after the new page opens, so the old connection closes.

When you middle-click a bookmark, Firefox may briefly open a blank tab in No Container. If the site belongs in a different container, the extension closes this temporary tab as soon as the assigned tab starts navigating, without waiting for a server response. Foreground clicks move focus to the assigned tab, even if Firefox reports the initial selection late for a tab it created in the foreground. Background clicks leave you on the original page. If you switch away and select the temporary tab again, UMAC leaves it open. Neither checkbox controls this temporary tab.

**Site rules → Keep empty destination tabs open** controls the final blank tab after a download, blocked installation or failed navigation. It defaults to on for new installations and when loading older settings or backups. Turn it off to close unused blank destinations in the background. An active destination stays open and keeps focus either way. Firefox may leave it blank without showing an error. Both preferences are saved locally and included in backups.

Redirects still follow site rules. If GitHub opens in Work and no rule matches `release-assets.githubusercontent.com`, the redirect stays in Work with the limit off and uses No Container with it on. For an inline XPI, reopening the redirect can lose the user gesture Firefox requires for installation. Use **about:addons → gear → Check for Updates** to update the extension directly.

### Downloads and background requests since 0.1.6

Firefox can report a download without an associated tab. The extension leaves its existing cookie store intact and selects only a network route.

- A named store keeps its own network settings across redirects, including when a different container owns the destination.
- For **No Container**, each destination uses its Firefox assignment first, then its enabled local assignment. Inheritance needs a named source. An unmatched site or an explicit No Container route uses Firefox settings. An unrelated assignment or proxy no longer blocks add-on updates.
- Speculative connections, unknown stores and missing required profiles are still denied when intercepted. A normal click that starts as a page navigation follows the navigation rules above.

A default-store download routed via Work can send **default-store cookies through Work’s proxy**. Firefox can expose browser-owned requests only to the proxy listener. An HTTP proxy requiring Basic authentication may reject these requests because the extension cannot attach the login through the usual header event.

## Proxy profiles and backup

**Firefox settings** means the browser's normal route, which can include a default proxy or direct access. This is the route for a page opened in No Container. A missing profile or identity blocks its affected route. A page's own container determines its subresource proxy, including other assigned hosts. The extension never changes Firefox's global proxy, prediction or DNS preferences.

For a **required proxy**, UMAC checks the route Firefox reports against the container's profile. An unexpected browser proxy, a direct route or missing proxy information stops the request. Firefox handles connection attempts and reports timeouts or refusals. UMAC sends no reachability probes and never requests a fallback. If a site's service worker passes the same page back to Firefox, the original container choice stays in effect. A real redirect still follows the destination's rules.

| Proxy | Supported configuration and limits |
|---|---|
| SOCKS4a | Proxy-side resolution and optional user ID. No password. Classic SOCKS4 without remote DNS is unsuitable. |
| SOCKS5 | Remote resolution with no authentication or username and password. SOCKS5 alone does not encrypt these credentials. |
| HTTP | Anonymous or preemptive Basic on a verified proxy channel. **HTTP exposes Basic credentials in clear text to the network.** |
| HTTPS | Firefox validates TLS to the proxy. Basic credentials use the proxy-specific field. A missing or mismatched header blocks the request. |

Use only controlled proxies. Basic requires printable ASCII, with no colon in the username. Credentials are sent on the first attempt to the selected proxy. Proxy authentication challenges stop a protected request. An origin challenge never receives the proxy password. Two profiles can have the same endpoint. Reuse an ID to share the account, or clone a profile and enter credentials separately. Changing a profile affects every listed user. New requests use new connection isolation keys after settings changes. Established streams cannot be moved. **Close affected tabs and restart the disposable session if needed before claiming a route change.**

Settings and passwords live in Firefox's local extension storage without extra encryption. Anyone who can read that storage may read them. The extension sends browsing requests and configured authentication to the chosen network endpoints. The manifest declares browsing activity, website content and authentication information. There is no developer collection endpoint.

In **Backup & restore**, export local JSON and keep it private. It contains rules, endpoint details, identity metadata and profile links. It omits credentials, cookies and site data. Import validates the file, requires explicit mappings or creation for each identity, and previews replacement. Existing identities outside the mapping keep their own policies. Conflicting profile links are rejected. Imported authenticated profiles remain blocked until separately completed, even when IDs or names match previous entries. Settings commit together. Failed creation attempts roll back only new identities. Firefox identity creation and extension storage do not share a crash-atomic transaction.

## Share settings through Firefox Sync

Sync is optional and starts off on every installation. It shares site names, assignment and inheritance rules, containers, restrictions, proxy names and links, the default for new rules and both tab preferences. Firefox assignments continue to take priority locally. UMAC keeps proxy endpoints, credentials, Firefox IDs, cookies and sessions out of shared settings.

**Deleting a linked container on either computer automatically closes all its tabs on the other computer when the deletion arrives. Unsaved work is lost.** Firefox clears that container's site data and native assignments. Export settings on both computers before joining.

1. Use the same Mozilla account on both computers with **Add-ons** enabled in Firefox Sync. Update both copies of the extension to 0.2.0 or later.
2. On the first computer, open the extension's **Settings → Firefox Sync**. Check **Sync settings with Firefox**, select **Upload from this computer**, then **Preview changes**. Review the result and choose **Confirm and enable**.
3. Use **Sync Now** in Firefox on the first computer and then the second. On the second computer, open the same setup and preview **Merge both configurations**. Wait until you see the incoming configuration. Check container matches before confirming. Choose **Download to this computer** if you want to replace local shared settings instead.
4. Configure each proxy marked **Needs configuration** locally. Match profiles by unique name, ignoring case and surrounding spaces. A missing proxy blocks its routes until configured. Each computer keeps its own endpoint and login, including after a rename.

Firefox decides when changes arrive. A local save cannot confirm receipt. Return to **Firefox Sync** to resolve conflicts or retry a failed change. If a newer data format pauses sync, update the extension. Browsing continues with the last working settings. Turning the switch off stops this computer participating and keeps both copies.

Each setup replaces the private local recovery copy, which can include passwords. To recover, turn off sync here, then use **Backup & restore → Export pre-sync copy** and import that JSON. The export omits credentials. Enter them again after restoring. A settings backup cannot recover lost tabs, site data or Firefox assignments.

## Troubleshooting

| Symptom | Action |
|---|---|
| Toolbar shows an exclamation mark | Open the popup. Check permission access to all sites, container availability, profile selection, credentials and native assignments. |
| Proxy error or cached login warning | Verify the endpoint, protocol, remote DNS and, for TLS, the proxy certificate. Use a fresh lab profile to eliminate unrelated cached logins. Do not configure a direct fallback. |
| Old page is visible while loading | Check the popup's pending hostname and preview. If it changes, review the new destination before acting. Reopening does not transfer tab history or a form body. |
| No matching container after restore | Explicitly remap the rule, repair the profile selection or deliberately delete the rule after checking its impact. |
| Startup, attribution or listener failure | Stop protected browsing. Do not infer safety from a colored tab, terminal proxy error or missing HTTP log. Reproduce in the instrumented lab. |

## Signing and installation

For automatic updates, follow the [GitHub Releases setup](docs/github-releases.md). A new version tag on the current master commit starts verification, unlisted Mozilla signing, signed installation tests and publication. The release job adds the GitHub update URL before signing. After publication, GitHub Actions tests updates from the previous release in disposable Firefox profiles on Linux and Windows. From 0.1.6, unrelated assignments and proxy profiles no longer block downloads. An unavailable required proxy on a matching route can still prevent an update. See [earlier versions and signed file upgrades](docs/github-releases.md#previous-versions). Public releases are downloadable by anyone. The manual development build below has no update feed.

No signing credentials are included. After release review, build from the audited commit with the same stable ID `usable-multi-account-containers@goldrobot`, increasing the version for each new submission. Submit the reviewed package in the Mozilla Add-ons Developer Hub for **self-distribution** or use a secure signing environment configured with `WEB_EXT_API_KEY` and `WEB_EXT_API_SECRET`. Keep them outside version control and shell history.

```sh
npx --yes web-ext@10.10.0 sign --source-dir src --channel unlisted --artifacts-dir dist/signed
```

This command uploads the add-on to Mozilla. It has not been run. Verify the signed package, its version, signature and new SHA-256 separately. In a dedicated persistent Firefox Release profile, use the gear in `about:addons` and **Install Add-on From File** for the signed XPI. Complete the [Windows checks](docs/windows.md) before general use. This manual package does not discover GitHub releases on its own.

See Mozilla's [self-distribution instructions](https://extensionworkshop.com/documentation/publish/self-distribution/), [temporary installation guide](https://extensionworkshop.com/documentation/develop/temporary-installation-in-firefox/), [data declarations](https://extensionworkshop.com/documentation/develop/firefox-builtin-data-consent/) and [storage documentation](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/storage).

## Source and data

`src/routing.js` and `src/navigation.js` implement decisions and navigation state. `src/events.js`, `src/network.js` and the early listeners in `src/guard.js` handle browser channels. `src/background.js` serializes edits and performs tab changes. `src/settings.js` enforces local and backup formats. UI code is under `src/ui/`.
