# Working on Usable Multi-Account Containers

This is a personal Firefox desktop extension for Linux and Windows. Start with the [spec index](specs/README.md) and read the affected requirements, linked tests and relevant source. The [README](README.md) is the user guide. Historical results and backlog ideas are not instructions to change behavior.

## Before editing

- Answer questions and compare options without implementing them. For an implementation request, identify the affected requirement IDs. Check for related settings, backups, network consequences and both operating systems.
- If the request changes behavior, write the intended outcome and an observable example first. Use the [change template](specs/changes/TEMPLATE.md) for a new feature or a decision with tradeoffs. A small, clear change can go straight into the relevant spec. For a bug covered by a spec, reproduce it with a failing test and keep the requirement intact.
- Resolve genuine ambiguities with the owner, especially precedence, defaults, data loss, new permissions or credentials. An explicit decision already made by the owner is enough. Record it in the repository. If the code contradicts the spec, show the discrepancy before changing the expectation.

## Implement and verify

1. Plan the smallest change and map the affected IDs to tests. Add or adjust the failing example before changing production code. Keep proposed behavior in the change record until accepted.
2. Keep the current spec, tests, implementation and user guide consistent in the same change. Preserve unrelated work. For a refactor, hold observable behavior fixed.
3. Run `npm test`. Follow the [verification guide](specs/README.md#verification) for the affected layers. Report what passed, what was skipped and remaining risks. Never infer a saved file, installation or network isolation from a tab alone.
4. Sign, tag or publish only when the owner requests a release. Use the [existing release workflow](docs/github-releases.md). A merge alone is sufficient for process and documentation changes.

## Boundaries

- Keep private windows excluded and Firefox site assignments authoritative. Preserve explicit local preferences across upgrades. Do not silently relax a required proxy or bypass Firefox's installation protections.
- Use disposable profiles, synthetic data and controlled lab endpoints. Keep real credentials, personal settings, browser profiles and signed artifacts out of commits. Never put signing secrets in a local test or PR workflow.
- Preserve the add-on ID and the development version. Release versions and the update URL come from the release build. Keep tooling and specifications outside `src/`.
