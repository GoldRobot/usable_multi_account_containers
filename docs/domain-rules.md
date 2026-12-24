# Offline suffix data

SET-006 checks a shortened domain offline. The add-on packages a [Public Suffix List snapshot](https://github.com/publicsuffix/list/blob/fb7b2f6c14cfb03225337305b59adbc9a0fadc1e/public_suffix_list.dat) from 2026-12-23 under [MPL 2.0](https://mozilla.org/MPL/2.0/). The [generator](../tools/suffixes.mjs) retains the source notice, normalizes labels with UMAC's URL parser, preserves wildcards and exceptions and sorts the rules. Both the public and private sections are included. The packaged data is in [suffixes.js](../src/suffixes.js).

This avoids a new Firefox permission and runtime downloads. Unknown top-level domains prevent shortening. New or changed suffixes may be absent until the next snapshot. Review the [upstream list](https://publicsuffix.org/list/) when preparing a release.

## Reproduce the packaged data

Use Node 24 from the repository root with the exact upstream file. The script checks the pinned SHA-256 before writing.

```bash
node tools/suffixes.mjs /path/to/public_suffix_list.dat
git diff --exit-code -- src/suffixes.js
node --test tests/domain-rules.test.js
```

For a deliberate refresh, review both sections and update the generator's commit and checksum, this source link and any affected fixtures. Run the release checks on the rebuilt package. The browser never sends typed hostnames to the list provider.
