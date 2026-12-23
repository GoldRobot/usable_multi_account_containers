# NiceToHave

- [ ] **Close an empty destination tab only after confirming a download started.** Limit this to temporary tabs the extension created during a container switch. Keep the tab if the user activates or reuses it, a page opens, the download fails, Firefox rejects an XPI, or the evidence is inconclusive.

  Firefox's [DownloadItem](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/downloads/DownloadItem) lacks the originating tab and request IDs. Investigate matching the URL and redirect chain, cookie store and start time. Check for actual progress or completion. A response, a blank tab or a timer alone cannot establish that the download started. Keep the tab on an ambiguous match, including simultaneous downloads of the same URL.

  Use short-lived, in-memory state for pending transfers only. Discard it on completion, reuse, closure or timeout. Avoid browsing history, persistent URLs and periodic scans. Evaluate the extra `downloads` permission before implementing this. Test both mouse buttons on Linux and Windows, including slow downloads, canceled prompts, redirects and failed installations.
