# Firefox lab and observations

The original lab used Debian 13 x86-64, Mozilla Firefox Release 162.0.2 headless, Python 3.12.16 and websockets 16.0. Each run used a new local Firefox process, disposable profile, reserved test hostnames and independently assigned loopback ports. This lab used unsigned builds. For later signed trials on both platforms see the [release checks](github-releases.md) and [remaining Windows checklist](windows.md).

## Reproducing the separate baseline

The supplied Revision 6 Appendix A was extracted outside the repository. Its LF SHA-256 matched `0636a15f96065eede5bbb2bd4aa1c4cda12d73ad6e1ec3e7025fb3a7e28afc5d`. The English Linux x86-64 archive passed Mozilla's SHA512SUMS check. Use section 10 to extract the same program in a separate directory and run each command three times. Do not install the product in those profiles.

| Flags to append to `python firefox_container_smoke.py --firefox <binary>` | Direct TCP accepts | Direct HTTP requests | Strict passes |
|---|---|---|---|
| `--immediate` | 3, 3, 3 | 2, 2, 2 | 0/3 |
| None | 1, 1, 1 | 0, 0, 0 | 0/3 |
| `--immediate --no-speculation` | 2, 2, 2 | 2, 2, 2 | 0/3 |
| `--no-speculation` | 0, 0, 0 | 0, 0, 0 | 3/3 |

All six immediate trials sent both initial requests to the detector. In the three readiness-only trials HTTP assertions succeeded despite a direct socket. Results are new measurements of the **synthetic fixture only**. Local hostname mapping prevents a DNS conclusion. This experiment provides no reason on its own to alter browser preferences in the product.

## Product harness

Run from the repository root. Build first with `npm run build`. Use a Python 3.12 environment with `python -m pip install websockets==16.0`. Set `FF` to an absolute Firefox Release path. For DoH, TLS-proxy or CONNECT trials install OpenSSL and Mozilla NSS tools. On Windows specify the NSS binary with `--certutil` to avoid Windows' unrelated certutil. Temporary CA keys and trust live only in the scratch directory and its disposable NSS database. The harness allows WebDriver access to the settings page only in its child Firefox process via `MOZ_REMOTE_ALLOW_SYSTEM_ACCESS`. Run isolated with no untrusted local clients.

```bash
python -m unittest discover -s tests/browser -v
mkdir -p ../lab-results
python tests/browser/product.py --firefox "$FF" --case control --doh --default-c > ../lab-results/calibration.json
python tests/browser/product.py --firefox "$FF" --case hint-control --doh > ../lab-results/hint.json
python tests/browser/product.py --firefox "$FF" --case preconnect --doh > ../lab-results/preconnect.json
python tests/browser/product.py --firefox "$FF" --case accounts --protocol socks5 --doh > ../lab-results/socks5.json
python tests/browser/product.py --firefox "$FF" --case connect --protocol https --doh > ../lab-results/tls.json
python tests/browser/product.py --firefox "$FF" --case stop-b --default-c --doh --observe 60 > ../lab-results/stopped.json
```

The default product is `dist/umac-0.1.0.xpi`. Use `--addon` for another XPI or unpacked build. The product driver never installs Appendix A. Run one case per invocation. Capture stderr and exit status separately. A failure still emits timestamped events on stdout. Avoid publishing raw browser logs. Disposable HTTP credentials are generated in memory and only the account classification enters the observations.

| Cases and switches | Required observation |
|---|---|
| `control`, `hint-control` | Unextended Firefox exercises the direct port and optionally C and the measured DoH resolver. The hint control requires a socket with no HTTP request at the hinted host. |
| `address.py --rules` | Type into Firefox, click same-tab and new-tab links and follow redirects. Check actual container IDs and the exact first requests at A, B and Firefox’s default C. With no matching rule, verify A with the limit off and C with it on. Repeat with an unassigned child after reopening its parent in A. |
| `settings` | Submit the actual settings forms for proxy, container, assignment and offline tester. Verify result, export redaction and preview. Other scenarios drive the same settings API from the installed options page. |
| `navigate`, `redirect`, `inherit`, `cookies` | A real pointer click or HTTP 302 changes the selected tab. First check inheritance from Work, then add a local assignment and open the same site from a committed No Container page. Check native store IDs, cookies and tagged image routes. |
| `preconnect`, `unknown`, `native` | Allow a hint an observation window before fetching the image. Open from blank tabs with no opener. Verify that inheritance alone uses No Container and a saved local assignment then selects B without a chooser. Set a Firefox assignment for B over a local assignment for A. Check both the tab and proxy B, remove the Firefox test entry and check that A takes over. |
| `stall-once`, `stall-assign`, `stall-deny` | The old document remains visible. Verify an accepted, live request before dispatching the popup operation. Positive cases require server-observed closure, one retry, correct identity, tab count and rule delta. Denial must keep the original open. |
| `missing`, `denied`, `stop-b`, `timeout-b` | Test missing profile, an unsupported HTTP username, warmed B stopped without a settings edit and B holding a response open. Inspect notices and rerun with direct default and `--default-c`. A held response only tests the chosen observation interval. |
| `accounts --protocol` with `http`, `https`, `socks4` or `socks5` | Both profiles use endpoint A with distinct generated identities. Validate HTTP Basic on a common realm, SOCKS4a user ID or SOCKS5 username and password on the wire. SOCKS requests require the domain form. Two single requests warm connections. Two pairs require both arrivals before either response. |
| `invalid --default-c` | Warm account A and give B an incorrect password. Require an actual rejection, a user notice, no successful login and no alternate route. Select HTTP, HTTPS or SOCKS5. |
| `connect` or `connect-accounts` with `--protocol http` or `--protocol https` | Verify CONNECT authority and TLS origin reception with no authorization. The authenticated case checks both accounts at one endpoint. The relay accepts only generated test authorities and always dials one fixed loopback origin. Plain HTTP scenarios use proxy stand-ins that answer locally. |
| `--normal`, `--default-c`, `--no-speculation`, `--observe N` | Respectively use Firefox settings for the containers, select working default proxy C, set only the test profile's speculative HTTP limit to zero, or change the 3-second observation interval. No preference is changed in a user's profile. |

`--doh` uses TRR-only mode with a disposable HTTPS DNS server returning loopback A records for the test names. It requires a real browser lookup of a control name. Without this option, `network.dns.localDomains` maps the generated names. Neither mode monitors the operating system resolver, outbound attempts, IPv6 or UDP. The driver accepts a BiDi interruption on a cancelled navigation and requires separate outcome evidence. It does not treat an interrupted command as proof of protection.

## Diagnosing a Firefox trial failure

Run `product.py --case native` using the browser and package options above. Verify a ready default blank with no opener, then check the selected tab, displayed title and proxy before and after Firefox assignment removal. Repeat with `--case native --immediate` in a new profile to exercise navigation immediately after tab creation. Both cases run in CI. For `--case redirect`, Firefox must report the 302 in A and complete the landing document in B. The lab checks both endpoint hits in order after the observation interval.

In the job log, find the trial name and the **Firefox failure** line on standard error. Check the phase and last WebDriver command first. Startup and restart failures precede scenario navigation. A navigation interruption such as `NS_ERROR_ABORT` is common during replacement. Look for independent evidence of the intended outcome.

On Windows, the launcher gives each Firefox process [separate disposable output files](../specs/changes/windows-firefox-output.md) outside the profile. It removes `MOZ_LOG` and `MOZ_LOG_FILE` from the child's environment and deletes the files after exit or failed launch. Raw Firefox output stays out of logs and artifacts. Linux still directs both streams to the null device. On both systems the Python launcher reports sanitized diagnostics on its own standard error.

Each **Firefox startup** line summarizes one attempt. `empty` means Firefox listed no tabs. `null` means the first tab had no WebDriver ID. `id` means the launcher can check the document. The launcher waits for a complete document and verifies the first ID again before setup. A fresh launch requires `about:blank`. Restart checks can use a restored document.

Count `relaunch` lines for discarded starts and `recovered` lines for sessions that reached setup after a relaunch. `ready` means the first process reached setup. A session can show a transient miss in `first` and still finish with `last` set to `id`. `samples` counts tree reads while looking for the first ID. `elapsed_ms` measures startup for that attempt. Investigate `exhausted` or `failed` alongside the failure trace. Startup success alone says nothing about the functional result.

On Windows, wait two seconds after the port appears before each connection. On Linux, connect immediately. A fresh Windows launch with no first ID gets half a second of additional samples. Require a clean exit before replacing it and allow five launches total. Restarts keep one process and the existing 15-second Windows wait. A malformed reply, command error, unreadable document or changed first tab fails the trial. See the [startup timing decision](../specs/changes/windows-startup-delay.md).

On a confirmed miss, `window` records whether Firefox finished initialization, attached the tab to its browser and exposed a frame loader, remote tab, current document and content process. `frameSignal` indicates a matching console message. It cannot establish the cause. Unknown fields are `null`. If Firefox cannot supply a unique browser window or the observation is unsupported, the value is `unavailable`. The observation gets two seconds and cannot repair a missing ID. A socket failure stops the trial.

Each **Firefox reliability** line covers one session. Run `python3 tests/browser/diagnostics.py < job.log` on a complete plain-text job log to total fresh sessions and restarts separately. Divide `first_failures` by `sessions` for the first-launch failure rate. Two discarded processes followed by success count as one first failure, two replacements and one recovery. `connection_errors` and `exhausted` are subsets of `failed`. A failure to start a process counts as a failure without adding a replacement. A single-process restart can fail but cannot exhaust recovery.

If a prepared source disappears before WebDriver supplies an error code, the observer can correlate the same URL and source tab with Firefox's cancellation event and a new request in a different store. It checks already issued traffic for at most half a second after removal. Missing evidence fails the command. No navigation is replayed. The tab, document, proxy and concurrency checks still have to pass.

The marks and traffic lists use milliseconds from the start of the lab. Browser events use milliseconds since attaching the observer in the disposable settings tab. The trace records only selected fields and short synthetic labels. A socket timeout or a closed observer can leave browser details unavailable. A missing trace cannot establish a successful transfer. Keep the original failure and investigate before repeating a job. See the [verification record](../specs/changes/firefox-trial-evidence.md).

## Sync downloads

The [Sync trial](../specs/changes/sync-download-observer.md) uses one passive listener for two Firefox downloads in the same container. Look for **Sync download control** before the rename and **Sync download blocked** after it. The control must succeed with the direct page and one server hit. The second download must fail with an unconfigured Office profile, no page title and no lab hits.

`immediate` and `delayed` both require a unique event with the exact URL, tab ID `-1` and expected store. A delayed result means the observer needed another read. The trial reads immediately and polls missing evidence every 10 ms for up to one second per download. It never retries the download. Check `reads` and `elapsed_ms` for timing. Missing evidence, a late reply, malformed data, duplicates, the wrong tab or store and WebDriver errors all fail the trial. A `-control` suffix flags a problem with the earlier control evidence.

## Windows startup comparison

Choose **Actions → Windows Firefox startup timing → Run workflow** on `master`. Select the Firefox version or leave `latest`. This [read-only workflow](../.github/workflows/firefox-startup.yml) runs only on request. Each of four Windows runners tries 64 pairs of new profiles without installing UMAC. Every eight pairs contain four of each order. Only the pause before connecting varies. Replacements use the same setting as their first attempt.

Compare first failures and sessions in the two `Comparison` rows by delay in seconds. Use `PAIR` records to match the first attempts by runner and pair. For a missed ID, a later read at least 3.5 seconds after the port appeared cannot reverse the original decision. The job fails on any failed session or an early stop. A partial run needs separate review. For a shorter local check from the repository root on Windows, run `py -3.12 tests/browser/startup_comparison.py --firefox "C:\Program Files\Mozilla Firefox\firefox.exe" --worker 1 --pairs 8`.

## Product observations

The [measured runs](../tests/browser/evidence.json) identify four development packages of version 0.1.0 by full SHA-256. The product driver completed 66 scoped trials across these builds. Four initial attempts were interrupted by the driver and one additional trial failed its notification check. Independent cache, forwarding and DNS probes have separate outcomes. These observations apply to those bytes. Run the cases again after changing the build. The event summaries begin after calibration and omit random host suffixes, request identifiers and all credentials. Time values are seconds from trial start. A null account means no proxy login was seen. The two unextended hint controls both caused a direct TCP accept without a GET. The DoH control also observed the destination A and AAAA queries.

| Package prefix | Observations on this Linux build |
|---|---|
| `aead03a2` | 28 completed cases. Four earlier attempts ended when BiDi reported a navigation interruption during intentional replacement. The driver was corrected to check resulting tabs and requests. The completed cases include direct and C defaults, stopped B, local mapping and DoH preconnect, ordinary traffic via C, refusal of a limited reopen, a held B response for eight seconds and native conflict detection. The earliest account runs launched in batches without an overlap barrier. The earliest inheritance runs started their second navigation from an empty default tab. |
| `df5861f5` | 17 completed cases. Verified A to B pointer navigation and redirect, a committed No Container source versus Work on the same inherited destination, tagged images, same-host cookie isolation, ambiguity cancellation, both stalled reopen actions, stopped B with working C and explicit preconnect. SOCKS4a and SOCKS5 had concurrent pairs and correct accounts. One additional native-only association trial detected the conflict in settings and blocked contact, but failed to observe a toolbar notice within seven seconds. |
| `391ad710` | **Unsafe.** The independent reverse-direction test showed Firefox could reuse a product login on ordinary traffic at the same endpoint. The 13 completed cases here include same-endpoint account checks and stopped B with C. A native conflict with an explicit competing extension assignment produced a warning and no observed contact. This is a different case from the native-only notice timeout. |
| `560e7716` | Eight completed cases with scoped preemptive proxy credentials. The six labeled requests for each HTTP transport carried the expected account on their first attempt. Two separate invalid-password cases each produced one rejected request and a notice, with no request to C. Both authenticated tunnel trials reached the TLS origin. |

Each row below represents one six-request account trial on `560e7716` with one fresh profile, a shared endpoint, two alternating single requests and two concurrent pairs. The server withheld each pair's responses until both authenticated requests arrived. Separate authenticated CONNECT trials used one request per account. A fresh TLS root was trusted in test profiles only.

| Transport | Accounts seen as intended | Destination name at proxy | Bad password with C | Authenticated CONNECT |
|---|---|---|---|---|
| HTTP | 6/6 | Yes | Rejected, notice | 2/2 correct |
| HTTPS proxy | 6/6 | Yes | Rejected, notice | 2/2 correct |
| SOCKS4a | 6/6 user IDs | Yes | No password mode | Not applicable |
| SOCKS5 | 6/6 | Yes | Rejected with notice on `df5861f5` | Not applicable |

Neither TLS origin received proxy or origin authorization in the measured CONNECT cases. Within this product driver's completed protected trials, no post-calibration direct destination accept or protected-name DoH query was recorded. This statement excludes the independent probes. A preconnect result does not cover explicit DNS-prefetch hints. These checks cover accepted sockets, the test resolver and labeled proxy requests. They do not prove absence of all attempted connections. Plain HTTP stand-ins answer locally. A three-second post-action check cannot rule out delayed failover. The harness registers the extension after browser calibration, so these results exclude cold startup, restart and session restore. The test only changes prediction settings in isolated diagnostic profiles.

## Remaining acceptance

For Windows, run the same commands with Firefox Release in an isolated VM and record the executable version, package checksum, time, DNS mode, network default and each trial's JSON and exit status. Monitor the VM network and DNS resolver independently, including attempted TCP, IPv4, IPv6, UDP and encrypted DNS. Verify every detector with a positive control on the same ports before resetting it for a fresh name. Repeat normal and C configurations with successful, rejected, stopped and unresponsive proxies. Observe beyond the browser timeout. Test an untrusted proxy certificate separately and reject downgrade. Record whether the configured proxy actually resolves and forwards each name.

Use a separately signed unlisted build in a persistent disposable profile for startup, background wake, restart, permission revocation, extension disable and session restoration with captures already running. Preseed containers, data and associations before installation. Repeat an import in a second clean profile and confirm missing authentication is blocked. Manually compare address-bar submit and paste, bookmarks, external launch, popup and openerless cases with the early and committed navigation events. WebDriver navigation does not stand in for those inputs. Exercise actual menus during stalls, form safety, conflicting native assignments, redirects, callback chains, workers, downloads, WebSockets, WebRTC, private windows, long-lived sockets and prediction policy changes. Any unexplained contact, incorrect account or unverified protection must remain a release issue.
