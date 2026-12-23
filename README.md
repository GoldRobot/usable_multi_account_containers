# Usable Multi-Account Containers

**0.1.0 is an unsigned development build for isolated testing.** Firefox Release on Windows has not passed acceptance. Do not rely on this build to protect personal browsing, sensitive destinations or real proxy credentials. In particular, a WebExtension cannot intercept traffic that starts before Firefox activates its listeners. Private windows are excluded and unprotected.

This Firefox desktop extension uses native containers and their colored tab indicators. It provides assignment and inheritance rules, a local rule tester, two reopening commands and reusable per-container proxy profiles. No accounts, telemetry service, Sync, native helper, keyboard shortcuts or sidebar are required. The source was written independently. The [Mozilla extension](https://github.com/mozilla/multi-account-containers) and [Containers with Transitions](https://github.com/blackhole89/multi-account-containers/tree/improvement) are behavioral references.

- [Test results, limitations and release gates](docs/acceptance.md)
- [Firefox and network lab](docs/lab.md)
- [Windows test procedure](docs/windows.md)
- [Sign tagged releases and update Firefox on Linux and Windows from GitHub](docs/github-releases.md)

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

## Try it in a disposable profile

1. Make a separate Firefox test profile using `about:profiles`. Disable other container managers there. Keep your everyday profile closed during controlled network tests.
2. Open `about:debugging#/runtime/this-firefox`, choose **Load Temporary Add-on**, and select `src/manifest.json` or the unsigned XPI. This installation disappears on restart. Do not disable Firefox signature enforcement.
3. Open **Settings** and expand **Review Firefox site associations** if available. Firefox keeps these assignments even when Firefox Multi-Account Containers is disabled. The extension reads them without changing them. Check the winning container’s proxy before using a site. You do not need to turn on browser-managed switching or migrate the entries.
4. In **Containers**, select an existing identity or create one. **Appearance** updates the native name, icon and color. **Routing** controls the limit and network route. There is no operation to delete an existing Firefox identity or clear its site data.
5. Under **Site rules** add assignments or global inheritance entries. Enter a bare host. New rules and **Assign and reopen** default to **Domain and subdomains**. IP addresses and single labels use **Exact host**. Editing an existing rule preserves its match mode. Search, filter and select rows to edit, enable, disable or delete them in bulk. Review the confirmation before deleting a rule.
6. Use **Rule tester** before navigating. It runs the same decision code in memory and shows the winning rule, candidate routes, network consequences and permitted one-time choices. It makes no destination requests.

## How routing works

From 0.1.3, a Firefox site assignment wins over every local rule. The priority between local assignments and inheritance depends on how the site opens. Firefox and local assignments stay separate. Removing a Firefox entry restores the saved local behavior immediately. If the assigned container or its required proxy is unavailable, the route stays blocked. Use **Rule tester** to see which rule wins.

Within each list, exact rules win, followed by the matching domain with the most labels. Disabled entries are ignored. Case, one final DNS dot and Unicode equivalents normalize to a common hostname. An explicit **No Container** rule counts as assigned. For example, an exact login exception beats a domain rule for its parent, while a child of that login host still follows the domain rule.

| Initial action | Decision |
|---|---|
| Link, page-created tab or redirect | Follow the assignment first. An unassigned destination on the inheritance list keeps its named source container. If both hosts are unassigned and share a registrable site, keep the actual source. Other unassigned links go to No Container. |
| Address bar | After Firefox assignments, a matching inheritance rule keeps the current named container. Otherwise follow the local assignment. If neither applies, open in No Container. This applies to both limited and unlimited containers. |
| Known independent launch | Use the assignment or No Container. |
| Unclear source or action | Enumerate plausible routes. When they disagree, hold the request and ask once. No choice is preselected. Cancel leaves the rules unchanged. |

Each redirect starts from the previous effective hop. The assignment on the source never determines its actual container. Firefox reports typing after the first request needs a route. The extension applies the address-bar policy to a top-level GET with no initiating page or opener in a known web tab or on Firefox’s built-in new tab or home page. Other actions with the same early signals, such as a bookmark, can follow this policy too. An unidentified blank tab can still prompt when routes disagree.

For example, if you type a site in Work and it has both inheritance and a local Personal assignment, you stay in Work. Clicking a link to it or typing in No Container opens it in Personal. A Firefox site assignment overrides both rules.

Use the toolbar, a link menu or a tab menu while a page is connecting. Menu commands open a separate preview page. **Reopen once** offers permitted named containers and changes no rules. For a Firefox-assigned site it only offers the Firefox target. A limited container must already be the ordinary result. **Assign and reopen** previews the effective route, saves the chosen rule and re-evaluates the navigation. A broader rule can save while a stronger rule keeps the page elsewhere. An unchanged loaded winner stays open. A stalled winner is retried. A saved assignment can be undone through the toolbar until another settings change. A new assignment cannot reverse earlier network contact.

Only named identities appear as reopen targets. Edit a No Container assignment in settings. If a form cannot be transferred, open the target container first and resubmit there. Requests whose original method is unknown, including some tabs opened before installation, cannot be replayed safely.

## Proxy profiles and backup

**Firefox settings** means the browser's normal route, which can include a default proxy or direct access. This is always the route for No Container. A missing profile or identity blocks its affected route. A page's own container determines its subresource proxy, including other assigned hosts. The extension never changes Firefox's global proxy, prediction or DNS preferences.

| Proxy | Supported configuration and limits |
|---|---|
| SOCKS4a | Proxy-side resolution and optional user ID. No password. Classic SOCKS4 without remote DNS is unsuitable. |
| SOCKS5 | Remote resolution with no authentication or username and password. SOCKS5 alone does not encrypt these credentials. |
| HTTP | Anonymous or preemptive Basic on a verified proxy channel. **HTTP exposes Basic credentials in clear text to the network.** |
| HTTPS | Firefox validates TLS to the proxy. Basic credentials use the proxy-specific field. A missing or mismatched header blocks the request. |

Use only controlled proxies. Basic requires printable ASCII, with no colon in the username. Credentials are sent on the first attempt to the selected proxy. Proxy authentication challenges stop a protected request. An origin challenge never receives the proxy password. Two profiles can have the same endpoint. Reuse an ID to share the account, or clone a profile and enter credentials separately. Changing a profile affects every listed user. New requests use new connection isolation keys after settings changes. Established streams cannot be moved. **Close affected tabs and restart the disposable session if needed before claiming a route change.**

Settings and passwords live in Firefox's local extension storage without extra encryption. Anyone who can read that storage may read them. The extension sends browsing requests and configured authentication to the chosen network endpoints. The manifest declares browsing activity, website content and authentication information. There is no developer collection endpoint.

In **Backup & restore**, export local JSON and keep it private. It contains rules, endpoint details, identity metadata and profile links. It omits credentials, cookies and site data. Import validates the file, requires explicit mappings or creation for each identity, and previews replacement. Existing identities outside the mapping keep their own policies. Conflicting profile links are rejected. Imported authenticated profiles remain blocked until separately completed, even when IDs or names match previous entries. Settings commit together. Failed creation attempts roll back only new identities. Firefox identity creation and extension storage do not share a crash-atomic transaction.

## Troubleshooting

| Symptom | Action |
|---|---|
| Toolbar shows an exclamation mark | Open the popup. Check permission access to all sites, container availability, profile selection, credentials and native assignments. |
| Proxy error or cached login warning | Verify the endpoint, protocol, remote DNS and, for TLS, the proxy certificate. Use a fresh lab profile to eliminate unrelated cached logins. Do not configure a direct fallback. |
| Old page is visible while loading | Check the popup's pending hostname and preview. If it changes, review the new destination before acting. Reopening does not transfer tab history or a form body. |
| No matching container after restore | Explicitly remap the rule, repair the profile selection or deliberately delete the rule after checking its impact. |
| Startup, attribution or listener failure | Stop protected browsing. Do not infer safety from a colored tab, terminal proxy error or missing HTTP log. Reproduce in the instrumented lab. |

## Signing and installation

For automatic updates, follow the [GitHub Releases setup](docs/github-releases.md). A new version tag on the current master commit starts verification, unlisted Mozilla signing, signed installation tests and publication. The release job adds the GitHub update URL before signing. After publication, GitHub Actions tests updates from the previous release in disposable Firefox profiles on Linux and Windows. **An enabled local site assignment or a configured container proxy can block automatic downloads.** See the [test results and signed file upgrade instructions](docs/github-releases.md#known-update-limitation-in-011-and-012). Public releases are downloadable by anyone. The manual development build below has no update feed.

No signing credentials are included. After release review, build from the audited commit with the same stable ID `usable-multi-account-containers@goldrobot`, increasing the version for each new submission. Submit the reviewed package in the Mozilla Add-ons Developer Hub for **self-distribution** or use a secure signing environment configured with `WEB_EXT_API_KEY` and `WEB_EXT_API_SECRET`. Keep them outside version control and shell history.

```sh
npx --yes web-ext@10.10.0 sign --source-dir src --channel unlisted --artifacts-dir dist/signed
```

This command uploads the add-on to Mozilla. It has not been run. Verify the signed package, its version, signature and new SHA-256 separately. In a dedicated persistent Firefox Release profile, use the gear in `about:addons` and **Install Add-on From File** for the signed XPI. Complete the [Windows checks](docs/windows.md) before general use. This manual package does not discover GitHub releases on its own.

See Mozilla's [self-distribution instructions](https://extensionworkshop.com/documentation/publish/self-distribution/), [temporary installation guide](https://extensionworkshop.com/documentation/develop/temporary-installation-in-firefox/), [data declarations](https://extensionworkshop.com/documentation/develop/firefox-builtin-data-consent/) and [storage documentation](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/storage).

## Source and data

`src/routing.js` and `src/navigation.js` implement decisions and navigation state. `src/events.js`, `src/network.js` and the early listeners in `src/guard.js` handle browser channels. `src/background.js` serializes edits and performs tab changes. `src/settings.js` enforces local and backup formats. UI code is under `src/ui/`.

`src/suffixes.js` contains ICANN and private rules derived from the [Public Suffix List](https://publicsuffix.org/list/public_suffix_list.dat), version 2026-12-22, upstream commit `fe28800c4579a7f3e65de62170b99e847a0c4f8e`. It retains the [MPL 2.0](https://mozilla.org/MPL/2.0/) notice. To refresh, obtain the list from that URL, run `node tools/psl.mjs path/to/public_suffix_list.dat`, review the diff, rerun tests and rebuild. The shipped code does not fetch list updates.
