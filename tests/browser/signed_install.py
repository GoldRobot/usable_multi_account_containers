"""Ask the real Firefox AddonManager to validate, install and restart a signed XPI."""
import argparse
import json
import os
from pathlib import Path
import subprocess as sp
import tempfile
import uuid

from firefox import Browser, manifest_for
from lab import require, until
from websockets.sync.client import connect

ID = 'usable-multi-account-containers@goldrobot'


def check_launch(ff, profile, browser_uuid, version, marker, xpi=None):
    port_file = profile/'WebDriverBiDiServer.json'
    port_file.unlink(missing_ok=True)
    proc = sp.Popen([ff, '--headless', '--no-remote', '--profile', profile,
                     '--remote-debugging-port', '0', 'about:blank'],
                    env={**os.environ, 'MOZ_REMOTE_ALLOW_SYSTEM_ACCESS': '1'},
                    stdout=sp.DEVNULL, stderr=sp.DEVNULL)
    try:
        def port():
            require(proc.poll() is None, 'Test Firefox stopped during launch')
            try:
                return json.loads(port_file.read_bytes())['ws_port']
            except (FileNotFoundError, json.JSONDecodeError):
                return None

        url = f'ws://127.0.0.1:{until(port, "test browser", 40)}/session'
        with connect(url, proxy=None, open_timeout=10, close_timeout=2) as ws:
            b = Browser(ws, None, browser_uuid)
            b.call('session.new', capabilities={})
            win = until(lambda: next((c['context'] for c in b.call('browsingContext.getTree',
                **{'moz:scope': 'chrome', 'maxDepth': 0})['contexts']
                if c['url'].endswith('browser.xhtml')), None), 'Firefox window')
            if xpi:
                result = b.evaluate(win, """(async () => {
                    const {AddonManager:M} = ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs");
                    const install = await M.getInstallForURL(%s, {id:%s});
                    if (install.error) return M.errorToString(install.error);
                    if (!install.addon?.isCorrectlySigned || install.addon.appDisabled)
                        return "unsigned or incompatible XPI";
                    await install.install();
                    return "installed";
                })()""" % (json.dumps(xpi.as_uri()), json.dumps(ID)))
                require(result == "installed", f"Firefox declined the signed install: {result}")
            # Ask the browser that performed the install to report signature and version.
            js = """(async () => {
                const {AddonManager:M} = ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs");
                const a = await M.getAddonByID(%s);
                return a && {version:a.version, active:a.isActive, temporary:a.temporarilyInstalled,
                  signed:a.isCorrectlySigned && a.signedState > M.SIGNEDSTATE_MISSING &&
                    [M.SIGNEDSTATE_SIGNED, M.SIGNEDSTATE_PRELIMINARY].includes(a.signedState)};
            })()""" % json.dumps(ID)

            def installed():
                a = b.evaluate(win, js)
                if a and a['version'] == version and a['active']:
                    require(a.get('signed') and a.get('temporary') is False,
                            'Firefox did not confirm a persistent, Mozilla-signed add-on')
                    return True
                return False

            until(installed, f'active signed install of {ID} {version}', 35)
            b.ui = b.new()
            b.go(b.ui, b.extension + 'ui/options.html')
            state = b.message(op='state')
            s = state['settings']
            if xpi:
                target = next(c['id'] for c in s['containers'] if not c.get('missing'))
                s['assignments'].append(dict(id=marker, host='umac-check.test', mode='exact',
                                             enabled=True, target=target))
                s = b.message(op='save', settings=s, revision=state['revision'])['settings']
            require(any(a['id'] == marker and a['host'] == 'umac-check.test' and a['enabled']
                        for a in s['assignments']), 'The disposable profile lost its test rule')
            print('PASS: Firefox reports an active, signed, persistent installation of', version,
                  'and the synthetic rule is present.', flush=True)
            b.call('browser.close')
        require(proc.wait(timeout=30) == 0, 'Test Firefox did not exit cleanly')
    finally:
        if proc.poll() is None:
            proc.terminate()
            try:
                proc.wait(timeout=10)
            except sp.TimeoutExpired:
                proc.kill()
                proc.wait()


def run(ff, xpi, profile):
    version = manifest_for(xpi)['version']
    browser_uuid, marker = str(uuid.uuid4()), str(uuid.uuid4())
    prefs = {'extensions.webextensions.uuids': json.dumps({ID: browser_uuid}),
             'browser.shell.checkDefaultBrowser': False,
             'browser.startup.homepage_override.mstone': 'ignore',
             'datareporting.policy.dataSubmissionEnabled': False,
             'network.captive-portal-service.enabled': False,
             'network.connectivity-service.enabled': False}
    (profile/'user.js').write_text(''.join(f'user_pref({json.dumps(k)}, {json.dumps(v)});\n'
                                           for k, v in prefs.items()))
    check_launch(ff, profile, browser_uuid, version, marker, xpi)
    check_launch(ff, profile, browser_uuid, version, marker)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--firefox', required=True, type=Path)
    parser.add_argument('--addon', required=True, type=Path)
    args = parser.parse_args()
    with tempfile.TemporaryDirectory() as td:
        run(args.firefox.resolve(), args.addon.resolve(), Path(td).resolve())
