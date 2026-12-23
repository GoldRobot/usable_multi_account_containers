# Share extension settings between Linux and Windows

**Status** · Approved on 24 December 2026. Implemented for 0.2.0. See the [implementation plan and baseline](firefox-settings-sync-plan.md) and [current requirements and tests](../sync.md).

**Requirements** · SYNC-001 through SYNC-007 extend [SET-001 through SET-004](../settings.md), [ROUTE-002 and ROUTE-003](../routing.md#route-002-firefox-assignments) and [NET-001 and NET-002](../network.md#net-001-route-and-isolation).

**Owner decisions** · Use one switch for two-way sync. Keep proxy contents local. Ask about conflicts. Freeze edits on a format mismatch. **Deleting a linked container on either device closes its tabs on the other device immediately when the deletion arrives, even if unsaved work is lost.**

## Problem and scope

Today a change on the laptop requires a manual [backup and restore](../../README.md#proxy-profiles-and-backup) on the PC. The two profiles can use different Firefox identifiers and different proxy servers for the same work.

**Given** both computers have joined sync and use different local proxies named **Office**, **when** the laptop assigns `example.org` to **Work** and links **Work** to **Office**, **then** the PC opens the site in its own Work container through its own Office proxy after receiving the changes. A Firefox site assignment on the PC still wins.

### SYNC-001 · One switch per installation

Offer **Sync settings with Firefox** in Settings. Default it off on fresh installation and upgrade. Use the same Mozilla account with Add-ons sync enabled on both desktops. No additional service or browser profile sharing is needed. Changes arrive on Firefox's sync schedule. Display local status and outstanding problems. A successful local write alone cannot confirm delivery to the other computer.

| Share automatically | Keep on each computer |
| --- | --- |
| Assignment and inheritance rules, including match mode and enabled state | Firefox's own site assignments, which keep priority |
| Container UUID, name, icon, color, restrictions and proxy name link | Local Firefox IDs and mappings, tabs, cookies, logins and site data |
| Unique proxy names and explicit name changes | Host, port, protocol, DNS, authentication mode, credentials and local profile IDs |
| Both [tab preferences](../tabs.md) | The sync switch, local recovery copies and device-specific sync state |

Build the shared data from an explicit list of allowed fields. The existing JSON export includes proxy details and cannot serve as the sync payload. Explain that rule hostnames and names will leave this device. Exclude private windows. Turning sync off stops extension uploads and application of incoming changes on this computer. Keep local settings and shared data intact.

### SYNC-002 · First connection

Before enabling, show both sides, proposed container matches, conflicts, pending proxy setup and the effects of replacement. Explain automatic deletion and possible loss of unsaved work. Save a private local recovery copy before applying the choice. Cancellation leaves both sides unchanged.

| Choice | Effect |
| --- | --- |
| **Merge** (recommended) | Combine independent changes and ask about conflicts. |
| **Download** | Replace the local shared settings with the reviewed incoming configuration. Keep local proxy contents. |
| **Upload** | Replace the shared settings with this computer's reviewed configuration. Other participating devices receive the replacement. |

An empty sync cache cannot establish that the account is empty. Offer explicit first setup. Reconcile unseen edits when they arrive. Show removals in a replacement preview and leave unrelated Firefox containers alone. Revisit setup after opting out.

### SYNC-003 · Identify and rename containers

Use Firefox's [cookieStoreId](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/contextualIdentities/ContextualIdentity) to address each local container. Store a persistent mapping from a shared UUID to that local ID. Match by name initially when the match is unique on both sides and show it in the preview. Require an explicit selection for duplicates or ambiguity. Create an absent container when appropriate. Keep **No Container** as a special target.

After pairing, update name, icon and color in place by UUID, including changes made through Firefox. Preserve rule links, tabs and local site data on rename. A newly created container reusing an old name gets a fresh UUID. Never redirect a stale edit or deletion to it. Leave Firefox's own assignments out of the protocol.

### SYNC-004 · Automatic deletion

An explicit deletion of a linked container propagates in either direction. On receipt of a valid, unambiguous deletion, immediately close **all tabs belonging to that mapped container across windows**, then remove it through Firefox. Do not wait for tabs to close naturally or ask for another confirmation. Unsaved work may be lost. Firefox also clears that container's local site data and drops native site assignments bound to it. Neither travels through sync.

Recheck the mapping before acting. If this is the last tab in the last window, open a neutral blank tab first. If Firefox prevents closure, removal fails or the mapping is uncertain, show the pending deletion and retry safely. Do not remove any other container. A concurrent edit goes through SYNC-006 first. Preserve a deletion record so replay, restart or an offline peer cannot resurrect the container. A UMAC rule still pointing to the deleted UUID keeps its missing-target block until deliberately changed. Leave local proxy contents intact.

Require an explicit deletion record from a linked device. [Manual restore](../settings.md#set-004-safe-restore), sign-out, missing sync data and disabling sync must never trigger it.

### SYNC-005 · Proxy names are the shared keys

Use the trimmed, case-insensitive name as the unique profile key, preserving display spelling. Resolve each link to the matching local profile. Different contents under the same name are expected. Never replace local connection details with values received through sync.

- If **Office** is missing, create an editable **Office** placeholder with invalid address and port `0.0.0.0:0`. Show **Needs configuration** on the profile and affected containers. Keep an explicit unconfigured state separate from valid endpoints. Ordinary profile validation must still reject port zero.
- Block intercepted traffic requiring that profile, including downloads, before trying the placeholder. No direct connection, alternate proxy or destination DNS lookup is allowed as a fallback. Only a valid local configuration can activate the route.
- Send both the old and new names for a rename. Rename the corresponding local profile and update all links together. Preserve each machine's own contents, including credentials. A collision, competing rename or uncertain match requires resolution. Never combine credentials.
- A removed shared name must not erase a local proxy's contents. Keep a required but unresolved route blocked. A deliberate selection of **No proxy** remains distinct from a missing profile.

### SYNC-006 · Offline changes and conflicts

Allow normal local edits offline while the known format is compatible. Keep outstanding changes across restart. Compare incoming and local edits with their last common state. Merge independent edits automatically and accept identical changes once. Compare site rules by list, normalized host and match mode, including conflicting additions made independently. Handle renames and edits to existing rules without silently creating duplicates.

When the two computers disagree about the same setting, show both versions and let the user choose. Include edit versus delete, competing targets, and proxy name collisions. Preserve both proposals until resolved. Do not execute a contested deletion, silently choose by timestamp or remove a required proxy. Continue to apply unrelated changes. Propagate the chosen resolution without prompting again on replay.

[Firefox storage.sync](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/storage/sync) can replace an unsent local value for the same key. Keep a local copy of pending edits until reconciled. Validate complete changes before applying them. Incomplete data, invalid records, interrupted writes or quota errors must preserve the last working configuration, report the problem and allow recovery. Do not echo changes applied by sync back as new edits.

### SYNC-007 · Incompatible formats

Version the shared format independently from the extension and the local settings. Different extension versions can continue syncing when their shared format is compatible.

When this installation detects an incompatible format, **pause both directions and make UMAC configuration read-only**. Display the reason and the action needed to resume. Keep browsing with the last valid local settings. Reject changes from every extension entry point, including popup assignment, menus, undo, proxy editing, restore and stale settings pages. Keep status, export and the local opt-out available. Do not overwrite newer records or apply pending deletions.

Firefox can still change its own containers and assignments. Respect native priority and missing-target protections locally during the pause. Recheck compatibility on startup, update and incoming format changes. Resume automatically once compatible, validating incoming changes and reconciling earlier pending edits and external changes. Keep incompatible data isolated so an older installation that was offline cannot overwrite it.

## Acceptance examples

| ID | Given | When | Then | Planned check |
| --- | --- | --- | --- | --- |
| SYNC-001 | Fresh install or upgrade from 0.1.9 | Edit a rule before enabling sync | No data is published. Both retention choices survive. | Storage and upgrade tests |
| SYNC-001 | Different local proxy logins and Firefox assignments | Inspect every outgoing record after a change | Only allowed fields leave the profile. Local Firefox priority is unchanged. | Payload inspection and Firefox priority trial |
| SYNC-002 | Two populated profiles | Preview, cancel, then exercise each first connection mode | Cancellation changes nothing. Each mode applies only reviewed changes and keeps local proxy details. | Two-profile setup trial |
| SYNC-003 | Work has different local IDs | Rename Work on either device and restart | Both names update. The original local IDs, rules and cookies remain. Duplicate names require mapping. | Firefox identity trial |
| SYNC-004 | Work has tabs in two windows, a native assignment and a test cookie | Delete Work remotely and replay after recreating its name | Old Work tabs close automatically. Old Work data and assignment disappear. Other tabs and the new Work survive. | Disposable Firefox deletion trial |
| SYNC-005 | Work requires missing Office | Open a page and start a download, then configure Office | Both fail without destination traffic until configured. Only the local proxy receives subsequent requests. | Controlled network lab |
| SYNC-005 | Office points at different servers | Rename it twice while the other device is offline | Both links converge on the final name. Each server and login stays local. A collision prompts. | Rename and replay tests |
| SYNC-006 | Both computers edit offline | Make independent edits and assign the same site differently | Both independent edits survive. One explicit choice resolves the disputed site on both computers. | Two-way delivery in both orders |
| SYNC-006 | An offline peer edited Work | Receive a deletion, then replay an incomplete update | Resolve the conflict before closure. Missing data cannot delete anything. | Conflict and fault tests |
| SYNC-007 | One computer receives a newer unsupported format | Try edits, restart, then install a compatible version | No edits, uploads or incoming changes while paused. Routing continues. Sync resumes safely. | Mixed-version Firefox trial |

## Plan and tasks

- [x] Approve the change record, then plan the data format, recovery and tests. Check Firefox permissions and disclosure requirements. Keep the existing add-on ID.
- [x] Write failing tests first. Cover offline delivery, duplicate events, deletion, quotas, proxy isolation and all settings entry points. Use synthetic data and separate disposable profiles.
- [x] Implement after approval. Update settings, routing, network, backup and user documentation together. A local backup must not enroll a new device in sync or export credentials.
- [x] Automate Linux and Windows verification in the [Firefox sync checks](https://github.com/GoldRobot/usable_multi_account_containers/actions/workflows/firefox-sync.yml) and [signed release checks](https://github.com/GoldRobot/usable_multi_account_containers/actions/workflows/firefox-release.yml). Two Firefox profiles exchange generated storage keys through the harness. Live account delivery and timing remain outside CI.

## Results and recovery

**Exploratory evidence** · With signed 0.1.9 on Linux Firefox 162.0.2, two fresh profiles created Lab Work and Lab Personal in opposite orders. Lab Work received `firefox-container-6` and `firefox-container-7`. Renaming preserved each ID. Firefox removed a test site assignment during container removal but left a test tab open. In a separate trial, closing the tab before removal cleared the target cookie and assignment while preserving the other container's tab and cookie.

**Recovery** · Disable sync locally before restoring settings. Export the pre-sync copy from Backup & restore. Re-enter proxy credentials. A settings copy cannot recover closed tabs, unsaved work, cookies or deleted Firefox assignments.
