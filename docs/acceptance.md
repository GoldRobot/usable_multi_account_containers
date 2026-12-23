# Verification report · 23 December 2026

**Historical result for the unsigned 0.1.0 package.** Release was blocked at the time of this Linux run. The later [0.1.8 release checks](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51383605883) include signed Firefox installs and updates on Linux and Windows. The first-connection requirement remains unverified outside the measured channels. Do not rely on this extension for network isolation in a personal profile.

| Item | Recorded value |
|---|---|
| Product source | [6ec201b42c64abcd1d1e963d0bd79064e4fe09d5](https://github.com/GoldRobot/usable_multi_account_containers/commit/6ec201b42c64abcd1d1e963d0bd79064e4fe09d5) |
| Local build | `umac-0.1.0.xpi`, unsigned, version 0.1.0 |
| SHA-256 | `560e77166ed4bd10a6b0bb907608c047d7909d14f658177708d25837acbb4c76` |
| Identity | `usable-multi-account-containers@goldrobot`, Manifest V2 persistent background page, minimum Firefox 162 |
| Platform | Firefox Release 162.0.2 headless, Debian 13 x86-64, Python 3.12.16, websockets 16.0, Node 24.24.0 |
| Automation | `npm test` passed 82/82, including live decision versus offline tests, request ordering, settings and a simulated browser API. `python3 -m unittest discover -s tests/browser -v` passed 4/4 sensor tests. |
| Packaging | web-ext 10.10.0 lint on `src` reported zero errors, warnings and notices. Two local builds produced the same digest. The archive contained 22 source files, including local suffix rules, and no fixture, user data, logs, signing files or dependencies. |

## Results for these exact XPI bytes

The final test set contains **52 successful fresh-profile product trials**. Eight are tagged `fourth` in [the development run log](../tests/browser/evidence.json). Another 44 are in [the supplementary observations](../tests/browser/supplement.json). Each trial had its own assertions. A successful run only covers the tested conditions. Repeated trials from earlier builds are excluded from 52.

| Area | Trials | Evidence and result |
|---|---:|---|
| Shared endpoint, distinct accounts | 8 | Four protocol runs, two wrong-password cases with C, two authenticated CONNECT trials. Each protocol had two single requests followed by two genuinely overlapping pairs. All 24 account labels matched. See the [per-protocol table](lab.md#product-observations). |
| Routing, stoppage and controls | 17 | Final driver reruns covered a click, redirect, inheritance, cookies and images, native conflict, settings, ambiguity cancellation, three live-stall actions, missing profile, stopped B with and without C, stalled B, incompatible username, preconnect and normal networking with C. |
| Additional regressions and UI | 7 | Warm anonymous GET and CONNECT after a prior cached login, explicit DNS hint, rejected SOCKS5 login, HTTP/1.1 tunnel reuse, first GET and CONNECT followed by anonymous traffic through each of HTTP and HTTPS. The UI test also exercised the popup document, rule edits, explicit restore mappings and credential redaction. |
| Address bar, private window and page actions | 9 | Typed URL, paste, ambiguous typed URL, real private window, middle-click, popup, openerless popup, cross-context POST and embedded frame. |
| Forwarding and credentials | 7 | Two dual-account forwarding trials, four rejected passwords (forward and CONNECT for each proxy type), one untrusted HTTPS proxy certificate. |
| Reverse cache and multiplexing | 4 | Two same-endpoint ordinary Firefox controls with a profile kept or deleted. Two TLS HTTP/2 origin trials through HTTP and HTTPS proxies. |

### Independent first-connection observations

Each tested proxy path used an isolated loopback endpoint. The harness calibrated the direct listener and, when selected, default proxy C and the synthetic DoH resolver. Destination hostnames were generated for each run. After calibration, protected cases in the supplementary log showed zero accepted direct destination sockets and zero protected-name lookups at the instrumented client resolver. Intentional controls are separated. Two No Container source documents resolved a control host. The private test intentionally used Firefox networking and observed direct sockets and a direct GET. No private tab was visible to the extension.

The real address-bar test used BiDi keyboard events against Firefox browser chrome, checked focus and the field value, then pressed Return. A second trial used a headless clipboard and paste. The replacement preserved the initial query and fragment. Before navigation there was no transition type. The final replacement committed as a link for both submissions. In that earlier build the inheritance case offered two choices. Cancel produced no destination contact at the sensors and no destination commit. The current `--inherit` trial expects the named tab to retain its container. Commit information cannot safely identify the initial action for a first request. The script that calls `browsingContext.navigate` elsewhere is a different test.

A held request was verified open at the server immediately before both commands, with the old document still visible. The server observed closure and exactly one B retry. Only Assign changed a rule. The disallowed choice left the request open. Automated simulations additionally cover creation failure, undo and a broader losing assignment in completed and pending states. The frame used A despite its B assignment. A form crossing to B produced a notice, preserved the source tab and sent no form request to the destination.

### Accounts and forwarding

The HTTP and HTTPS relay tests each observed nine authorized transactions through a single endpoint, including two CONNECTs, two concurrent origin arrivals and a password change for A while B retained its own account. The origin 401 received neither kind of authorization. Each bad password caused one rejection, a user notice and no retry during observation. The invalid proxy certificate generated a TLS error and no origin request. The HTTP/1.1 test observed 14 origin requests over six reused connections. Each HTTP/2 run observed 14 over two multiplexed connections. No authorization header reached these TLS origins. The HTTP forwarder removes hop-by-hop credentials as an ordinary proxy must. It cannot prove a malicious proxy would strip them.

Custom routes use a terminal null after a real proxy. Normal routes preserve the browser result. Denied routes use a separate loopback SOCKS endpoint on port 1 with remote DNS and a blocking request listener. The loopback endpoint is a second precaution, not a cancellation primitive. A local service listening there, unsupported protocol or missing listener can invalidate assumptions. The guards compare request, tab, store, settings revision, isolation key, endpoint, transport and SOCKS DNS before releasing the corresponding request. Attributed embedded traffic follows the actual container. Speculation is suppressed. Requests without reliable tab information can be overblocked when rules or profiles are active.

No global preference changes were introduced. The unextended positive preconnect controls opened a direct socket. The packaged product suppressed it under the tested normal preferences, and the later image arrived at A. A separate explicit DNS-prefetch trial saw no client DoH for the hinted name. These measurements did not establish a need for a prediction switch. No consent, withdrawal or policy-control surface is implemented. Re-evaluate only if other instruments show a need. Never infer safety solely from the aggregate prediction preference.

### Failures found during development

| Failing case | Resolution and residual risk |
|---|---|
| Synthetic readiness and speculation experiment | Nine of 12 Appendix A trials failed strict socket checks. [Exact measurements](lab.md#reproducing-the-separate-baseline) describe the independent fixture. These are not measurements of the product. |
| Two Basic logins via ordinary HTTP 407 responses | `tests/protocols/accounts.py <firefox> http` is a diagnostic expected to expose the browser cache on the measured build. One challenge led to six correct and six incorrect account observations despite distinct connection keys. SOCKS4a and SOCKS5 controls each saw 12 correct. The standalone HTTPS diagnostic gave no usable result. HTTPS claims above use calibrated product tests. |
| Cache populated before installation | A warm browser login reached an anonymous profile on early build `aead03a2` for both GET and CONNECT. Run `warm.py`. The final build observed the unexpected header and canceled both requests before any measured attempt reached that server. |
| Cache populated by the extension | On `391ad710`, ordinary browsing via default C at the same endpoint reused a protected account, even after deleting the profile. Reproduce with `default_cache.py` and `--remove`. The final build avoids putting passwords into the shared challenge cache. Both ordinary controls arrived without credentials. |
| Stale settings, incomplete opener evidence, unresolved import | Review reproduced an embedded request that could retain its old proxy after an edit, an ambiguous open treated as independent, and an imported orphan borrowing a retained profile by ID. Revision checks, source uncertainty and mapping collision checks now have regression tests. |
| Native-only notice, earlier build | One `df5861f5` test blocked traffic but missed the toolbar notice. All-blocked choices now surface a reason. The final native test verified an explicit competing assignment, a notice, zero contact and preservation of the native entry. A complete pre-install migration test is pending. |
| Driver interruptions | Earlier WebDriver runs stopped on expected cancellation. The harness now requires independent tab, request and sensor observations. A navigation exception alone cannot establish blocking. |

### What remains unverified

- Windows Release, signed unlisted installation, real startup and restoration before listeners, persistence across signed restarts, disabled/re-enabled add-ons, update and uninstall.
- All attempted connections rather than accepted sockets, OS and encrypted DNS beyond the test resolver, IPv6 transport, UDP, HTTP/3, WebRTC, worker attribution, downloads, browser-owned requests and long delays. HTTP Basic for non-HTTP(S) URLs is blocked where intercepted. Full WebSocket behavior is unverified.
- Reachability during revoked host access or missing listeners, system policy, partly disabled prediction, native browser UI conflicts before install and long-lived socket shutdown. An extension cannot cancel a request it never receives. Previously opened sockets may survive a settings edit.
- Real bookmark and OS external launches, multi-provider authentication chains, user cancellation during rapid redirects, all keyboard and context-menu interactions on Windows, and full native profile migration. The lab exercised UI documents and simulated menu integration. It did not automate all browser chrome menus.

No owner requirement was waived. Keep this build out of production until the [Windows procedure](windows.md) and remaining transport checks pass. No signing submission or global browser reconfiguration was performed.

### Test ownership and reproduction

The main implementation integrated browser events, proxy selection and authentication, settings and packaging. Delegated work covered the baseline and product lab, the decision engine and navigation state, and the UI and forwarding tests. A fresh reviewer independently reproduced cache, routing and restore failures and tested tunnel reuse. All four agents inherited the parent model and reasoning settings. The review was staged after a slot became available.

Follow [lab setup](lab.md#product-harness) before running the additional cases. All scripts accept `--firefox` and `--addon`. The script defaults use the unsigned build except for the UI test, which should receive the explicit XPI. Run one fresh process per command. Use the same versions and isolate the lab from untrusted local processes.

```bash
FF=/absolute/path/to/firefox
XPI=dist/umac-0.1.0.xpi
python3 tests/ui_smoke.py --firefox "$FF" --addon "$XPI"
for flags in '' '--paste' '--inherit' '--rules'; do
  python3 tests/browser/address.py --firefox "$FF" $flags
done
python3 tests/browser/private.py --firefox "$FF"
for action in middle popup noopener post frame; do
  python3 tests/browser/actions.py --firefox "$FF" --case "$action"
done
python3 tests/browser/dns_prefetch.py --firefox "$FF"
for test in warm default_cache; do
  python3 "tests/browser/$test.py" --firefox "$FF" --doh
done
python3 tests/browser/default_cache.py --firefox "$FF" --doh --remove
python3 tests/browser/reuse.py --firefox "$FF" --protocol http --version 1
for proto in http https; do
  python3 tests/browser/proxy_headers.py --firefox "$FF" --doh --protocol "$proto"
  python3 tests/browser/reuse.py --firefox "$FF" --protocol "$proto" --version 2
  python3 tests/protocols/forward.py --firefox "$FF" --protocol "$proto" --auth --rotate --origin-401
  python3 tests/protocols/forward.py --firefox "$FF" --protocol "$proto" --failure password
  python3 tests/protocols/forward.py --firefox "$FF" --protocol "$proto" --failure password --secure-failure
done
python3 tests/protocols/forward.py --firefox "$FF" --protocol https --auth --secure-failure --failure untrusted
```

See also the [Firefox proxy filter](https://searchfox.org/firefox-main/source/toolkit/components/extensions/ProxyChannelFilter.sys.mjs), [proxy authentication cache](https://searchfox.org/firefox-main/source/netwerk/protocol/http/nsHttpChannelAuthProvider.cpp), [SOCKS negotiation](https://searchfox.org/firefox-main/source/netwerk/socket/nsSOCKSIOLayer.cpp), [proxy cancellation discussion](https://bugzilla.mozilla.org/show_bug.cgi?id=2028103#c7), [request ordering](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/proxy/onRequest) and [speculation](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/webRequest#speculative_requests).
