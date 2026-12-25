# Switching containers

A **source** is the original page. A **destination** is the final tab created by the extension for a different container. An unused blank tab opened by Firefox on middle-click can be an intermediate placeholder.

## TAB-001 Safe transfer

Let ordinary same-container navigation proceed. For a cross-container GET, cancel the wrong-store request and start an adjacent destination in the intended store. Never automatically convert a form submission or an unknown method to GET. Only an [explicit command](routing.md#route-005-explicit-commands) can start a fresh GET from a completed page whose request UMAC missed. Known POSTs stay blocked. A failed transfer must leave the source available.

**Given** a form submits across containers, **when** the request would have to move, **then** cancel it without replaying the body or opening an automatic tab.

Checks · [A cross-container POST](../tests/network.test.js) · [Form methods are never converted](../tests/navigation.test.js) · [A failed blank tab](../tests/background.test.js) · [TAB-001 live requests](../tests/network.test.js)

## TAB-002 Original page and focus

**Keep original tab when switching containers** defaults to on. Preserve the source's history and unsaved edits. When off, retire a populated source only after a matching response and displayed destination URL, in either order. An empty starting tab or an explicit retry of a stalled page can be replaced on success. A link-menu command always preserves the linking page. Respect background clicks and subsequent user navigation.

**Given** the preference is off, **when** an attachment returns a response but no destination document appears, **then** leave the original page and its Back history intact.

Checks · [Switch only after a response](../tests/transfers.test.js) · [Do not steal focus](../tests/transfers.test.js) · [Link and tab menus](../tests/background.test.js) · [probe](../tests/browser/release_clicks.py)

## TAB-003 Empty destination

**Keep empty destination tabs open** defaults to on independently of the original-tab setting. The checkbox governs the final blank tab after a download, blocked installation or failed navigation. An active destination stays open and keeps focus in both modes. With the option off, remove only an untouched background destination that is still complete and blank after a delayed check. Respect user selection, moves and reuse.

**Given** a limited GitHub container, both extension lists empty and both tab preferences on, **when** a left or middle click redirects an XPI into No Container and no page appears, **then** the GitHub page stays active and one blank destination remains. Firefox may show no error.

Checks · [Empty destination preference](../tests/transfers.test.js) · [TAB-003 keeps an active blank](../tests/transfers.test.js) · [Delayed cleanup](../tests/transfers.test.js) · [probe](../tests/browser/release_clicks.py) · [click_downloads](../tests/browser/downloads.py)

A response or a blank tab cannot confirm a saved file or a successful XPI installation. Keep Firefox's own permission checks intact. [Download correlation](../docs/NiceToHave.md) remains an idea. There is no requirement to collect tab history or add the downloads permission.

## TAB-004 Early replacement of temporary tabs

For a fresh blank tab that needs a different container on its first automatic GET, cancel the wrong-store request. Once Firefox accepts the navigation in the correct window and container, move foreground focus to the destination and close the temporary tab before the server replies. Preserve background focus. The two retention preferences do not control this placeholder.

**Given** an empty Work tab, a Firefox assignment to Personal and no local rules, **when** a toolbar middle-click opens a temporary tab and the server withholds its response, **then** Work stays open, Personal starts loading and the temporary tab closes while the response is still held.

Never infer eligibility from a blank URL alone. Preserve the tab if setup fails or the user moves, pins, reselects or reuses it. Use TAB-002 for existing tabs. See the [change record](changes/temporary-tab-handoff.md) for the full acceptance cases.

**Given** Firefox reported a new blank tab as active at creation, **when** its first activation arrives in the same window after the GET with no intervening focus change, **then** continue the ordinary foreground handoff. Preserve the source if the user switched away and returned, or if the late activation lacks that evidence.

Checks · [TAB-004 requires a fresh](../tests/transfers.test.js) · [TAB-004 delayed first activation](../tests/background.test.js) · [TAB-004 protects a reselected](../tests/background.test.js) · [trial](../tests/browser/bookmark_handoff.py)
