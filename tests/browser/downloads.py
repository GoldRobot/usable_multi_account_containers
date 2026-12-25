"""Exercise Firefox's own download channels with active site rules and proxies."""
import argparse
import json
from pathlib import Path

from firefox import manifest_for, session
from firefox_priority import verify_addon
from lab import Lab, require, until
from product import calibrate
from scenarios import check_empty_destination, configure, tab_for
from signed_install import browser_window, install, ID


def download(b, win, url, store, browser_owned):
    return download_result(b, win, url, store, browser_owned)[1]


def download_result(b, win, url, store, browser_owned):
    """Keep Firefox's success flag independent of the file contents or error text."""
    # Use Firefox's download service, so even the named request has no tab.
    context = 0 if store == 'firefox-default' else int(store.removeprefix('firefox-container-'))
    return b.evaluate(win, """(async () => {
        const {Downloads} = ChromeUtils.importESModule("resource://gre/modules/Downloads.sys.mjs");
        const target = PathUtils.join(PathUtils.profileDir, "trial-" + Services.uuid.generateUUID() + ".txt");
        const source = {url: %s, userContextId: %d};
        if (!%s) {
            source.loadingPrincipal = Services.scriptSecurityManager.createContentPrincipal(
                Services.io.newURI(source.url), {userContextId: source.userContextId});
        }
        const item = await Downloads.createDownload({source, target});
        let result;
        try {
            await item.start();
            result = item.succeeded && await IOUtils.readUTF8(target);
        } catch (e) { result = String(e); }
        return [item.succeeded, result];
    })()""" % (json.dumps(url), context, json.dumps(browser_owned)))


def click_downloads(b, lab, win):
    b.evaluate(win, """(()=>{
        Services.prefs.setIntPref("browser.download.folderList",2);
        Services.prefs.setStringPref("browser.download.dir",PathUtils.profileDir);
        Services.prefs.setBoolPref("browser.download.useDownloadDir",true);
        return true;
    })()""")
    source=lab.url('a','home')
    b.evaluate(b.ui,'browser.tabs.create({url:%s,cookieStoreId:%s}).then(t=>t.id)' %
               (json.dumps(source),json.dumps(b.stores['A'])))
    tab,ctx=tab_for(b,source,'A')
    b.call('browsingContext.activate',context=ctx)
    def ids():
        return b.evaluate(b.ui,'browser.tabs.query({}).then(ts=>ts.map(t=>t.id))')
    original=ids()
    for keep,keep_empty in ((True,True),(False,True),(True,False),(False,False)):
        state=b.message(op='state')
        state['settings']['keepOriginalTab']=keep
        state['settings']['keepEmptyDestinationTabs']=keep_empty
        # Exercise the empty destination created by a redirect out of A.
        next(c for c in state['settings']['containers'] if c['id']==b.stores['A'])['limit']=True
        b.message(op='save',settings=state['settings'],revision=state['revision'])
        for button in (0,1):
            name=f'attachment-{int(keep)}-{int(keep_empty)}-{button}'
            dest=lab.url('a','release-'+name)
            x,y=b.evaluate(ctx,"""(()=>{
                const link=document.querySelector('#b');
                link.href=%s;
                const r=link.getBoundingClientRect();
                return [Math.floor(r.x+r.width/2),Math.floor(r.y+r.height/2)];
            })()""" % json.dumps(dest))
            b.call('input.performActions',context=ctx,actions=[dict(type='pointer',id='mouse',
                parameters=dict(pointerType='mouse'),actions=[dict(type='pointerMove',x=x,y=y),
                dict(type='pointerDown',button=button),dict(type='pointerUp',button=button)])])
            until(lambda:b.evaluate(win,"""(async()=>{
                const file=PathUtils.join(PathUtils.profileDir,%s);
                return await IOUtils.exists(file) && await IOUtils.readUTF8(file)==='downloaded via C';
            })()""" % json.dumps(name+'.bin')), 'saved attachment in No Container',15)
            extra=check_empty_destination(b,original,keep_empty)
            require(b.evaluate(b.ui,'browser.tabs.query({active:true}).then(ts=>ts[0].id)')==tab and
                    b.evaluate(ctx,'location.href')==source, 'Lost active original tab')
            require([r['endpoint'] for r in lab.hits(path='release-'+name)]==['A'] and
                    [r['endpoint'] for r in lab.hits(path=name)]==['C'],'Wrong download route')
            if keep_empty:
                b.evaluate(b.ui,f'browser.tabs.remove({extra})')
            print('PASS: saved redirected attachment, button',button,'keep original',keep,
                  'keep empty destination',keep_empty,flush=True)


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
        click_downloads(browser, lab, win)
        trials(browser, lab, win)


if __name__ == '__main__':
    main()
