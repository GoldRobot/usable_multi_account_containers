"""Verify Firefox assignments created by Mozilla's extension survive its disable and restart."""
import argparse
import json
from pathlib import Path
from types import SimpleNamespace
import uuid

from firefox import browser_process, disposable_directory, manifest_for
from lab import Lab, require, until
from scenarios import check_priority, configure, remove_native
from signed_install import ID, browser_window, install

MAC = '@testpilot-containers'
MAC_VERSION = '8.4.1'


def verify_addon(b, win, addon_id, version, enabled, temporary=False):
    state = b.evaluate(win, """(async () => {
        const {AddonManager:M} = ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs");
        const a = await M.getAddonByID(%s);
        return a && {version:a.version, active:a.isActive, disabled:a.userDisabled,
            temporary:a.temporarilyInstalled, signed:a.isCorrectlySigned &&
            a.signedState > M.SIGNEDSTATE_MISSING};
    })()""" % json.dumps(addon_id))
    require(state and state['version'] == version and state['active'] is enabled and
            state['disabled'] is not enabled and state['temporary'] is temporary and
            (temporary or state['signed']), f'Unexpected add-on state for {addon_id}: {state}')
    print(f'PASS: {addon_id} {state}', flush=True)


def assign_then_disable(b, win, mac, mac_uuid, lab):
    install(b, win, mac, MAC)
    verify_addon(b, win, MAC, MAC_VERSION, True)
    require(not b.message(op='state')['associations'], 'Expected no existing Firefox assignments')
    tab = b.new()
    b.go(tab, f'moz-extension://{mac_uuid}/options.html')
    # Use MAC's own "Always open" handler. Its store key appends nonstandard
    # ports, so assign the host before exercising it on the local test port.
    target = b.stores['B']
    command = dict(method='setOrRemoveAssignment', url='https://' + lab.hosts['a'] + '/',
                   userContextId=target.removeprefix('firefox-container-'), value=False)
    b.evaluate(tab, f'browser.runtime.sendMessage({json.dumps(command)})')
    until(lambda: any(a['site'] == lab.hosts['a'] and a['cookieStoreId'] == target
                      for a in b.message(op='state')['associations']), 'MAC assignment in Firefox')
    b.call('browsingContext.close', context=tab)
    b.evaluate(win, """(async () => {
        const {AddonManager:M} = ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs");
        await (await M.getAddonByID(%s)).disable();
        return true;
    })()""" % json.dumps(MAC))
    verify_addon(b, win, MAC, MAC_VERSION, False)


def run(ff, xpi, mac, profile, lab, candidate):
    version = manifest_for(xpi)['version']
    ids = {key: str(uuid.uuid4()) for key in (ID, MAC)}
    prefs = {
        'extensions.webextensions.uuids': json.dumps(ids),
        # Firefox stores the associations even without browser-driven tab switching.
        'privacy.containers.switchDuringNavigation.enabled': False,
        'browser.shell.checkDefaultBrowser': False,
        'browser.startup.homepage_override.mstone': 'ignore',
        'network.captive-portal-service.enabled': False,
        'network.connectivity-service.enabled': False,
        'network.dns.localDomains': ','.join(lab.hosts.values()),
        'network.trr.mode': 5,
        'network.proxy.type': 0,
    }
    (profile/'user.js').write_text(''.join(f'user_pref({json.dumps(k)}, {json.dumps(v)});\n'
                                          for k, v in prefs.items()), encoding='utf-8')
    lab.start()
    lab.controls()
    args = SimpleNamespace(case='mac', protocol='http', normal=False)
    for restart in (False, True):
        with browser_process(ff, profile, ids[ID], lab=lab, restart=restart) as b:
            win = browser_window(b)
            print('Firefox', b.evaluate(win, 'Services.appinfo.version'), 'restart', restart, flush=True)
            require(not b.evaluate(win, 'Services.prefs.getBoolPref("privacy.containers.switchDuringNavigation.enabled")'),
                    'Browser tab switching must be off to test the extension independently')
            if candidate:
                b.install(xpi)
            else:
                if not restart:
                    install(b, win, xpi)
                b.ui = b.new()
                b.go(b.ui, b.extension + 'ui/options.html')
            verify_addon(b, win, ID, version, True, candidate)
            if not restart:
                configure(b, lab, args)
                stores = b.stores.copy()
                saved = b.message(op='state')['settings']
                assign_then_disable(b, win, mac, ids[MAC], lab)
                check_priority(b, lab, 'mac-disabled', 'B')
            else:
                b.stores = stores
                verify_addon(b, win, MAC, MAC_VERSION, False)
                check_priority(b, lab, 'mac-disabled-after-restart', 'B')
                remove_native(b, lab)
                check_priority(b, lab, 'firefox-assignment-removed', 'A')
            require(b.message(op='state')['settings'] == saved, 'Extension rules or proxy profiles changed')
    paths = {'mac-disabled', 'mac-disabled-after-restart', 'firefox-assignment-removed'}
    require([e['endpoint'] for e in lab.hits(kind='request') if e['path'] in paths] == ['B', 'B', 'A'],
            'Unexpected requests or delayed fallback')
    print('PASS: Firefox won with MAC disabled, also after restart. Removing the Firefox assignment restored A.',
          flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--firefox', required=True, type=Path)
    parser.add_argument('--addon', required=True, type=Path)
    parser.add_argument('--mac', required=True, type=Path)
    parser.add_argument('--candidate', action='store_true', help='Use a temporary UMAC build before signing')
    args = parser.parse_args()
    with disposable_directory() as profile, Lab() as lab:
        run(args.firefox.resolve(), args.addon.resolve(), args.mac.resolve(), profile, lab, args.candidate)
