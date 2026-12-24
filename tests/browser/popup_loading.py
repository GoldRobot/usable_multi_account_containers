"""ROUTE-005. Inspect Firefox's toolbar popup while a local server withholds its reply."""
import argparse
import json
from pathlib import Path
import threading

from address import send_keys
from firefox import manifest_for, session
from firefox_priority import verify_addon
from lab import Lab, require, until
from signed_install import browser_window, install, ID


def trial(b, lab, addon):
    win = browser_window(b)
    print('Firefox', b.evaluate(win, 'Services.appinfo.version'))
    existing = b.initial_context()
    b.go(existing, lab.url('other', 'before-install'))
    old = b.new()
    # Even wait=none can wait on a process switch for the very first navigation.
    # Return from BiDi before starting a request that deliberately never replies.
    b.evaluate(old, "(setTimeout(()=>location.assign(%s),0),true)" % json.dumps(lab.url('stall', 'stall')))
    until(lambda: 'stall' in lab.active, 'load that predates UMAC')
    if addon.is_dir():
        b.install(addon)
    else:
        install(b, win, addon)
        b.ui = b.new()
        b.go(b.ui, b.extension+'ui/options.html')
    verify_addon(b, win, ID, manifest_for(addon)['version'], True, addon.is_dir())

    def ui(expr):
        return b.evaluate(b.ui, expr)

    def popup(expr):
        return ui("""(()=>{
            const view=browser.extension.getViews({type:'popup'})[0];
            if (!view) return null;
            const $=s=>view.document.querySelector(s);
            return (%s);
        })()""" % expr)

    def show():
        result = ui("browser.browserAction.openPopup().then(()=>true,e=>e.message)")
        require(result is True, f'Firefox could not open toolbar popup: {result}')
        return until(lambda: popup("$('#content .stack') && $('#content').innerText"), 'popup contents')

    failures = []

    def check(ok, label):
        print('PASS' if ok else 'MISMATCH', label)
        if not ok:
            failures.append(label)

    b.call('browsingContext.activate', context=old)
    until(lambda: ui("browser.tabs.query({active:true,currentWindow:true}).then(([t])=>t.status)") == 'loading',
          'loading tab with no UMAC request')
    text = show()
    print('Before observation:', text.splitlines()[:4])
    check('Waiting for Firefox' in text and not popup("!!$('#once')"), 'waiting without a replay action')
    popup('view.close()')
    until(lambda: not popup('true'), 'popup closed')
    b.call('browsingContext.close', context=old)

    state = b.message(op='state')
    settings = state['settings']
    container = next(c for c in settings['containers'] if not c.get('missing'))
    store = container['id']
    settings['assignments'].append(dict(id='popup', host=lab.hosts['a'], mode='exact',
                                        target=store, enabled=True))
    b.message(op='save', settings=settings, revision=state['revision'])
    tab = ui('browser.tabs.create({active:true,cookieStoreId:%s}).then(t=>t.id)' % json.dumps(store))
    until(lambda: ui('browser.tabs.get(%s).then(t=>t.url)' % tab) == 'about:newtab', 'named New Tab')
    url = lab.url('a', 'popup-test')
    b.evaluate(win, "(gURLBar.select(),true)")
    until(lambda: b.evaluate(win, 'document.activeElement===gURLBar.inputField'), 'address bar focus')
    send_keys(b, win, [(t, c) for c in url for t in ('keyDown', 'keyUp')])
    require(b.evaluate(win, 'gURLBar.value') == url and not lab.hits(path='popup-test'),
            'Expected an address in Firefox with no request submitted')
    text = show()
    print('With a typed address:', text.splitlines()[:4])
    require(container['name'] in text and not popup("!!$('#once')") and not lab.hits(path='popup-test'),
            'Typing alone must never authorize a replay')
    check('No website request' in text and 'address bar' in text, 'named new tab explains address bar text')
    popup('view.close()')
    until(lambda: not popup('true'), 'popup closed')

    gate = threading.Barrier(2)
    lab.rendezvous['popup'] = gate
    ui('browser.tabs.update(%s,{url:%s}).then(()=>true)' % (tab, json.dumps(url)))
    until(lambda: gate.n_waiting == 1, 'server holding GET')
    text = show()
    require('Connecting to '+lab.hosts['a'] in text and popup("!!$('#once')"), 'Missing live GET controls')
    popup("""(()=>{
        $('summary').click();
        const select=$('details [name=target]');
        select.value=%s;
        select.dispatchEvent(new view.Event('input',{bubbles:true}));
        return true;
    })()""" % json.dumps(store))
    until(lambda: popup("!!$('.preview .route') && !$('#assign').disabled"), 'assignment preview')
    gate.wait(timeout=5)
    until(lambda: popup("$('.url')?.textContent===%s && !$('#content').innerText.includes('Connecting to')" %
                        json.dumps(url)), 'loaded hostname')
    check(popup("$('details').open && $('details [name=target]').value===%s && !$('#assign').disabled" %
                json.dumps(store)), 'same GET preserves draft and preview')
    check(popup("$('#status').hidden"), 'completion alone requires no review')
    require(len(lab.hits(path='popup-test')) == 1, 'The popup must not retry the page')
    popup('view.close()')
    until(lambda: not popup('true'), 'popup closed')
    existing_page(b, lab, existing, store, show, popup, ui, check)
    require(not failures, 'Missing popup behavior: '+', '.join(failures))


def existing_page(b, lab, existing, store, show, popup, ui, check):
    # This document loaded before installation. A history update changes the
    # address without giving the extension a top-level webRequest event.
    b.call('browsingContext.activate', context=existing)
    before = b.message(op='state')['settings']
    text = show()
    ready = popup("!!$('#once') && !!$('#assign')")
    check(ready and 'GET' in text, 'existing page offers explicit fresh GET commands')
    url = lab.url('other', 'current-address')+'?test=1#section'
    b.evaluate(existing, "(history.replaceState(null,'',%s),true)" % json.dumps(url))
    if ready:
        until(lambda: popup("$('.url')?.textContent") == url, 'changed address in the real popup')
        require(not lab.hits(path='current-address'), 'Preview fetched the address')
        popup("""(()=>{
            const select=$('.actions [name=target]');
            select.value=%s;
            if (!select.value) return false;
            $('#once').click();
            return true;
        })()""" % json.dumps(store))
        until(lambda: ui("""browser.tabs.query({active:true,currentWindow:true}).then(([t])=>
            t.status==='complete' && t.cookieStoreId===%s && t.url===%s)""" %
                         (json.dumps(store), json.dumps(url))), 'fresh GET in the selected container')
        require([hit['method'] for hit in lab.hits(path='current-address')] == ['GET'],
                'Expected a single fresh GET at the server')
        require(b.message(op='state')['settings'] == before, 'Reopen once changed settings')
        print('PASS current address, query, fragment and one GET in the chosen container')
    if popup('true'):
        popup('view.close()')
    until(lambda: not popup('true'), 'popup closed before POST')

    b.call('browsingContext.activate', context=existing)
    post = lab.url('other', 'submit-form')
    b.evaluate(existing, """(()=>{
        const f=document.createElement('form');
        f.method='post';
        f.action=%s;
        document.body.append(f);
        setTimeout(()=>f.submit(),0);
        return true;
    })()""" % json.dumps(post))
    until(lambda: ui("""browser.tabs.query({active:true,currentWindow:true}).then(([t])=>
        t.status==='complete' && t.url===%s)""" % json.dumps(post)), 'submitted form')
    text = show()
    check('Cannot replay' in text and not popup("!!$('#once, #assign')"), 'known POST remains blocked')
    require([hit['method'] for hit in lab.hits(path='submit-form')] == ['POST'], 'Form was replayed')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--firefox', required=True, type=Path)
    parser.add_argument('--addon', type=Path, default=Path('src'))
    args = parser.parse_args()
    args.addon, args.firefox = args.addon.resolve(), args.firefox.resolve()
    args.case, args.protocol = 'popup', 'http'
    args.no_speculation = args.doh = args.default_c = args.headed = False
    with Lab() as lab, session(lab, args) as browser:
        trial(browser, lab, args.addon)
