"""Loopback-only GET, CONNECT and cache reuse probe for proxy-supplied headers."""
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
    for label, p in zip('AB', settings['profiles']):
        username, password = lab.accounts[label]
        p.update(port=lab.port('A'), auth='password', username=username, password=password)
    browser.message(op='save', revision=state['revision'], settings=settings)
    lab.require_auth = True
    obs = []
    for index, owner in enumerate('ABAB'):
        path = 'protected-' + str(index)
        secure = index >= 2
        url = lab.url(owner.lower(), path)
        marker = len(lab.hits())
        lab.record('runner', 'protected', owner=owner, secure=secure)
        browser.go(blank if index == 0 else browser.new_source(),
                   url.replace('http:', 'https:') if secure else url, 'none')
        until(lambda: [v for v in lab.hits()[marker:] if v['kind'] in ('connect','request')],
              'first proxy attempt')
        tab_for(browser, url.replace('http:', 'https:') if secure else url, owner)
        if secure:
            target = lab.hits(endpoint='origin', path=path)
            require(len(target)==1 and not target[0]['account'] and not target[0]['originAuth'],
                    'Unexpected origin credentials or missing TLS origin')
        hits = [v for v in lab.hits()[marker:] if v['endpoint'] != 'origin' and v['kind'] in ('connect','request')]
        obs.append(all(v['endpoint']=='A' and v['account']==owner for v in hits))
    state = browser.message(op='state')
    settings = state['settings']
    for p in settings['profiles']:
        p['auth'] = 'none'
        p.pop('username', None)
        p.pop('password', None)
    browser.message(op='save', revision=state['revision'], settings=settings)
    lab.require_auth = False
    lab.record('runner', 'anonymous')
    browser.go(browser.new_source(), lab.url('a','anonymous'),'none')
    until(lambda: lab.hits(endpoint='A', path='anonymous'), 'anonymous GET')
    time.sleep(args.observe)
    require(not any(e['account'] or e['originAuth'] for e in lab.hits(path='anonymous')),
            'Anonymous GET inherited login')
    require(all(obs), 'Wrong or absent account on initial GET or CONNECT')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--firefox', required=True, type=Path)
    parser.add_argument('--addon', type=Path, default=Path('dist/umac-0.1.0.xpi'))
    parser.add_argument('--doh', action='store_true')
    parser.add_argument('--protocol', choices=['http','https'], default='https')
    parser.add_argument('--certutil', default='certutil')
    parser.add_argument('--observe', type=float, default=2.0)
    args = parser.parse_args()
    args.addon = args.addon.resolve()
    args.case, args.default_c = 'connect', False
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
