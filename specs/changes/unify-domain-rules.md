# Strip the leading www label from new domain assignments and review redundant rules

**Status** · Implemented and verified on Ubuntu and Windows after approval on 2026-12-25. [Implementation and verification plan](unify-domain-rules-plan.md).

**Owner decision** · 2026-12-25. Select B and D. Always drop one leading `www.` when creating a UMAC **Domain and subdomains** assignment. Show the change while typing. There is no opt-out for that mode. On request, review **all** redundant UMAC subdomain assignments to the same container, including hosts without `www.`. Never remove a rule automatically.

**Requirements** · [SET-006 and SET-007](../settings.md#set-006-new-domain-assignments). Preserve [SET-001 and SET-005](../settings.md), [host matching and priority](../routing.md), [Firefox assignments and Rule Tester](../firefox-import.md) and [sync](../sync.md).

## SET-006 · B · Show the hostname that will be saved

In **Settings → Site rules → Assignments → Add rule** and **Assign and reopen**, always strip one leading `www.` from a new **Domain and subdomains** assignment. Apply the same rule to typed, pasted and prefilled hostnames. No checkbox, separate action or extra confirmation.

**Example** · The user types `www.example.com`. Keep that text editable. Directly below the field, show ~~www.~~**example.com** with the removed prefix in muted grey and struck through. Show **Will save example.com and all its subdomains**. Only `example.com` is stored. The rule also covers `mail.example.com`, which may then use a different container and proxy.

- Update the preview as the hostname or mode changes. Preserve caret position, selection and ordinary editing. Use readable contrast in both themes and associate the saved hostname with the input for screen readers. Clear any outdated preview on incomplete or invalid input.
- Normalize case, Unicode and the final DNS dot first. Strip exactly one complete leading `www.` label from the original normalized input. Always derive preview, duplicate checks, routing and persistence from the same result. Never strip again when saving a preview. Reopen the original URL unchanged.
- Keep **Exact host** literal. Switching to it restores the full hostname in the preview and removes the strikeout. IPs and single labels remain exact-only. If stripping would produce a public or private suffix, an invalid domain or a parent that cannot be checked offline, explain the problem and prevent that domain save.
- If a UMAC domain assignment already exists for the resulting host, show its state and destination and direct the user to the existing rule. Never silently replace, enable or duplicate it. An existing exact rule keeps its separate scope.
- Leave existing rules, Firefox imports, inheritance, backups, Sync delivery and proxy hostnames unchanged. Keep this transformation out of the shared host matcher.

## SET-007 · D · Review redundant rules

In **Site rules → Assignments**, open **Review redundant rules** on demand. In the Both and UMAC views, review visible UMAC rows against the entire saved assignment list, including hidden parents and exceptions. Show each eligible child, the rule that would cover it and the destination. Start with nothing selected. If nothing qualifies, say so. No background scan or permanent labels in the main list.

1. Consider only enabled UMAC **Domain and subdomains** assignments. Find the nearest enabled, strictly broader domain rule on a DNS label boundary. The two targets must have the same container ID. Sharing a name or proxy is insufficient. Two explicit **No Container** rules can qualify together. An implicit default is never a covering rule.
2. Keep exact hosts, disabled rules, different destinations, inheritance and Firefox originals intact. A green Firefox row or a matching result at one URL cannot establish coverage of every descendant.
3. Preview the entire selection together. For each selected rule, verify the nearest **surviving** domain assignment still has the same target. Show the final parent even if an intermediate parent is also selected. Use the offline Rule Tester to display before and after routing and explain any Firefox or inheritance override. Keep the current list colors.
4. **Remove selected (N)** applies only the reviewed IDs. Explain that later edits to the surviving parent affect those hosts and that enabled Sync shares removals. Cancel or Escape writes nothing. Recheck the revision and eligibility before one verified save. On a stale review, stop and refresh. Respect read-only Sync pauses. Preserve surviving IDs, settings and filters.

## Acceptance examples

| Given | Action | Expected result |
| --- | --- | --- |
| New domain assignment for `WWW.Example.org.` | Type, paste or open the prefilled form | Show the removed prefix and `example.org` immediately. Save stores `example.org`. Cancel writes nothing. |
| `www.example.org` in domain mode | Switch to exact and back | Show `www.example.org`, then `example.org`. The typed text stays intact. |
| `www.example.co.uk` and `www.co.uk` | Create domain assignments | Save `example.co.uk` for the first. Block the second from becoming `co.uk`. |
| `www2.example.org`, `mail.www.example.org` and `www.shop.example.org` | Create domain assignments | Keep the first two. Save `shop.example.org` for the third. |
| `www.www.example.org` | Preview several times and save | Show and store `www.example.org`. Strip only once. |
| A disabled domain assignment for `example.org` | Enter `www.example.org` | Show the existing assignment. No duplicate or automatic activation. |
| Only `www.example.org` exists | Review | Keep it. Creating a parent would extend coverage. |
| `example.org`, `shop.example.org` and `api.shop.example.org` all go to Work | Select both children | Show `example.org` as the survivor for both. Remove only the two selected rules. |
| Work on `example.org`, Personal on `shop.example.org`, Work on `www.shop.example.org` | Filter to Work and review | Keep the child. The hidden Personal parent would change its route. |
| Firefox assigns an exact host to Work | Review a local exception beneath it | Check the underlying UMAC domains even if Firefox masks the exception. |
| Sync changes a parent during review | Apply | Reject the stale selection without partial deletion. |

## Plan and evidence

- [x] Verify [the YouTube domain boundary regression](../../tests/routing.test.js) against the [0.2.3 matcher](../../src/routing.js). [Linux and Windows checks](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51630422578) passed. This covers existing behavior only.
- [x] Write failing tests for live previews in both forms, mode switches, parent conflicts, suffix validation, nested exceptions, hidden parents, batch selection, cancellation and stale reviews. Start with the acceptance examples above.
- [x] Implement the live preview and automatic stripping together. Implement the on-demand review separately. Keep both out of network listeners. Update the current settings spec and user guide.
- [x] Verify on Linux and Windows in disposable Firefox profiles. Check the winning container and proxy before and after removal, Sync delivery and backup round trips. No new permissions, automatic migration or settings format changes.

Existing rules keep their original scope. A saved `www.example.org` domain rule covers descendants such as `a.www.example.org`. An exact rule for that host would cover only `www.example.org`.
