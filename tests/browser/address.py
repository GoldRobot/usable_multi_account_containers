"""Type into Firefox's real address bar in a disposable, headless BiDi lab."""
import argparse
import json
import sys
from pathlib import Path
import time

from firefox import manifest_for, session
from lab import Lab, require, until
from product import calibrate
from scenarios import assign_shared, configure, follow, tab_for
from signed_install import browser_window, install, ID
from firefox_priority import verify_addon


def send_keys(browser, win, steps):
    browser.call('input.performActions', context=win, actions=[
        dict(type='key', id='typing', actions=[dict(type=t, value=k) for t, k in steps])])


def submit(browser, win, dest, paste=False):
    # Focus only. WebDriver sends actual key actions and Return to browser chrome.
    browser.evaluate(win, "(gURLBar.select(),true)")
    until(lambda: browser.evaluate(win, "document.activeElement===gURLBar.inputField"), 'address bar focus')
    browser.lab.record('runner', 'paste' if paste else 'typing')
    if paste:
        # In this disposable, headless browser copy only the synthetic URL.
        browser.evaluate(win, """(() => {
          const temp=document.createElementNS('http://www.w3.org/1999/xhtml','input');
          document.documentElement.append(temp);
          temp.value=DEST;
          temp.select();
          if (!document.execCommand('copy')) throw Error('Copy unavailable');
          temp.remove();
          gURLBar.select();
          return true;
        })()""".replace('DEST', json.dumps(dest)))
        send_keys(browser, win, [('keyDown','\ue009'),('keyDown','v'),('keyUp','v'),('keyUp','\ue009')])
    else:
        send_keys(browser, win, [(t, c) for c in dest for t in ('keyDown', 'keyUp')])
    require(browser.evaluate(win, 'gURLBar.value') == dest, 'Firefox address input mismatch')
    browser.lab.record('runner', 'submit')
    send_keys(browser, win, [('keyDown','\ue007'),('keyUp','\ue007')])


def rules(browser, lab, win, ctx, observe):
    browser.stores['default'] = 'firefox-default'
    start = len(lab.hits())
    expected = []

    def limit(enabled):
        state = browser.message(op='state')
        settings = state['settings']
        work = next(c for c in settings['containers'] if c['id'] == browser.stores['A'])
        require(work['limit'] != enabled, 'Unexpected initial limit in Work')
        work['limit'] = enabled
        browser.message(op='save', settings=settings, revision=state['revision'])

    def check(host, path, owner, source=None, click=False, new_tab=False):
        if source:
            browser.call('browsingContext.activate', context=source)
        dest = lab.url(host, path)
        if click or new_tab:
            browser.evaluate(source, 'document.getElementById("b").href=' + json.dumps(dest))
            browser.evaluate(source, 'document.getElementById("b").target=' +
                             json.dumps('_blank' if new_tab else '_self'))
            follow(browser, source, 'b')
        else:
            submit(browser, win, dest)
        try:
            _, end = tab_for(browser, dest, owner, foreground=not new_tab)
        except AssertionError:
            # Report only synthetic request paths, endpoints and container IDs.
            recent = [(r['path'], r['endpoint']) for r in lab.hits()[start:] if r['kind'] == 'request']
            active = browser.evaluate(browser.ui, """browser.tabs.query({active:true,currentWindow:true})
                .then(([t])=>[t.cookieStoreId,t.status])""")
            print('Expected', path, owner, 'active', active, 'requests', recent, file=sys.stderr)
            raise
        if new_tab:
            require(end != source, 'Expected a separate tab for the link')
        endpoint = 'C' if owner == 'default' else owner
        expected.append((path, endpoint))
        title = browser.evaluate(end, 'document.title')
        require(title == endpoint, f'Unexpected response for {path}: {title!r}, expected {endpoint}')
        require(not any(t['url'].startswith(browser.extension+'choice.html#') for t in browser.tabs()),
                'Unexpected chooser for ' + path)
        return end

    def new_tab():
        until(lambda: browser.evaluate(browser.ui, """browser.tabs.query({active:true,currentWindow:true})
              .then(t=>t[0]?.url==='about:newtab')"""), 'Firefox start page')

    send_keys(browser, win, [('keyDown','\ue009'),('keyDown','t'),('keyUp','t'),('keyUp','\ue009')])
    new_tab()
    default = check('other', 'fresh', 'default')
    default = check('other', 'existing', 'default', default)
    # Use the same assigned starting page for both settings. A transfer
    # leaves the original in place, while an unrestricted click navigates it.
    limit(True)
    check('other', 'limited-tab', 'default', ctx, new_tab=True)
    check('other', 'limited-click', 'default', ctx, click=True)
    limit(False)
    check('other', 'unmatched-tab', 'A', ctx, new_tab=True)
    ctx = check('other', 'unmatched-click', 'A', ctx, click=True)
    ctx = check('other', 'unmatched-typed', 'A', ctx)
    submit(browser, win, lab.url('a', 'release-unmatched-hop'))
    _, ctx = tab_for(browser, lab.url('other', 'unmatched-hop'), 'A', foreground=True)
    expected.extend([('release-unmatched-hop', 'A'), ('unmatched-hop', 'A')])
    ctx = check('a', 'after-redirect', 'A', ctx)
    limit(True)
    ctx = check('shared', 'inherit', 'A', ctx)
    assign_shared(browser, lab)
    ctx = check('shared', 'home', 'A', ctx)
    ctx = check('shared', 'link', 'A', ctx, click=True)
    ctx = check('shared', 'no-source-container', 'B', default)
    ctx = check('a', 'assignment', 'A', ctx)
    check('other', 'neither', 'default', ctx)
    browser.message(op='open', id=browser.stores['A'])
    new_tab()
    ctx = check('shared', 'fresh-named', 'A')
    native = dict(site=lab.hosts['shared'], cookieStoreId=browser.stores['B'])
    browser.evaluate(browser.ui, f"browser.contextualIdentities.setSiteAssociation({json.dumps(native)})")
    until(lambda: browser.message(op='state')['associations'], 'Firefox site assignment')
    check('shared', 'firefox', 'B', ctx)

    # A redirects to B. The redirect must inherit A despite B's local assignment.
    state = browser.message(op='state')
    settings = state['settings']
    settings['inheritance'].append(dict(id='redirect', host=lab.hosts['b'], mode='exact', enabled=True))
    browser.message(op='save', settings=settings, revision=state['revision'])
    submit(browser, win, lab.url('a', 'redirect'))
    tab_for(browser, lab.url('b', 'land'), 'A', foreground=True)
    expected.extend([('redirect', 'A'), ('land', 'A')])

    # Get a genuine named source with no rule on either sibling via Reopen once.
    home = lab.url('other', 'home')
    submit(browser, win, home)
    tab_id, _ = tab_for(browser, home, 'default', foreground=True)
    expected.append(('home', 'C'))
    limit(False)
    current = browser.message(op='current', tabId=tab_id)
    browser.message(op='execute', tabId=tab_id, token=current['token'],
                    command=dict(kind='once', target=browser.stores['A']))
    _, ctx = tab_for(browser, home, 'A', foreground=True)
    expected.append(('home', 'A'))
    limit(True)
    check('sibling', 'same-site-limited', 'default', ctx, click=True)
    limit(False)
    check('sibling', 'same-site-unlimited', 'A', ctx, click=True)
    time.sleep(observe)
    rows = lab.hits()[start:]
    require(not any(r['kind'] == 'lookup' or r['endpoint'] == 'direct' for r in rows),
            'Destination DNS or direct traffic')
    actual = [(r['path'], r['endpoint']) for r in rows if r['kind'] == 'request']
    require(actual == expected, f'Wrong first route, duplicate or missing request: {actual}')
    print('PASS: first requests and container IDs matched for', actual, file=sys.stderr)


def upgrade_from_file(browser, lab, args):
    # Both files are downloaded and checked by CI. The automatic updater is
    # tested separately against the published feed, without this fallback.
    win = browser_window(browser)
    for index, package in enumerate((args.upgrade_from.resolve(), args.addon)):
        install(browser, win, package)
        version = manifest_for(package)['version']
        verify_addon(browser, win, ID, version, True)
        browser.ui = browser.new()
        browser.go(browser.ui, browser.extension + 'ui/options.html')
        if index == 0:
            configure(browser, lab, args)
            saved = browser.message(op='state')['settings']
            saved.setdefault('keepOriginalTab', True)
            saved.setdefault('keepEmptyDestinationTabs', True)
            require(saved['profiles'] and saved['inheritance'] and any(r['enabled'] for r in saved['assignments']),
                    'Missing live settings in the starting release')
            browser.call('browsingContext.close', context=browser.ui)
        else:
            require(browser.message(op='state')['settings'] == saved, 'File upgrade changed settings')
            print('PASS: signed file upgrade preserved active rules, inheritance and proxy mappings', file=sys.stderr)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--firefox', required=True, type=Path)
    parser.add_argument('--addon', type=Path, default=Path('dist/umac-0.1.0.xpi'))
    parser.add_argument('--certutil', default='certutil')
    parser.add_argument('--upgrade-from', type=Path, help='Install a prior signed XPI and configure it before the signed file upgrade')
    parser.add_argument('--local-dns', action='store_true', help='Use loopback host mapping instead of the DoH lab')
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument('--inherit', '--ambiguous', action='store_true',
                      help='Type an inheritance-only site in a limited container')
    mode.add_argument('--rules', action='store_true', help='Exercise new and existing tabs and competing rules')
    mode.add_argument('--paste', action='store_true', help='Use the disposable headless browser clipboard')
    parser.add_argument('--observe', type=float, default=3)
    args = parser.parse_args()
    args.addon = args.addon.resolve()
    args.case, args.protocol, args.default_c = 'navigate', 'http', args.rules
    args.headed = args.no_speculation = args.normal = False
    args.doh = not args.local_dns
    require(args.observe > 0, 'Choose a positive observation duration')
    with Lab() as lab:
        lab.hosts['sibling'] = 'child.' + lab.hosts['other']
        try:
            with session(lab, args) as browser:
                blank = calibrate(browser, lab, args)
                if args.upgrade_from:
                    upgrade_from_file(browser, lab, args)
                else:
                    browser.install(args.addon)
                    configure(browser, lab, args)
                url = lab.url('a', 'home') + '?keep=1#visible'
                browser.go(blank, url, 'none')
                _, ctx = tab_for(browser, url, 'A')
                browser.call('browsingContext.activate', context=ctx)
                win = browser_window(browser)
                if args.rules:
                    return rules(browser, lab, win, ctx, args.observe)
                dest = lab.url('shared' if args.inherit else 'b', 'typed')
                start = len(lab.hits())
                submit(browser, win, dest, args.paste)
                owner = 'A' if args.inherit else 'B'
                tab_for(browser, dest, owner)
                time.sleep(args.observe)
                rows = lab.hits()[start:]
                wrong = {'direct', 'A', 'B', 'C'} - {owner}
                require(not any(e['kind']=='lookup' or e['endpoint'] in wrong
                                for e in rows), 'Destination DNS, direct or wrong-proxy traffic')
                require([e['endpoint'] for e in lab.hits(path='typed')] == [owner], 'Wrong first request')
        finally:
            print(json.dumps(lab.events, indent=1))


if __name__ == '__main__':
    main()
