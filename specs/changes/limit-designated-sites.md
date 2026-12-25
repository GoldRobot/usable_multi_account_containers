# Keep unmatched destinations in an unrestricted container

**Status** · Verified on Linux and Windows on 2026-12-25

**Requirements** · [ROUTE-003](../routing.md#route-003-automatic-priority), [ROUTE-004](../routing.md#route-004-sources-and-redirects), [ROUTE-005](../routing.md#route-005-explicit-commands) and [NET-001](../network.md#net-001-route-and-isolation)

## Owner decision

In 0.2.7 an unassigned link leaves Work even with **Limit to designated sites** unchecked. The switch only restricts **Reopen once**. Use that same switch for automatic routing after Firefox, inheritance and local assignments have been checked. Apply it consistently to links, typed or pasted addresses, new tabs, popups and redirects.

Keep the existing per-container setting, including the unchecked default, saved choices, backups and Firefox Sync. After updating, unchecked containers keep unmatched destinations with their cookies and network profile. To restore the old automatic behavior, check the limit in that container. This also restricts **Reopen once** as before. No new permissions or migration.

## Acceptance examples

| Given | When | Then |
| --- | --- | --- |
| Work with the limit off | Click an unassigned link to another site or type its URL | Stay in Work and use its network profile from the first request. |
| Work with the limit on | Open the same link | Open in No Container using Firefox network settings. |
| Work with either setting | A local rule assigns the site to Personal or explicitly to No Container | Follow that assignment unless Firefox or inheritance takes precedence. |
| A known Work opener or redirect from Work | The new destination has no matching rule | Use Work's limit. An unrelated tab in No Container gets no such source. |
| Work with the limit off and a missing required proxy | Open an unmatched link | Block the request without switching containers or trying a direct connection. |

## Plan and verification

1. Reproduce the mismatch in the executable priority table, route decisions and request controller. Cover both switch states, opener identity, redirects, explicit exceptions and a missing proxy.
2. Change the shared automatic decision and its explanation. Keep manual commands, private window exclusion, downloads without tabs and proxy checks unchanged. Update the editor, user guide and Windows checklist.
3. Exercise real link clicks and typed addresses in disposable Firefox profiles on Linux and Windows. Check container IDs and observed network endpoints. Keep the existing download and tab transfer checks by explicitly configuring the intended routing.

## Results

The original 290 Node tests passed on 0.2.7. Before changing the router, the new link, tab, address and priority examples failed. After the change, `npm test` passed all 298 checks. The [Linux and Windows spec checks](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51670526918) also passed the Python browser harness and release tests. Local `npm run lint` and `python3 tools/build.py` passed.

The [first Firefox run](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51670526856) stopped before clicking the test XPI. Release 0.1.7 had moved off the first page of the GitHub release list. The [click trial](../../tests/browser/release_clicks.py) now opens the selected release page directly. It still clicks the actual asset and checks both requests, focus, history, unsaved text and the remaining tabs. See the [verification branch runs](https://github.com/GoldRobot/usable_multi_account_containers/actions/workflows/firefox-release.yml?query=branch%3Averify%2Flimit-designated-sites) for the browser results. Branch runs do not sign or publish.

The [address trial](../../tests/browser/address.py) now checks the same starting page before and after unchecking the limit. On Firefox 162.0.2, [Ubuntu](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51671716610/job/159725470177) and [Windows](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51671716610/job/159725469794) matched all 24 expected requests and container IDs. The unassigned links used Firefox's default proxy with the limit on and Work's proxy with it off. A real redirect and the next typed address also used Work's proxy.

The Windows job reported a separate WebDriver failure creating a tab during the SOCKS4a account test. [Linux](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51670899480/job/159722732320) previously reported the same error. The account trial now creates both blank tabs before navigation. The server still requires both authenticated requests to arrive before it responds to either one.

### Final verification

[Spec checks](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51672690230) and [Firefox verification](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51672690259) passed on [fa1f2b0](https://github.com/GoldRobot/usable_multi_account_containers/commit/fa1f2b04ba9df094afdd1c464c02edb898a5ff4d). In Firefox 162.0.2 on Ubuntu 24.04 and Windows Server 2025, the test observed all 24 expected requests and container IDs. Both same-tab and new-tab links used Work's proxy with the limit off and Firefox's default proxy with it on. The concurrent account checks also passed.

Windows timed out waiting for a tab after [removing a Firefox assignment](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51672690259/job/159728693713) and then during [an assigned redirect](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51672690259/job/159731503382). The 24 routing cases passed on each attempt. The [third Windows run](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51672690259/job/159734458830) passed on the same commit with unchanged assertions and timeouts. The cause of the two timeouts remains unconfirmed. These branch checks cover the unsigned candidate. Signed installation and automatic updates belong to [release verification](../releases.md).
