"""Ask the real Firefox AddonManager to validate, install and restart a signed XPI."""
import argparse
import json
from pathlib import Path
import uuid

from firefox import browser_process, disposable_directory, manifest_for
from lab import require, until

ID = 'usable-multi-account-containers@goldrobot'


def browser_window(b):
    return until(lambda: next((c['context'] for c in b.call('browsingContext.getTree',
        **{'moz:scope': 'chrome', 'maxDepth': 0})['contexts']
        if c['url'].endswith('browser.xhtml')), None), 'Firefox window')


def install(b, win, xpi, addon_id=ID):
    result = b.evaluate(win, """(async () => {
        const {AddonManager:M} = ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs");
        const install = await M.getInstallForURL(%s, {id:%s});
        if (install.error) return M.errorToString(install.error);
        if (!install.addon?.isCorrectlySigned || install.addon.appDisabled)
            return "unsigned or incompatible XPI";
        await install.install();
        return "installed";
    })()""" % (json.dumps(xpi.as_uri()), json.dumps(addon_id)))
    require(result == "installed", f"Firefox declined the signed install: {result}")


def toolbar_limits(b, settings, *, read_only=False, toggle=None):
    """Compare every real popup row with its Firefox identity and stored limit."""
    def popup(expr):
        return b.evaluate(b.ui, """(()=>{
            const view=browser.extension.getViews({type:'popup'})[0];
            if (!view) return null;
            const rows=Array.from(view.document.querySelectorAll('#containers [data-store]'));
            return (%s);
        })()""" % expr)

    b.evaluate(b.ui, 'browser.tabs.getCurrent().then(t=>browser.tabs.update(t.id,{active:true})).then(()=>true)')
    until(lambda: b.evaluate(b.ui, '!document.hidden'), 'visible Settings tab')
    b.evaluate(b.ui, 'browser.browserAction.openPopup().then(()=>true)')
    expected = [[c['id'], c['limit'], read_only, False] for c in settings['containers'] if not c.get('missing')]
    rows = until(lambda: popup("""rows.length && rows.map(r=>[r.dataset.store,r.querySelector('input').checked,
        r.querySelector('input').disabled,r.querySelector('button').disabled])"""), 'container rows in toolbar')
    require(rows == expected, 'Toolbar identities, limits or read-only controls differ from settings')
    if toggle:
        index = [row[0] for row in expected].index(toggle)
        popup('(rows[%d].querySelector("input").click(),true)' % index)
        until(lambda: any(c['id'] == toggle and c['limit'] != expected[index][1]
                          for c in b.message(op='state')['settings']['containers']), 'popup edit stored')
    popup('view.close()')
    until(lambda: not popup('true'), 'closed toolbar')
    print('PASS SET-010 toolbar rows match saved limits and write access', flush=True)


def check_limits(b, settings, version, limits):
    saved = {c['id']: c['limit'] for c in settings['containers'] if not c.get('missing')}
    for source, limited in limits.items():
        require(saved.get(source) is limited, 'Container limit changed or lost its identity')
        route, = b.message(op='test', input=dict(sourceId=source, url='https://unmatched.test/'))['routes']
        expected = source if version >= (0, 2, 8) and not limited else 'firefox-default'
        require(not route['blocked'] and route['target'] == expected, 'Unexpected unmatched site route')
    print('PASS: both container limits and unmatched routes verified in the offline tester.', flush=True)


def check_install(b, win, version, rule, *, seed=False, check_label=False, seed_default=False, limits=None):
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
    if check_label:
        label = b.evaluate(b.ui, "document.getElementById('extension-version')?.textContent")
        require(label == 'Version ' + version, f'Wrong version in Settings: {label!r}')
        print('PASS: Settings shows', label, flush=True)
    state = b.message(op='state')
    s = state['settings']
    current = tuple(map(int, version.split('.')))
    supports_default = current >= (0, 2, 5)
    if seed:
        require(not s.get('assignmentDefault'), 'Fresh profile unexpectedly selected a default')
        containers = [c for c in s['containers'] if not c.get('missing')]
        rule['target'] = containers[0]['id']
        if limits is not None:
            require(len(containers) >= 2 and all(c['limit'] is False for c in containers[:2]),
                    'Expected two unrestricted containers on fresh install')
            containers[1]['limit'] = True
            limits.update({c['id']: c['limit'] for c in containers[:2]})
        if supports_default and seed_default:
            s['assignmentDefault'] = rule['target']
        s['assignments'].append(rule)
        s = b.message(op='save', settings=s, revision=state['revision'])['settings']
    require(any(rule.items() <= a.items() for a in s['assignments']),
            'The disposable profile lost its test rule or changed its target')
    if limits is not None:
        check_limits(b, s, current, limits)
        if current >= (0, 2, 9):
            toolbar_limits(b, s)
    if supports_default:
        expected = rule['target'] if seed_default else None
        require(s.get('assignmentDefault') == expected, 'Unexpected new-rule default')
        print('PASS: new-rule default', 'retained by identity' if seed_default else 'unset on upgrade', flush=True)
    if not seed and current >= (0, 2, 2):
        def visible():
            return b.evaluate(b.ui, """(() => {
                const f = document.querySelector('[data-source][aria-pressed=true]');
                const rows = [...document.querySelectorAll('tbody tr[data-umac-id]')];
                return f?.dataset.source === 'both' && rows.some(r => r.dataset.umacId === %s);
            })()""" % json.dumps(rule['id']))

        until(visible, 'Both sources selected with the original UMAC assignment visible')
        print('PASS: Settings defaults to Both and shows the saved assignment.', flush=True)
    print('PASS: Firefox reports an active, signed, persistent installation of', version,
          'and the synthetic rule and container match.', flush=True)


def run(ff, xpi, profile, *, upgrade=None, rule_enabled=True):
    version = manifest_for(xpi)['version']
    # Older standalone update trials keep their original fixtures.
    limits = {} if tuple(map(int, version.split('.'))) >= (0, 2, 7) else None
    browser_uuid = str(uuid.uuid4())
    rule = dict(id=str(uuid.uuid4()), host='umac-check.test', mode='exact', enabled=rule_enabled)
    seed_default = not upgrade or (rule_enabled and tuple(map(int,version.split('.'))) >= (0,2,5))
    if upgrade and tuple(map(int,version.split('.'))) >= (0,2,5):
        rule.update(host='www.umac-check.example.org',mode='domain')
        print('CONTROL: preserve the original www domain and ID across update and restart', flush=True)
    print('Synthetic site assignment:', 'enabled' if rule_enabled else 'saved but inactive', flush=True)
    prefs = {'extensions.webextensions.uuids': json.dumps({ID: browser_uuid}),
             'browser.shell.checkDefaultBrowser': False,
             'browser.startup.homepage_override.mstone': 'ignore',
             'datareporting.policy.dataSubmissionEnabled': False,
             'network.captive-portal-service.enabled': False,
             'network.connectivity-service.enabled': False}
    if upgrade:
        prefs.update({'extensions.update.enabled': True, 'extensions.update.autoUpdateDefault': True})
    (profile/'user.js').write_text(''.join(f'user_pref({json.dumps(k)}, {json.dumps(v)});\n'
                                           for k, v in prefs.items()))
    with browser_process(ff, profile, browser_uuid) as b:
        win = browser_window(b)
        install(b, win, xpi)
        check_install(b, win, version, rule, seed=True, seed_default=seed_default, limits=limits)
        if upgrade:
            b.call('browsingContext.close', context=b.ui)
            version = upgrade(b, win)
            check_install(b, win, version, rule, check_label=True, seed_default=seed_default, limits=limits)
    print('Restarting Firefox in the same profile without installing anything.', flush=True)
    with browser_process(ff, profile, browser_uuid, restart=True) as b:
        check_install(b, browser_window(b), version, rule, check_label=bool(upgrade),
                      seed_default=seed_default, limits=limits)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--firefox', required=True, type=Path)
    parser.add_argument('--addon', required=True, type=Path)
    args = parser.parse_args()
    with disposable_directory() as profile:
        run(args.firefox.resolve(), args.addon.resolve(), profile)
