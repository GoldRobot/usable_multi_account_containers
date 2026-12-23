"""Regression for a browser account cached before extension installation.

Run from repository root with Python 3.12 and the browser lab prerequisites:
python tests/browser/warm.py --firefox /absolute/path/to/firefox --doh

The cache primer alone answers one loopback challenge and is removed before
installing the actual XPI. It generates no traffic outside the test names.
Only account *labels* and match booleans are reported.
"""
import argparse
import json
from pathlib import Path
import time

from firefox import session
from lab import Lab, require, until
from product import calibrate
from scenarios import configure


def prime(browser, lab):
    fixture = lab.root / 'primer'
    fixture.mkdir()
    host = lab.hosts['other']
    target = lab.url('other', 'prime')
    tunnel = lab.url('other', 'control-connect').replace('http:', 'https:')
    match = '*://' + host + '/*'
    manifest = {
        'manifest_version': 2, 'name': 'Temporary proxy cache control',
        'incognito': 'not_allowed', 'version': '1',
        'permissions': ['proxy', 'webRequest', 'webRequestBlocking', match],
        'background': {'scripts': ['prime.js']},
    }
    (fixture / 'manifest.json').write_text(json.dumps(manifest), encoding='utf-8')
    config = [*lab.accounts['A'], lab.port('C'), match, target, tunnel]
    code = """
    const [username,password,port,match,target,tunnel] = config;
    let used = false;
    browser.webRequest.onAuthRequired.addListener(d => {
      if (used || !d.isProxy || d.challenger.host !== '127.0.0.1' ||
          d.challenger.port !== port || d.url !== target || d.scheme !== 'basic')
        return {cancel:true};
      used = true;
      return {authCredentials:{username,password}};
    }, {urls:[match]}, ['blocking']);
    browser.proxy.onRequest.addListener(d => {
      if (d.url === tunnel) return [{type:'http',host:'127.0.0.1',port},null];
    }, {urls:[match]});
    browser.tabs.create({url:target});
    """
    (fixture / 'prime.js').write_text('const config=' + json.dumps(config) + ';' + code,
                                      encoding='utf-8')
    lab.challenge_c = True
    ext = browser.call('webExtension.install', extensionData={'type':'path','path':str(fixture)})
    until(lambda: lab.hits(endpoint='C', path='prime', account='A'), 'prime HTTP cache')
    lab.challenge_c = False
    browser.go(browser.new(), tunnel, 'none')
    until(lambda: lab.hits(endpoint='C', kind='connect', host=tunnel.split('/')[2], account='A'),
          'positive CONNECT account control')
    browser.call('webExtension.uninstall', extension=ext['extension'])
    lab.record('runner', 'primer-removed')


def probe(browser, lab, blank, args):
    browser.install(args.addon)
    configure(browser, lab, args)
    state = browser.message(op='state')
    settings = state['settings']
    settings['profiles'][1]['port'] = lab.port('C')
    require(settings['profiles'][1]['auth'] == 'none', 'Expected anonymous profile B')
    browser.message(op='save', revision=state['revision'], settings=settings)

    # Read-only observer. Do not retain request headers, proxyInfo or credentials.
    url = lab.url('b', 'after')
    tunnel = lab.url('b', 'secure').replace('http:', 'https:')
    selector = json.dumps([url, tunnel])
    browser.evaluate(browser.ui, """(() => {
        window.seen = [];
        const targets = """ + selector + """;
        browser.webRequest.onBeforeSendHeaders.addListener(d => {
            const index = targets.indexOf(d.url);
            if (index < 0 || !d.proxyInfo?.connectionIsolationKey ||
                d.proxyInfo.type !== 'http') return;
            window.seen.push({index,
                cached:d.requestHeaders.some(h=>h.name.toLowerCase()==='proxy-authorization')});
        }, {urls:['*://*.test/*']}, ['requestHeaders']);
        return true;
    })()""")
    start = len(lab.hits())
    lab.record('runner', 'probe')
    for index, destination in enumerate([url, tunnel]):
        browser.go(blank if index == 0 else browser.new(), destination, 'none')
        until(lambda: browser.evaluate(browser.ui, f'window.seen.some(e=>e.index==={index})'),
              'product header phase ' + str(index))
    seen = browser.evaluate(browser.ui, 'window.seen')
    lab.record('runner', 'observations', headers=seen)
    time.sleep(args.observe)  # Delayed fallback observation, not a readiness gate.
    events = lab.hits()[start:]
    require(all(v['cached'] for v in seen), 'No evidence of a warm proxy cache')
    require(not any(e['kind'] in ('connect', 'request', 'lookup') or
                    (e['endpoint'] in ('direct', 'A', 'B', 'C') and e['kind'] == 'accept')
                    for e in events), 'Protected traffic escaped after browser cache priming')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--firefox', required=True, type=Path)
    parser.add_argument('--addon', type=Path, default=Path('dist/umac-0.1.0.xpi'))
    parser.add_argument('--doh', action='store_true')
    parser.add_argument('--certutil', default='certutil')
    parser.add_argument('--observe', type=float, default=3.0)
    args = parser.parse_args()
    args.addon = args.addon.resolve()
    args.case, args.protocol, args.default_c = 'navigate', 'http', True
    args.headed = args.no_speculation = args.normal = False
    require(args.observe > 0, 'Choose a positive observation duration')
    with Lab() as lab:
        try:
            with session(lab, args) as browser:
                blank = calibrate(browser, lab, args)
                prime(browser, lab)
                probe(browser, lab, blank, args)
        finally:
            print(json.dumps(lab.events, indent=1))


if __name__ == '__main__':
    main()
