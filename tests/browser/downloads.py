"""Exercise Firefox's own download channels with active site rules and proxies."""
import argparse
import json
from pathlib import Path

from firefox import manifest_for, session
from firefox_priority import verify_addon
from lab import Lab, require, until
from product import calibrate
from scenarios import configure
from signed_install import browser_window, install, ID


def download(b, win, url, store, browser_owned):
    # Use Firefox's download service, so even the named request has no tab.
    context = 0 if store == 'firefox-default' else int(store.removeprefix('firefox-container-'))
    result = b.evaluate(win, """(async () => {
        const {Downloads} = ChromeUtils.importESModule("resource://gre/modules/Downloads.sys.mjs");
        const target = PathUtils.join(PathUtils.profileDir, "trial-" + Services.uuid.generateUUID() + ".txt");
        const source = {url: %s, userContextId: %d};
        if (!%s) {
            source.loadingPrincipal = Services.scriptSecurityManager.createContentPrincipal(
                Services.io.newURI(source.url), {userContextId: source.userContextId});
        }
        const item = await Downloads.createDownload({source, target});
        try {
            await item.start();
            return item.succeeded && await IOUtils.readUTF8(target);
        } catch (e) { return String(e); }
    })()""" % (json.dumps(url), context, json.dumps(browser_owned)))
    return result


def trials(b, lab, win):
    default = 'firefox-default'
    a, other = b.stores['A'], b.stores['B']
    for store, tag in [(a, 'A'), (default, 'B')]:
        cookie = dict(storeId=store, name='lab', value=tag, url=lab.url('b', 'cookie'), path='/', sameSite='lax')
        b.evaluate(b.ui, f'browser.cookies.set({json.dumps(cookie)}).then(c=>c.storeId)')
    # Only observe webRequest. A second proxy listener could change Firefox's choice.
    b.evaluate(b.ui, """(() => {
        window.seen = [];
        browser.webRequest.onBeforeRequest.addListener(d => {
            window.seen.push([d.url, d.tabId, d.cookieStoreId]);
        }, {urls:["<all_urls>"]});
        return true;
    })()""")

    def check(host, path, store, expected, browser_owned=False):
        start = len(lab.hits(kind='request'))
        url = lab.url(host, path)
        result = download(b, win, url, store, browser_owned)
        actual = [(r['path'], r['endpoint'], r['cookie'], r['account'])
                  for r in lab.hits(kind='request')[start:]]
        print('Download', path, store, 'observed', actual, flush=True)
        require(actual == expected, f'Unexpected route, cookies or credentials for {path}: {result!r}')
        require(f'<title>{expected[-1][1]}</title>' in result, 'Wrong saved content')
        if not browser_owned:
            require([url, -1, store] in b.evaluate(b.ui, 'window.seen'), 'Missing tabless download observation')

    check('b', 'named', a, [('named', 'A', 'A', None)])
    check('b', 'local', default, [('local', 'B', 'B', None)])
    check('other', 'unassigned', default, [('unassigned', 'C', None, None)])
    check('a', 'redirect', default, [('redirect', 'A', None, None), ('land', 'B', 'B', None)])
    check('a', 'redirect', a, [('redirect', 'A', None, None), ('land', 'A', 'A', None)])
    native = dict(site=lab.hosts['a'], cookieStoreId=other)
    b.evaluate(b.ui, f'browser.contextualIdentities.setSiteAssociation({json.dumps(native)})')
    until(lambda: any(n['site'] == native['site'] and n['cookieStoreId'] == other
                      for n in b.message(op='state')['associations']), 'Firefox site assignment')
    check('a', 'native', default, [('native', 'B', None, None)])
    check('a', 'named-wins', a, [('named-wins', 'A', None, None)])
    check('other', 'browser.xpi', default, [('browser.xpi', 'C', None, None)], browser_owned=True)
    check('a', 'assigned.xpi', default, [('assigned.xpi', 'B', None, None)], browser_owned=True)

    state = b.message(op='state')
    settings = state['settings']
    user, password = lab.accounts['B']
    settings['profiles'][1].update(auth='password', username=user, password=password)
    b.message(op='save', settings=settings, revision=state['revision'])
    lab.require_auth = True
    check('b', 'authenticated', default, [('authenticated', 'B', 'B', 'B')])
    print('PASS: saved files, named and default cookies, Firefox priority, redirects and proxy login', flush=True)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--firefox', required=True, type=Path)
    parser.add_argument('--addon', required=True, type=Path)
    parser.add_argument('--signed', action='store_true')
    args = parser.parse_args()
    args.addon = args.addon.resolve()
    args.case, args.protocol, args.default_c = 'navigate', 'http', True
    args.headed = args.no_speculation = args.normal = args.doh = False
    with Lab() as lab, session(lab, args) as browser:
        calibrate(browser, lab, args)
        win = browser_window(browser)
        if args.signed:
            install(browser, win, args.addon)
            verify_addon(browser, win, ID, manifest_for(args.addon)['version'], True)
            browser.ui = browser.new()
            browser.go(browser.ui, browser.extension + 'ui/options.html')
        else:
            browser.install(args.addon)
        configure(browser, lab, args)
        trials(browser, lab, win)


if __name__ == '__main__':
    main()
