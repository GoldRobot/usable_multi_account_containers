"""ROUTE-004 / NET-006. Firefox service worker pass-through over loopback SOCKS5."""
import argparse
import json
from pathlib import Path

from firefox import session
from lab import Lab, require, tls_context, until
from scenarios import configure, tab_for
from signed_install import browser_window


def trial(b, lab, args):
    win = browser_window(b)
    print('Firefox', b.evaluate(win, 'Services.appinfo.version'))
    # The driver owns a fresh Firefox profile. Trust only the generated lab
    # CA in that profile, including on Windows where certutil is not NSS.
    lab.socks_tls = tls_context(lab.root, lab.hosts.values())
    pem = (lab.root / 'ca.crt').read_text()
    ca = ''.join(line for line in pem.splitlines() if not line.startswith('---'))
    b.evaluate(win, """(()=>{
        const db=Components.classes["@mozilla.org/security/x509certdb;1"]
            .getService(Components.interfaces.nsIX509CertDB);
        db.addCertFromBase64(%s, "CT,,", "Temporary lab root");
        return true;
    })()""" % json.dumps(ca))
    b.install(args.addon)
    configure(b, lab, args)
    store = b.stores['A']

    def ui(expr):
        return b.evaluate(b.ui, expr)

    def url(path):
        return lab.url('a', path).replace('http:', 'https:')

    ui("""(()=>{
        window.trace={};
        const filter={urls:['https://*.test/*'],types:['main_frame']};
        for(const ev of ['onBeforeRedirect','onCompleted','onErrorOccurred']){
            browser.webRequest[ev].addListener(d=>{
                const t=trace[d.tabId]??={};
                if(ev==='onBeforeRedirect' && d.statusCode===0 && d.url===d.redirectUrl)
                    t.internal=d.requestId;
                if(ev==='onErrorOccurred') t.error=d.error;
                if(ev==='onCompleted') t.done=d.requestId;
            },filter);
        }
        return true;
    })()""")
    start = len(lab.hits())
    ui('browser.tabs.create({active:true,cookieStoreId:%s,url:%s}).then(t=>t.id)' %
       (json.dumps(store), json.dumps(url('home'))))
    source, ctx = tab_for(b, url('home'), 'A', foreground=True)
    b.call('browsingContext.activate', context=ctx)
    b.evaluate(ctx, "navigator.serviceWorker.register('/worker.js').then(()=>true)")
    until(lambda: b.evaluate(ctx, "navigator.serviceWorker.ready.then(r=>r.active?.state==='activated')"),
          'service worker activation')

    for group in ('local', 'firefox'):
        if group == 'firefox':
            association = dict(site=lab.hosts['a'], cookieStoreId=store)
            ui('browser.contextualIdentities.setSiteAssociation(%s)' % json.dumps(association))
            until(lambda: association in b.message(op='state')['associations'], 'Firefox rule')
            state = b.message(op='state')
            settings = state['settings']
            rule = next(r for r in settings['assignments'] if r['host'] == lab.hosts['a'])
            rule['target'] = b.stores['B']
            b.message(op='save', settings=settings, revision=state['revision'])
        for visit in range(2):
            if visit or group == 'firefox':
                b.call('browsingContext.reload', context=ctx, wait='complete')
                require(b.evaluate(ctx, '!!navigator.serviceWorker.controller'), 'Worker did not control list')
            path = f'topic-{group}-{visit}'
            x, y = b.evaluate(ctx, """(()=>{
                const a=document.querySelector('#a');
                a.href='/%s';
                const r=a.getBoundingClientRect();
                return [Math.floor(r.x+r.width/2),Math.floor(r.y+r.height/2)];
            })()""" % path)
            for click in range(1, 5):
                before = ui('browser.tabs.query({}).then(ts=>ts.map(t=>t.id))')
                b.call('input.performActions', context=ctx, actions=[dict(type='pointer', id='mouse',
                       parameters=dict(pointerType='mouse'), actions=[dict(type='pointerMove', x=x, y=y),
                       dict(type='pointerDown', button=1), dict(type='pointerUp', button=1)])])
                tab = until(lambda: ui('browser.tabs.query({}).then(ts=>ts.find(t=>!%s.includes(t.id))?.id)'
                                       % json.dumps(before)), 'background tab')
                outcome = until(lambda: ui('trace[%s]?.error || trace[%s]?.done ? trace[%s] : null' %
                                           (tab, tab, tab)), 'request outcome')
                if outcome.get('done'):
                    until(lambda: not b.message(op='current', tabId=tab).get('pending'), 'UMAC completion')
                message = b.message(op='current', tabId=tab)
                hits = [e['endpoint'] for e in lab.hits(path=path)]
                print(group, visit, click, outcome, hits, message.get('notice'))
                require(outcome.get('internal') and outcome.get('done') == outcome['internal'],
                        'Worker handoff failed or did not run')
                require(not message.get('notice') and not message.get('pending'), 'Spurious failure')
                until(lambda: ui("""browser.tabs.get(%s).then(t=>!t.active && t.status==='complete' &&
                    t.cookieStoreId===%s && t.url===%s && t.title==='A')""" %
                    (tab, json.dumps(store), json.dumps(url(path)))), 'correct topic document')
                require(hits == ['A'] * click, 'Wrong endpoint or duplicate GET')
                require(ui('browser.tabs.get(%s).then(t=>t.active)' % source), 'Source lost focus')
    events = lab.hits()[start:]
    require(any(e['kind']=='handshake' and e['endpoint']=='A' for e in events), 'No SOCKS5 handshake')
    require(not any(e['endpoint'] in ('direct', 'B', 'C') for e in events), 'Alternate route')
    print('PASS: 16 middle clicks with local and Firefox rules, reloads and service worker through A')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--firefox', required=True, type=Path)
    parser.add_argument('--addon', default=Path('src'), type=Path)
    args = parser.parse_args()
    args.addon, args.firefox = args.addon.resolve(), args.firefox.resolve()
    args.case, args.protocol = 'worker', 'socks5'
    args.default_c = args.doh = args.normal = args.no_speculation = args.headed = False
    with Lab() as lab, session(lab, args) as browser:
        trial(browser, lab, args)
