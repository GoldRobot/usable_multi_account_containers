# One domain rule with explicit exceptions

**Status** · Proposed for review. Only the boundary test exercises current behavior.

**Requirements** · Propose SET-006 alongside [SET-001 and SET-005](../settings.md). Preserve [ROUTE-001 through ROUTE-003](../routing.md), [Firefox imports and Rule Tester](../firefox-import.md) and [sync](../sync.md).

**Decision requested** · Offer a shorter domain when creating a rule. Require a deliberate choice before extending its coverage. Leave existing rules alone until the user reviews them.

## Problem and scope

With two enabled **Domain and subdomains** assignments to Work, `youtube.com` already covers everything under `www.youtube.com`. Removing the narrower rule keeps the same destination today. Keeping only the parent also means future edits to that parent will affect `www`.

A lone `www.example.org` rule is different. Changing it to `example.org` adds the base host and siblings such as `mail.example.org`. That can change the container, cookies in use and required proxy.

## Proposed behavior

1. **Suggest a shorter rule.** In Settings and **Assign and reopen**, offer **Use example.org** next to `www.example.org` in domain mode. Show the added coverage inline. Preserve the original until selected. Remove only one complete leading `www.` label. Keep `www2`, `mail`, `m` and internal `www` labels intact. Never change the URL or the shared host normalizer, which also handles proxy endpoints.
2. **Reuse existing assignments.** If the chosen domain already has the same enabled target, offer **Use existing rule** without creating a duplicate. Compare container IDs, even when two containers share a proxy. Show a different target, a disabled rule or an exact exception before saving. Keep the narrower assignment available as an intentional exception.
3. **Review existing rules.** In Assignments, show **Covered by**, **Exception** or **Wider coverage** with the relevant parent. Offer **Remove redundant rules** for selected visible UMAC rows only. List the survivors before applying. Keep wider coverage as a separate individual edit. Never combine unrelated hosts such as `youtu.be` and `youtube.com`.
4. **Keep the sources distinct.** Preserve exact hosts, inheritance, disabled rules and Firefox originals. One-click and bulk Firefox imports still copy the stored host. Offer cleanup on the resulting UMAC copy. Keep the existing Rule Tester colors. A green Firefox row alone cannot establish redundancy.

## Acceptance examples

| Given | Expected result | Proposed check |
| --- | --- | --- |
| Enabled `example.org` and `www.example.org` domain rules with the same target | Only the child is eligible for removal. Keep the parent ID. | Compare winners before and after |
| Work on `example.org`, Personal on `shop.example.org`, Work on `www.shop.example.org` | Keep the child. Removing it would expose Personal. | Nearest remaining domain wins |
| Only `www.example.org` is assigned | Preview the base and sibling changes. Cancel preserves the original. | Editor and toolbar |
| Exact `www.example.org`, a disabled parent or a Firefox override | Never use these as evidence for automatic cleanup. | Offline tester and mixed selection |
| The proposed parent is a public or private suffix, a single label, an IP or cannot be verified offline | Suppress the shortening suggestion. Never guess by counting dots. | Suffix and invalid input fixtures |
| Rules change during review, including through Sync | Stop and refresh. No partial changes. | Stale batch test |

## Plan and tasks

- [x] Check [domain boundaries](../../tests/routing.test.js) against the current matcher.
- [ ] After approval, add failing examples for suggestions, exceptions and reviewed cleanup. Check the nearest surviving enabled domain across the complete assignment list, including hidden rows. Compare the full proposed batch before saving. A matching exact host cannot prove coverage of deeper descendants.
- [ ] Use the offline Rule Tester to show effective routes before and after. Keep this work outside request listeners. Recheck the revision and save once. Respect Sync pauses and show that accepted edits propagate when Sync is enabled.
- [ ] Verify on Linux and Windows with disposable profiles. Check cancellation, stale reviews, backup round trips and sync. No automatic migration on install, update, import, restore or sync. No new permissions or settings format.

## Current evidence

The [0.2.3 matcher](../../src/routing.js) requires equality or a dot before a matching domain suffix. The regression checks `youtube.com`, real subdomains and lookalikes with and without a redundant `www` rule. No cleanup or editor behavior is implemented.
