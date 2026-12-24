"""NET-006. Distinguish a missing proxy selection from an unreachable SOCKS5 server."""
import argparse
import json
from pathlib import Path
import time

from firefox import session
from lab import Lab, require, until
from scenarios import configure


def fallback(b, lab, args):
    default = 'C' if args.default_c else 'direct'

    def url(path):
        return lab.url('a', path)

    def hits(path):
        return [r['endpoint'] for r in lab.hits(path=path)]

    def ui(expr):
        return b.evaluate(b.ui, expr)

    def new(path):
        return ui('browser.tabs.create({active:false,cookieStoreId:%s,url:%s}).then(t=>t.id)' %
                  (json.dumps(b.stores['A']), json.dumps(url(path))))

    def current(tab):
        return b.message(op='current', tabId=tab)

    # Prove this browser really can reach the same host via the default route.
    b.go(b.initial_context(), url('default-control'))
    require(hits('default-control') == [default], 'Default route control failed')
    start = len(lab.hits())
    b.install(args.addon)
    configure(b, lab, args)
    good = new('protected-control')
    until(lambda: hits('protected-control') == ['A'] and not current(good).get('pending'), 'healthy SOCKS5')
    print('CONTROL: browser default', default, 'and required proxy A both reachable')

    # Inject a lost selection for one synthetic URL. Firefox resolves its
    # actual global route. Keep the real blocking listeners and metadata.
    test_url = json.dumps(url('substitution'))
    ui("""(()=>{
        const g=browser.extension.getBackgroundPage().guard;
        const select=g.proxy;
        window.checked={};
        g.proxy=function(d){
            const route=select(d);
            if(d.type==='main_frame' && d.url===%s){
                checked.selected=route?.[0]?.port;
                return undefined;
            }
            return route;
        };
        window.restore=()=>{g.proxy=select};
        browser.webRequest.onBeforeRequest.addListener(d=>{
            if(d.url===%s) checked.observed=d.proxyInfo?.port || 'direct';
        },{urls:['<all_urls>'],types:['main_frame']});
        browser.webRequest.onErrorOccurred.addListener(d=>{
            if(d.url===%s) checked.error=d.error;
        },{urls:['<all_urls>'],types:['main_frame']});
        return true;
    })()""" % (test_url, test_url, test_url))
    try:
        tab = new('substitution')
        until(lambda: ui('checked.observed') and (ui('checked.error') or hits('substitution')),
              'Firefox default route and result')
        checked = ui('checked')
        print('CONTROL: selected, reported and outcome', checked)
        require(checked.get('selected') == lab.port('A'), 'No selection of SOCKS5')
        require(checked['observed'] == (lab.port('C') if args.default_c else 'direct'),
                'Firefox did not report the substituted default')
        rejected = current(tab)
        require(checked.get('error') and 'identity' in rejected.get('notice', '') and
                not rejected.get('canRetry') and not hits('substitution'), 'UMAC missed the route change')
    finally:
        ui('restore()')
    print('PASS: rejected injected substitution to', default, 'before a destination request')

    # No injection here. Let Firefox try the configured proxy while it is
    # offline, then explicitly retry. No alternate endpoint may get a GET.
    lab.stop_proxy('A')
    offline = new('offline')
    until(lambda: current(offline).get('canRetry') or hits('offline'), 'offline SOCKS5 result')
    failed = current(offline)
    require(failed.get('canRetry') and not hits('offline'), 'Fallback on initial request')
    b.message(op='retry', tabId=offline, token=failed['token'], revision=failed['revision'])
    until(lambda: (current(offline).get('canRetry') and current(offline)['token'] != failed['token'])
          or hits('offline'), 'second SOCKS5 error')
    time.sleep(0.5)
    protected = [e for e in lab.hits()[start:] if e.get('host') == lab.hosts['a'] and e['kind'] == 'request']
    require([(e['endpoint'], e['path']) for e in protected] == [('A', 'protected-control')],
            'Unexpected fallback, delayed request or duplicate GET')
    print('PASS: no fallback to', default, 'on outage or retry.', current(offline).get('notice'))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--firefox', required=True, type=Path)
    parser.add_argument('--addon', default=Path('src'), type=Path)
    args = parser.parse_args()
    args.addon, args.firefox = args.addon.resolve(), args.firefox.resolve()
    args.case, args.protocol = 'fallback', 'socks5'
    args.doh = args.normal = args.no_speculation = args.headed = False
    for args.default_c in (True, False):
        with Lab() as lab, session(lab, args) as browser:
            fallback(browser, lab, args)
