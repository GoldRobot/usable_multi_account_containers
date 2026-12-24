"""NET-005. Concurrent real requests, a dropped page, and a working fallback detector."""
import argparse
import json
from pathlib import Path
import time

from firefox import session
from firefox_priority import MAC, MAC_VERSION, verify_addon
from lab import IP, Lab, require, until
from scenarios import configure
from signed_install import browser_window, install


def mozilla_container(b, win, lab, addon):
    """Signed reference extension alone, in a separate disposable profile."""
    install(b, win, addon, MAC)
    verify_addon(b, win, MAC, MAC_VERSION, True)
    # Set the optional proxy permission before the add-on registers listeners.
    b.evaluate(win, """(async()=>{
        const {AddonManager:M}=ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs");
        const {ExtensionPermissions:P}=ChromeUtils.importESModule("resource://gre/modules/ExtensionPermissions.sys.mjs");
        const a=await M.getAddonByID(%s);
        await a.disable();
        await P.add(a.id,{permissions:["proxy"],origins:[]});
        await a.enable();
        return true;
    })()""" % json.dumps(MAC))
    verify_addon(b, win, MAC, MAC_VERSION, True)
    b.ui = b.new()
    b.go(b.ui, b.extension + 'options.html')
    require(b.evaluate(b.ui, 'browser.permissions.contains({permissions:["proxy"]})'), 'MAC proxy permission')
    store = b.evaluate(b.ui, "browser.contextualIdentities.query({}).then(cs=>cs[0].cookieStoreId)")
    entry = dict(cookieStoreId=store, proxy=dict(type='http', host=IP, port=lab.port('A')))
    b.evaluate(b.ui, 'browser.storage.local.set({proxifiedContainersKey:[%s]})' % json.dumps(entry))
    return store


def trial(b, lab, args):
    win = browser_window(b)
    print('Firefox', b.evaluate(win, 'Services.appinfo.version'), 'browser route',
          'proxy C' if args.default_c else 'direct', 'with', 'MAC' if args.mozilla else 'UMAC')
    if args.mozilla:
        store = mozilla_container(b, win, lab, args.addon)
    else:
        b.install(args.addon)
        configure(b, lab, args)
        store = b.stores['A']

    def ui(expr):
        return b.evaluate(b.ui, expr)

    def state(tab):
        return b.message(op='current', tabId=tab)

    def new(path):
        url = lab.url('a', path)
        return ui('browser.tabs.create({active:false,cookieStoreId:%s,url:%s}).then(t=>t.id)' %
                  (json.dumps(store), json.dumps(url)))

    def hit(path):
        return [r['endpoint'] for r in lab.hits(path=path)]

    def error(tab):
        return ui('window.errors[%s]' % tab)

    def badge(tab):
        return ui('browser.browserAction.getBadgeText({tabId:%s})' % tab)

    def loaded(tab, path, endpoint='A'):
        return ui("""browser.tabs.get(%s).then(t=>t.status==='complete' &&
            t.url===%s && t.cookieStoreId===%s && t.title===%s)""" %
                  (tab, json.dumps(lab.url('a', path)), json.dumps(store), json.dumps(endpoint)))

    def popup(expr):
        return ui("""(()=>{
            const view=browser.extension.getViews({type:'popup'})[0];
            if (!view) return null;
            const $=s=>view.document.querySelector(s);
            return (%s);
        })()""" % expr)

    # Capture Firefox's actual error independently from the popup and server.
    ui("""(()=>{
        window.errors={};
        window.attempts={};
        browser.webRequest.onBeforeRequest.addListener(d=>{
            (attempts[d.tabId]??=[]).push(d.requestId);
        }, {urls:['<all_urls>'],types:['main_frame']});
        browser.webRequest.onErrorOccurred.addListener(d=>{errors[d.tabId]=d.error;},
            {urls:['<all_urls>'],types:['main_frame']});
        return true;
    })()""")

    def report(tab, path):
        print('CONTROL:', path, 'server hits', hit(path), 'top-level request IDs',
              ui('window.attempts[%s]' % tab), 'error', error(tab))

    lab.drop_once.add('transient')
    single = new('transient')
    until(lambda: loaded(single, 'transient') or error(single), 'transient drop')
    report(single, 'transient')
    require(hit('transient') and set(hit('transient')) == {'A'}, 'Container did not use A')
    if not args.mozilla:
        require(not state(single).get('notice') and not badge(single), 'Warning after successful recovery')
    default = 'C' if args.default_c else 'direct'
    lab.drop_paths.update(['drop-one', 'drop-two'])
    paths = ['ok-one', 'drop-one', 'ok-two', 'drop-two', 'ok-three', 'ok-four']
    tabs = {path:new(path) for path in paths}
    for path, tab in tabs.items():
        if path in lab.drop_paths:
            until(lambda: error(tab) or (args.mozilla and loaded(tab, path, default)), 'Firefox outcome for '+path)
        else:
            until(lambda: loaded(tab, path), 'page loaded on A for '+path)
            if not args.mozilla:
                require(not state(tab).get('notice') and not badge(tab), 'Warning leaked to a sibling')
        if args.mozilla and path in lab.drop_paths:
            require('A' in hit(path), 'No initial attempt on proxy A')
            continue
        require(hit(path) and set(hit(path)) == {'A'}, 'Unexpected route '+path+' '+str(hit(path)))
    tab, sibling = tabs['drop-one'], tabs['drop-two']
    print('CONTROL: six same-host tabs, four loaded on A, two dropped')
    report(tab, 'drop-one')
    report(sibling, 'drop-two')
    if args.mozilla:
        lab.drop_paths.clear()
        time.sleep(0.65)
        report(tab, 'drop-one')
        lab.stop_proxy('A')
        offline = new('proxy-offline')
        until(lambda: error(offline) or loaded(offline, 'proxy-offline', default), 'MAC with offline proxy A')
        report(offline, 'proxy-offline')
        return
    current = state(tab)
    print('CONTROL: failed tab', error(tab), current.get('notice'), 'retry', current.get('canRetry'),
          'badge', repr(badge(tab)))
    require(error(tab) in current.get('notice', '') and current.get('canRetry'),
            'Missing Firefox code or retry')
    until(lambda: badge(tab) == '!', 'failed tab badge')
    require(current.get('url') == lab.url('a', 'drop-one'), 'Lost failed URL')
    ui('browser.tabs.update(%s,{active:true}).then(()=>true)' % tab)
    ui('browser.browserAction.openPopup().then(()=>true)')
    until(lambda: popup("!!$('#retry') && !$('#retry').disabled"), 'Retry in toolbar')
    require(error(tab) in popup("$('#content').innerText"), 'Firefox code not visible')
    require(popup("$('.url').textContent") == lab.url('a', 'drop-one'), 'Wrong address in toolbar')
    lab.drop_paths.clear()
    count = len(hit('drop-one'))
    time.sleep(0.65)
    require(len(hit('drop-one')) == count, 'Unrequested retry')
    require(badge(tab) == '!', 'Badge lost after displaying error page')
    popup("($('#retry').click(),true)")
    until(lambda: loaded(tab, 'drop-one') and not badge(tab), 'retry on A, cleared badge')
    require(len(hit('drop-one')) == count+1 and set(hit('drop-one')) == {'A'}, 'Retry route or count')
    require(not state(tab).get('notice') and not state(tab).get('canRetry'), 'Old warning survived')
    require(badge(sibling) == '!' and state(sibling).get('canRetry'), 'Other failure lost')
    print('PASS: Retry in the same tab, one GET through A, other warning untouched')
    ui('browser.tabs.update(%s,{url:%s}).then(()=>true)' % (sibling, json.dumps(lab.url('a', 'recovered'))))
    until(lambda: loaded(sibling, 'recovered') and not badge(sibling), 'manual recovery')
    require(not state(sibling).get('notice'), 'Manual navigation kept a warning')

    # C and the direct origin are both reachable. A is now offline.
    lab.stop_proxy('A')
    offline = new('proxy-offline')
    until(lambda: error(offline), 'offline proxy error')
    report(offline, 'proxy-offline')
    failed = state(offline)
    require(failed.get('canRetry') and error(offline) in failed.get('notice', ''), 'Offline diagnostics')
    ui('delete window.errors[%s]' % offline)
    b.message(op='retry', tabId=offline, token=failed['token'], revision=failed['revision'])
    until(lambda: error(offline) and state(offline).get('canRetry') and
          state(offline)['token'] != failed['token'], 'another genuine error on retry')
    require(not hit('proxy-offline'), 'Proxy bypass on initial load or retry')
    print('PASS: manual recovery and offline retry blocked without browser proxy C or direct', error(offline))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--firefox', required=True, type=Path)
    parser.add_argument('--addon', default=Path('src'), type=Path)
    parser.add_argument('--mozilla', action='store_true', help='Compare signed Multi-Account Containers')
    args = parser.parse_args()
    args.addon, args.firefox = args.addon.resolve(), args.firefox.resolve()
    args.case, args.protocol = 'failures', 'http'
    args.doh = args.normal = args.no_speculation = args.headed = False
    for args.default_c in (True, False):
        with Lab() as lab, session(lab, args) as browser:
            trial(browser, lab, args)
