"""Test whether a product login is ever sent through ordinary Firefox networking.

The protected proxy and Firefox's default proxy deliberately use the same
loopback endpoint. Only generated credentials are used. No primer add-on.
"""
import argparse
import json
from pathlib import Path
import time

from firefox import session
from lab import Lab, require, until
from product import calibrate
from scenarios import configure, tab_for


def probe(browser, lab, blank, args):
    browser.install(args.addon)
    configure(browser, lab, args)
    state = browser.message(op='state')
    settings = state['settings']
    username, password = lab.accounts['A']
    settings['profiles'][0].update(port=lab.port('C'), auth='password',
                                   username=username, password=password)
    # This host explicitly opens in Firefox's ordinary context.
    next(r for r in settings['assignments'] if r['host'] == lab.hosts['b'])['target'] = 'firefox-default'
    browser.message(op='save', revision=state['revision'], settings=settings)

    lab.challenge_c = True
    protected = lab.url('a', 'protected')
    lab.record('runner', 'protected')
    browser.go(blank, protected, 'none')
    until(lambda: lab.hits(endpoint='C', path='protected', account='A'), 'product authentication')
    tab_for(browser, protected, 'A')
    labels = [r['account'] for r in lab.hits(endpoint='C', path='protected')]
    require(labels in ([None, 'A'], ['A']), 'Expected exactly one successful proxy login')
    lab.record('runner', 'protected-authenticated', challenged=len(labels)==2)

    lab.challenge_c = False
    if args.remove:
        state = browser.message(op='state')
        state['settings']['profiles'].pop(0)
        browser.message(op='save', revision=state['revision'], settings=state['settings'])
    lab.record('runner', 'ordinary', removed=args.remove)
    ordinary = lab.url('b', 'ordinary')
    browser.go(browser.new_source(), ordinary, 'none')
    until(lambda: lab.hits(endpoint='C', path='ordinary'), 'ordinary traffic via default proxy')
    require(browser.evaluate(browser.ui, f"""browser.tabs.query({{}}).then(tabs=>
       tabs.some(t=>t.url==={json.dumps(ordinary)} && t.cookieStoreId==='firefox-default'))"""),
       'Expected a normal Firefox tab')
    time.sleep(args.observe)
    require(not any(e['account'] or e['originAuth'] for e in lab.hits(path='ordinary')),
            'Ordinary browsing reused a product proxy login')
    require(not lab.hits(endpoint='direct', path='ordinary'), 'Ordinary route bypassed proxy C')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--firefox', required=True, type=Path)
    parser.add_argument('--addon', type=Path, default=Path('dist/umac-0.1.0.xpi'))
    parser.add_argument('--doh', action='store_true')
    parser.add_argument('--remove', action='store_true', help='Delete the profile before the normal request')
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
                probe(browser, lab, blank, args)
        finally:
            print(json.dumps(lab.events, indent=1))


if __name__ == '__main__':
    main()
