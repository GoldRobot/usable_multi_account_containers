# Suggest a shorter hostname and review redundant assignments

**Status** · Scope decided. Proposed behavior for review before implementation.

**Owner decision** · 2026-12-25. Select B and D. Suggest dropping the leading `www.` when creating a domain rule. On request, review **all** redundant UMAC subdomain assignments to the same container, including hosts without `www.`. Never remove a rule automatically.

**Requirements** · Proposed SET-006 and SET-007. Preserve [SET-001 and SET-005](../settings.md), [host matching and priority](../routing.md), [Firefox assignments and Rule Tester](../firefox-import.md) and [sync](../sync.md).

## SET-006 · B · Suggest a shorter hostname

When creating a UMAC assignment in **Settings → Site rules → Assignments** or **Assign and reopen**, keep the original hostname in the field. For **Domain and subdomains**, show an inline action such as **Use example.org** beside `www.example.org`. Explain that this would also cover `example.org` and siblings such as `mail.example.org`, which may then use a different container and proxy.

- Choosing the suggestion updates the draft and refreshes the preview. Only the normal save action commits it. Ignoring the suggestion keeps the original scope. Reopening still uses the original URL.
- Normalize case, Unicode and the final DNS dot first. Remove one complete leading `www.` label only. Preserve all remaining labels. Suppress the suggestion for exact mode, IP addresses, single labels, public or private suffixes and any parent that cannot be checked offline.
- When the proposed parent already has a domain assignment, show its state and destination. The suggestion must never overwrite or enable it. Leave the narrower rule available as an exception. Keep ordinary duplicate checks and manual edits unchanged.
- Leave existing rules, Firefox imports, inheritance and proxy hostnames alone. Do not change the shared hostname matcher or add a new confirmation to imports.

## SET-007 · D · Review redundant rules

In **Site rules → Assignments**, open **Review redundant rules** on demand. In the Both and UMAC views, review visible UMAC rows against the entire saved assignment list, including hidden parents and exceptions. Show each eligible child, the rule that would cover it and the destination. Start with nothing selected. If nothing qualifies, say so. No background scan or permanent labels in the main list.

1. Consider only enabled UMAC **Domain and subdomains** assignments. Find the nearest enabled, strictly broader domain rule on a DNS label boundary. The two targets must have the same container ID. Sharing a name or proxy is insufficient. Two explicit **No Container** rules can qualify together. An implicit default is never a covering rule.
2. Keep exact hosts, disabled rules, different destinations, inheritance and Firefox originals intact. A green Firefox row or a matching result at one URL cannot establish coverage of every descendant.
3. Preview the entire selection together. For each selected rule, verify the nearest **surviving** domain assignment still has the same target. Show the final parent even if an intermediate parent is also selected. Use the offline Rule Tester to display before and after routing and explain any Firefox or inheritance override. Keep the current list colors.
4. **Remove selected (N)** applies only the reviewed IDs. Explain that later edits to the surviving parent affect those hosts and that enabled Sync shares removals. Cancel or Escape writes nothing. Recheck the revision and eligibility before one verified save. On a stale review, stop and refresh. Respect read-only Sync pauses. Preserve surviving IDs, settings and filters.

## Acceptance examples

| Given | Action | Expected result |
| --- | --- | --- |
| New domain assignment for `WWW.Example.org.` | Choose **Use example.org** | Preview wider scope. Cancel leaves no assignment. |
| `www.example.co.uk` | Create a domain rule | Offer `example.co.uk`. Never suggest `co.uk` for `www.co.uk`. |
| `www2.example.org`, `mail.www.example.org` or exact `www.example.org` | Create a rule | No suggestion. |
| Only `www.example.org` exists | Review | Keep it. Creating a parent would extend coverage. |
| `example.org`, `shop.example.org` and `api.shop.example.org` all go to Work | Select both children | Show `example.org` as the survivor for both. Remove only the two selected rules. |
| Work on `example.org`, Personal on `shop.example.org`, Work on `www.shop.example.org` | Filter to Work and review | Keep the child. The hidden Personal parent would change its route. |
| Firefox assigns an exact host to Work | Review a local exception beneath it | Check the underlying UMAC domains even if Firefox masks the exception. |
| Sync changes a parent during review | Apply | Reject the stale selection without partial deletion. |

## Plan and evidence

- [x] Verify [the YouTube domain boundary regression](../../tests/routing.test.js) against the [0.2.3 matcher](../../src/routing.js). [Linux and Windows checks](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51630422578) passed. This covers existing behavior only.
- [ ] Write failing tests for the two creation surfaces, suffix validation, nested exceptions, hidden parents, batch selection, cancellation and stale reviews. Start with the acceptance examples above.
- [ ] Implement the editor suggestion and the on-demand review separately. Keep both out of network listeners. Update the current settings spec and user guide.
- [ ] Verify on Linux and Windows in disposable Firefox profiles. Check the winning container and proxy before and after removal, Sync delivery and backup round trips. No new permissions, automatic migration or settings format changes.

No rules have been changed. A removed child can be recreated as an explicit assignment if independent control is needed again.
