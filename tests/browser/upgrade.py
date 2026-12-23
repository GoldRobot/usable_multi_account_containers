"""Exercise a signed release's own public update URL with Firefox's periodic updater."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import time

from firefox import disposable_directory, manifest_for
from lab import require
from signed_install import ID, run

RELEASES = 'https://github.com/GoldRobot/usable_multi_account_containers/releases'
FEED = RELEASES + '/latest/download/updates.json'


def check_package(path, version, digest):
    actual = hashlib.sha256(path.read_bytes()).hexdigest()
    require(actual == digest, f'Unexpected XPI digest for {version}: {actual}')
    manifest = manifest_for(path)
    gecko = manifest['browser_specific_settings']['gecko']
    require(manifest['version'] == version and gecko['id'] == ID and gecko['update_url'] == FEED,
            'Unexpected release version, ID or update URL')
    print(f'PASS: {version} matches the GitHub release SHA-256 {actual} and update URL.', flush=True)


def background_update(b, win, target):
    # Observe the two original HTTPS requests. Ignore redirected, expiring asset URLs.
    # Only Firefox may fetch and install the new version. Do not call install() here.
    package = f'{RELEASES}/download/v{target}/umac-{target}.xpi'
    result = b.evaluate(win, """(async () => {
        const {AddonManager:M, AddonManagerPrivate:P} =
          ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs");
        const id = %s, feed = %s, packageURL = %s;
        const a = await M.getAddonByID(id);
        if (!M.updateEnabled || !M.shouldAutoUpdate(a)) return "Automatic updates disabled";
        const s = window.umacUpgrade = {feed:false, xpi:false};
        const observer = (channel, topic) => {
            const c = channel.QueryInterface(Ci.nsIHttpChannel);
            if (topic === "http-on-stop-request") {
                if (c.originalURI.spec === packageURL && c.status === Cr.NS_ERROR_PROXY_CONNECTION_REFUSED) {
                    const p = c.QueryInterface(Ci.nsIProxiedChannel).proxyInfo;
                    if (p?.connectionIsolationKey === "umac-denied")
                        s.blocked = "UMAC proxy guard refused the XPI download";
                }
                return;
            }
            const url = c.URI.spec;
            if (url === feed) s.feed = true;
            if (url === packageURL) s.xpi = true;
        };
        Services.obs.addObserver(observer, "http-on-modify-request");
        Services.obs.addObserver(observer, "http-on-stop-request");
        const listener = {
            onInstallEnded(i, addon) {
                if (addon.id === id) s.installed = addon.version;
            },
            onDownloadFailed(i) {
                if (i.existingAddon?.id === id) s.failure = "download " + i.error;
            },
            onInstallFailed(i) {
                if (i.existingAddon?.id === id) s.failure = "install " + i.error;
            }
        };
        M.addInstallListener(listener);
        P.backgroundUpdateCheck().then(() => s.finished = true, e => s.failure = e.name);
        return Services.appinfo.version;
    })()""" % (json.dumps(ID), json.dumps(FEED), json.dumps(package)))
    require(result and result[0].isdigit(), f'Cannot start Firefox update: {result}')
    print(f'Firefox {result} started its background update check with automatic updates enabled.', flush=True)
    deadline = time.monotonic() + 150
    previous = None
    while time.monotonic() < deadline:
        status = b.evaluate(win, 'window.umacUpgrade')
        if status != previous:
            print('Firefox update observations:', status, flush=True)
            previous = status
        if status.get('failure'):
            # The channel's stop notification can follow the install listener.
            time.sleep(0.5)
            final = b.evaluate(win, 'window.umacUpgrade')
            raise AssertionError(f'Firefox update failed: {final}')
        if status.get('installed'):
            require(status['installed'] == target and status['feed'] and status['xpi'],
                    f'Wrong upgrade or missing requests: {status}')
            print('PASS: Firefox requested', FEED, 'and installed', package, flush=True)
            return target
        time.sleep(0.5)
    raise AssertionError(f'Firefox did not auto-update to {target}: {previous}')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--firefox', required=True, type=Path)
    parser.add_argument('--addon', required=True, type=Path)
    parser.add_argument('--previous', required=True)
    parser.add_argument('--target', required=True)
    parser.add_argument('--previous-sha', required=True)
    parser.add_argument('--target-sha', required=True)
    parser.add_argument('--rule', choices=['inactive', 'enabled'], required=True)
    args = parser.parse_args()
    versions = [args.previous, args.target]
    require(all(re.fullmatch(r'[0-9]+\.[0-9]+\.[0-9]+', v) for v in versions), 'Invalid version')
    before, after = [tuple(map(int, v.split('.'))) for v in versions]
    require(before < after, 'Expected a newer release')
    check_package(args.addon, args.previous, args.previous_sha)
    with disposable_directory() as profile:
        run(args.firefox.resolve(), args.addon.resolve(), profile, rule_enabled=args.rule == 'enabled',
            upgrade=lambda b, win: background_update(b, win, args.target))
        check_package(profile/'extensions'/f'{ID}.xpi', args.target, args.target_sha)
