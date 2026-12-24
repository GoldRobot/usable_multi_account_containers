"""NET-005. Concurrent real requests, a dropped page, and a working fallback detector."""
import argparse
import json
from pathlib import Path
import time

from firefox import session
from lab import Lab, require, until
from scenarios import configure
from signed_install import browser_window


def trial(b, lab, args):
    win = browser_window(b)
    print('Firefox', b.evaluate(win, 'Services.appinfo.version'))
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

    def loaded(tab, path):
        return ui("""browser.tabs.get(%s).then(t=>t.status==='complete' &&
            t.url===%s && t.cookieStoreId===%s && t.title==='A')""" %
                  (tab, json.dumps(lab.url('a', path)), json.dumps(store)))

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
        browser.webRequest.onErrorOccurred.addListener(d=>{errors[d.tabId]=d.error;},
            {urls:['<all_urls>'],types:['main_frame']});
        return true;
    })()""")
    lab.drop_paths.update(['drop-one', 'drop-two'])
    paths = ['ok-one', 'drop-one', 'ok-two', 'drop-two', 'ok-three', 'ok-four']
    tabs = {path:new(path) for path in paths}
    for path, tab in tabs.items():
        if path in lab.drop_paths:
            until(lambda: error(tab), 'real Firefox error for '+path)
        else:
            until(lambda: loaded(tab, path), 'page loaded on A for '+path)
            require(not state(tab).get('notice') and not badge(tab), 'Warning leaked to a sibling')
        require(hit(path) and set(hit(path)) == {'A'}, 'Unexpected route '+path+' '+str(hit(path)))
    tab, sibling = tabs['drop-one'], tabs['drop-two']
    print('CONTROL: six same-host tabs, four loaded on A, two dropped',
          [(p, hit(p), error(t)) for p, t in tabs.items()])
    current = state(tab)
    print('CONTROL: failed tab', error(tab), current.get('notice'), 'retry', current.get('canRetry'))
    require(error(tab) in current.get('notice', '') and current.get('canRetry') and badge(tab) == '!',
            'Missing Firefox code or retry')
    require(current.get('url') == lab.url('a', 'drop-one'), 'Lost failed URL')
    ui('browser.tabs.update(%s,{active:true}).then(()=>true)' % tab)
    ui('browser.browserAction.openPopup().then(()=>true)')
    until(lambda: popup("!!$('#retry') && !$('#retry').disabled"), 'Retry in toolbar')
    require(error(tab) in popup("$('#content').innerText"), 'Firefox code not visible')
    lab.drop_paths.clear()
    count = len(hit('drop-one'))
    time.sleep(0.65)
    require(len(hit('drop-one')) == count, 'Unrequested retry')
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
    args = parser.parse_args()
    args.addon, args.firefox = args.addon.resolve(), args.firefox.resolve()
    args.case, args.protocol, args.default_c = 'failures', 'http', True
    args.doh = args.normal = args.no_speculation = args.headed = False
    with Lab() as lab, session(lab, args) as browser:
        trial(browser, lab, args)
