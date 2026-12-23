# Switching containers

A **source** is the original page. A **destination** is the final tab created by the extension for a different container. An unused blank tab opened by Firefox on middle-click can be an intermediate placeholder.

## TAB-001 Safe transfer

Let ordinary same-container navigation proceed. For a cross-container GET, cancel the wrong-store request and start an adjacent destination in the intended store. Never transform a form submission or an unknown method into a GET. A failed transfer must leave the source available.

**Given** a form submits across containers, **when** the request would have to move, **then** cancel it without replaying the body or opening an automatic tab.

Checks · [A cross-container POST](../tests/network.test.js) · [Form methods are never converted](../tests/navigation.test.js) · [A failed blank tab](../tests/background.test.js)

## TAB-002 Original page and focus

**Keep original tab when switching containers** defaults to on. Preserve the source's history and unsaved edits. When off, retire a populated source only after a matching response and displayed destination URL, in either order. An empty starting tab or an explicit retry of a stalled page can be replaced on success. A link-menu command always preserves the linking page. Respect background clicks and subsequent user navigation.

**Given** the preference is off, **when** an attachment returns a response but no destination document appears, **then** leave the original page and its Back history intact.

Checks · [Switch only after a response](../tests/transfers.test.js) · [Do not steal focus](../tests/transfers.test.js) · [Link and tab menus](../tests/background.test.js) · [probe](../tests/browser/release_clicks.py)

## TAB-003 Empty destination

**Keep empty destination tabs open** defaults to on independently of the original-tab setting. Keep the final blank destination in the background even after a successful download or rejected installation. Remove an unused background middle-click placeholder so only one destination remains. With the option off, clean up a completed blank destination only after a delayed recheck of ownership, window, focus, load state and URL. Leave a reused or active tab alone.

**Given** a named GitHub tab, both extension lists empty and the default settings, **when** a left or middle click redirects an XPI into No Container and no page appears, **then** the GitHub page stays active and one blank destination remains. Firefox may show no error.

Checks · [Empty destination preference](../tests/transfers.test.js) · [Delayed cleanup](../tests/transfers.test.js) · [probe](../tests/browser/release_clicks.py) · [click_downloads](../tests/browser/downloads.py)

A response or a blank tab cannot confirm a saved file or a successful XPI installation. Keep Firefox's own permission checks intact. [Download correlation](../docs/NiceToHave.md) remains an idea. There is no requirement to collect tab history or add the downloads permission.
