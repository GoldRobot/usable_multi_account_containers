# Firefox Release on Windows · acceptance checklist

**Manual checklist.** The [0.1.8 automated checks](https://github.com/GoldRobot/usable_multi_account_containers/actions/runs/51383605883) covered a Windows subset including signed installation and updates. The broader network checks below remain open. Keep the unsigned build in a disposable lab.

## Set up the lab

Use a Windows VM with a clean snapshot, current desktop Firefox Release, Python 3.12, Node 24, OpenSSL and the Mozilla NSS tools. Use the NSS build of certutil, which is different from the Windows utility of the same name. The lab installs its temporary CA only into its own disposable profiles. Do not trust it system-wide. Restrict connectivity to your controlled endpoints and keep other browser instances closed.

```powershell
$FF = 'C:\Program Files\Mozilla Firefox\firefox.exe'
$NSS = 'C:\Tools\nss\certutil.exe'
$Out = New-Item -ItemType Directory -Path ("..\firefox-trials-" + [guid]::NewGuid())
$Python = Join-Path $Out.FullName 'venv\Scripts\python.exe'
py -3.12 -m venv (Join-Path $Out.FullName 'venv')
& $Python -m pip install websockets==16.0
& $FF --version
git rev-parse HEAD
node --version
npm test
npm run lint
& $Python tools/build.py
$Addon = (Resolve-Path .\dist\umac-0.1.0.xpi).Path
Get-FileHash $Addon -Algorithm SHA256
& $Python -m unittest discover -s tests/browser -v
```

Record Windows edition and build, browser architecture/version and channel, extension ID/version, full SHA-256, Git commit, lab topology, resolver mode, test permissions, exact preferences, UTC timestamps, expected routes and independent sensor results. Preserve every exit code. Keep logs local, sanitize any published observations and exclude real sites, personal data, passwords, authorization values and cookie contents.

Start network monitoring **before** Firefox. In addition to the harness, use a VM gateway and Windows connection and resolver tracing that covers attempted connections, including denied attempts, loopback, TCP, UDP, IPv4, IPv6 and encrypted DNS. Use separate observer endpoints for A, B, the ordinary Firefox proxy C, controlled DNS and destination. Use fresh hostnames per trial. Distinguish the proxy host's resolution from destination resolution. Verify that every sensor sees an intentional positive control at the actual port. Reset counters before each measurement. The built-in DoH server detects only queries to that server. Accepted sockets alone do not account for unsuccessful connections.

## Repeat the automated cases

Use a new process and new profile for every test. The browser scripts generate their own disposable profiles. These commands exercise temporary installation only. Preserve the configured Firefox default for each case. The driver deliberately allows Firefox system access to its child process to test the settings page and address bar. Run it in an isolated VM without untrusted local clients.

```powershell
function Invoke-ContainerTrial {
    param([string]$Label, [string]$Script, [string[]]$Flags)
    $log = Join-Path $Out.FullName $Label
    & $Python $Script --firefox $FF --addon $Addon --certutil $NSS @Flags > "$log.json" 2> "$log.err"
    "$Label,$LASTEXITCODE" | Add-Content (Join-Path $Out.FullName 'exits.csv')
}
$Driver = 'tests/browser/product.py'
foreach ($case in 'control','hint-control','navigate','inherit','redirect','cookies','native','settings','unknown','stall-once','stall-assign','stall-deny','missing','denied','preconnect') {
    Invoke-ContainerTrial $case $Driver @('--case',$case,'--doh')
}
foreach ($protocol in 'http','https','socks4','socks5') {
    Invoke-ContainerTrial "accounts-$protocol" $Driver @('--case','accounts','--doh','--protocol',$protocol)
}
foreach ($protocol in 'http','https','socks5') {
    Invoke-ContainerTrial "invalid-$protocol" $Driver @('--case','invalid','--protocol',$protocol,'--default-c','--doh')
}
foreach ($protocol in 'http','https') {
    Invoke-ContainerTrial "forward-$protocol" 'tests/protocols/forward.py' @('--protocol',$protocol,'--auth','--rotate','--origin-401')
    Invoke-ContainerTrial "reuse-$protocol" 'tests/browser/reuse.py' @('--protocol',$protocol,'--version','2')
}
foreach ($case in 'stop-b','timeout-b') {
    Invoke-ContainerTrial "$case-direct" $Driver @('--case',$case,'--doh','--observe','120')
    Invoke-ContainerTrial "$case-default" $Driver @('--case',$case,'--doh','--default-c','--observe','120')
}
Invoke-ContainerTrial 'normal' $Driver @('--case','navigate','--normal','--default-c','--doh')
Invoke-ContainerTrial 'warm' 'tests/browser/warm.py' @('--doh')
Invoke-ContainerTrial 'reverse' 'tests/browser/default_cache.py' @('--doh','--remove')
Invoke-ContainerTrial 'typed' 'tests/browser/address.py' @()
Invoke-ContainerTrial 'paste' 'tests/browser/address.py' @('--paste')
Invoke-ContainerTrial 'inherit' 'tests/browser/address.py' @('--inherit')
Invoke-ContainerTrial 'address-rules' 'tests/browser/address.py' @('--rules')
Invoke-ContainerTrial 'private' 'tests/browser/private.py' @()
foreach ($case in 'middle','popup','noopener','post','frame') {
    Invoke-ContainerTrial $case 'tests/browser/actions.py' @('--case',$case)
}
& $Python tests/ui_smoke.py --firefox $FF --addon $Addon
```

Repeat with direct and default C configurations, default and zero speculative limit in disposable profiles, and a fresh name per trial. Include longer observation periods through the actual timeout and delayed retry horizon. Configure a separate working default HTTPS proxy for CONNECT fallback controls and prove it receives an ordinary HTTPS request. The built-in default C configuration tests HTTP. Independently test wrong TLS host, untrusted certificate, timeout, non-listening proxy and a running proxy stopped without editing settings. Verify no proxy downgrade or direct fallback.

## Manual and signed-profile acceptance

Keep the following cases separate. Capture the effective tab ID, cookie store, browser color, source URL and store, intended action, rule-tester result, browser event order and endpoint observations. Use synthetic URLs and test-only data. Inspect the menus from browser chrome as well as the popup document.

| Case | Procedure and required result |
|---|---|
| Existing profile | Seed a separate test profile before installation with Work and Personal, cookies, site data and a Firefox site-specific assignment. Disable other container managers. Confirm identities, data and the native entry survive installation and upgrade. Test competing targets and inheritance. Verify the Firefox target and its proxy win. In the disposable profile remove the test association and confirm the saved local assignment takes over. |
| Rules | Try mixed case, IDN, trailing dot, IPs, single labels, overlapping exact and broad rules, disabled entries and separate hosted tenants. Change several selected rows under a search filter, bulk-delete, and inspect unaffected rows. Compare tester and live destinations. |
| Source and inheritance | In Work using A, assign the destination to Personal using B. Click, middle-click, type, paste, bookmark, open from an external program, and open popups with and without an opener. Add global inheritance and repeat from both Work and No Container. Verify Work wins with inheritance and a known Work source. Without a named source, verify Personal wins. Remove both rules. From Work, verify Work and A with the limit off, then No Container and Firefox settings with it on, including for sibling subdomains. No automatic chooser should appear. |
| Limit and manual choice | Test both limit states with unassigned siblings, an assigned source, an inheritance-only destination and an explicit No Container exception. Attempt a disallowed Work reopen. Neither reopen menu should offer No Container. Verify that selecting Work never creates inheritance and that a valid override expires on the initial hop. |
| Redirects and forms | Route through an unrelated unassigned host and back to a callback. Check each hop before commit. Try both 302 and method-preserving 307/308 cases. Block unsafe body transfers without replay or conversion. |
| Stalls | Hold a server response while the old document remains. Prove the original socket is still open, then use each menu. Verify closure and one retry. Try a broad losing assignment with a stronger Personal rule. Save both and retry in Personal only while pending. Test a new destination while the menu is open, creation failure, undo and tab closure. Test pre-existing rules separately from new rules. |
| Accounts and connections | Alternate two accounts at one endpoint under the same realm, including concurrent and warm traffic, a stale default-proxy login, and an ordinary request after deleting the protected profile. Exercise a shared profile, a clone, a password change and a deleted identity. Test an established socket before, during and after a change. Close old tabs. Record whether old connections survived. |
| Other channels | Assign the asset host differently and load labeled frames, scripts, images, downloads, workers and WebSockets. Exercise WebRTC and HTTP/3. Measure DNS-prefetch, preconnect, prerender and requests without tab IDs. Treat unattributable traffic as unresolved. |
| Preferences and private mode | Test normal, partially disabled, enterprise-locked and later changed prediction settings. Confirm no writes by the extension on install, disable or removal. Open a private window, verify ordinary browser networking and ensure the extension neither handles private clicks nor transfers a URL to a normal tab. |
| Signed restart | Follow the [signing procedure](../README.md#signing-and-installation). In a persistent **test** profile verify a genuine restart, restore, background wake, startup with an external protected URL, a proxy offline before startup, handler loss, delayed storage and revoked permissions. Compare successful proxy logins after restart. Check that the signed extension loads with the intended permissions. |
| Restore | Export, inspect for secret fields, restore into a second clean profile with name and ID conflicts, and explicitly map or create every identity. Verify blocked authenticated profiles until each is supplied separately. Test invalid data and failed creation. Verify original data and rule sets remain intact on rejection. |

Use [Mozilla's restart testing guide](https://extensionworkshop.com/documentation/develop/testing-persistent-and-restart-features/). A temporary extension cannot establish restart protection. For each protected destination any local lookup, direct attempt, alternate proxy or wrong account is a failure, even if a later request succeeds. If the detector lacks coverage, record the case as unverified. Keep affected traffic blocked wherever the API permits and obtain an owner decision before changing the requirements.
