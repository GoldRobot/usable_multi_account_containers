# NiceToHave

- [ ] **Close an empty destination tab only after confirming a download started.** Limit this to temporary tabs the extension created during a container switch. Keep the tab if the user activates or reuses it, a page opens, the download fails, Firefox rejects an XPI, or the evidence is inconclusive.

  Firefox's [DownloadItem](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/downloads/DownloadItem) lacks the originating tab and request IDs. Investigate matching the URL and redirect chain, cookie store and start time. Check for actual progress or completion. A response, a blank tab or a timer alone cannot establish that the download started. Keep the tab on an ambiguous match, including simultaneous downloads of the same URL.

  Use short-lived, in-memory state for pending transfers only. Discard it on completion, reuse, closure or timeout. Avoid browsing history, persistent URLs and periodic scans. Evaluate the extra `downloads` permission before implementing this. Test both mouse buttons on Linux and Windows, including slow downloads, canceled prompts, redirects and failed installations.

- [ ] **Optional switch for UMAC routing** (IMPORT-005). Deferred from the [Firefox assignment import plan](../specs/changes/import-firefox-assignments.md).

  **Use Firefox assignments in UMAC** would start on, including after an upgrade. Keep this preference local to each installation, outside the shared configuration. Turning it off would leave all native entries visible for comparison and import. Turning it on would immediately restore priority for the current Firefox entries. Neither action would change Firefox preferences or write an assignment.

  | Switch | Automatic routing inside UMAC |
  | --- | --- |
  | On | Firefox assignment → applicable inheritance → UMAC assignment → No Container |
  | Off | Applicable inheritance → UMAC assignment → No Container |

  Keep the full list for display and use the selected policy in the [routing decision](../src/routing.js), Rule Tester, popup, menus, redirects, explicit actions and [default-store download proxy selection](../src/events.js). A named download retains its actual store's proxy. Preserve container restrictions and missing-proxy blocks. Show when ignoring a rule would change a proxy route. Never present an ignored Firefox entry as the winner. Invalidate stale previews when the switch changes.

  **Limit** · Only UMAC's decisions change. Firefox can independently switch tabs when [browser-driven switching](https://bugzilla.mozilla.org/show_bug.cgi?id=2099699#c10) is enabled. Other extensions can also enforce assignments. UMAC cannot guarantee browser-wide suppression. Avoid repeated tab reopening when another component controls routing.

  **Given** Firefox assigns a site to Work and UMAC assigns it to Personal without inheritance, **when** the switch is off, **then** UMAC selects Personal and the Firefox record remains visible. Turning it back on selects Work without restoring a backup.

  Verify on Linux and Windows with conflicting Firefox and UMAC assignments. Disable Firefox Multi-Account Containers and browser-driven switching, toggle the option, check the selected tab and proxy, and restart. Confirm the local preference persists and native assignments remain unchanged. Repeat with browser-driven switching enabled to document its effect.
