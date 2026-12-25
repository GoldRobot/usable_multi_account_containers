"""SET-010 and ROUTE-005. Exercise Firefox's toolbar and a pending page request."""
import argparse
import json
from pathlib import Path
import threading

from address import send_keys
from firefox import manifest_for, session
from firefox_priority import verify_addon
from lab import Lab, require, until
from signed_install import browser_window, install, ID


def container_actions(b, ui, show, popup):
    """Operate the actual toolbar from a blank, unassigned tab."""
    origin = ui('browser.tabs.create({active:true,url:"about:blank"}).then(t=>t.id)')
    for i in range(4):
        ui('browser.contextualIdentities.create({name:"Extra %d",icon:"circle",color:"purple"})' % i)
    identities = ui('browser.contextualIdentities.query({})')
    ids = [c['cookieStoreId'] for c in identities]
    until(lambda: [c['id'] for c in b.message(op='state')['settings']['containers']] == ids,
          'all Firefox containers in order')

    def tabs():
        return ui('browser.tabs.query({}).then(ts=>ts.map(t=>[t.id,t.cookieStoreId,t.url,t.active]))')

    def close():
        popup('view.close()')
        until(lambda: not popup('true'), 'popup closed')

    before = tabs()
    require(all(t[1] == 'firefox-default' for t in before), 'A container was already open')
    show()
    rows = popup("""Array.from(view.document.querySelectorAll('#containers [data-store]'),r=>[
        r.dataset.store,r.querySelector('input').checked,r.querySelector('input').getAttribute('aria-label'),
        r.querySelector('button').getAttribute('aria-label')])""")
    require(rows == [[c['cookieStoreId'], False, 'Limit '+c['name']+' to designated sites',
                     'Open a new tab in '+c['name']] for c in identities], 'SET-010 missing or wrong toolbar rows')
    until(lambda: popup("""Array.from(view.document.querySelectorAll('.store-icon')).every((n,i)=>
        n.style.maskImage.includes(%s[i]) && !!n.style.backgroundColor)""" %
                        json.dumps([c['iconUrl'] for c in identities])), 'Firefox icons and colours')
    require(popup("!$('[name=new]') && !$('#containers [aria-current=true]')"), 'Old dropdown or false highlight')
    last = '#containers [data-store="'+ids[-1]+'"]'

    def change(store, checked, via='input'):
        row = '#containers [data-store="'+store+'"]'
        selector = json.dumps(row+' '+via)
        popup("($(%s).click(),true)" % selector)
        until(lambda: popup("$(%s)?.checked===%s && !$(%s).disabled" %
                            (json.dumps(row+' input'), json.dumps(checked), json.dumps(row+' input'))) and
              any(c['id'] == store and c['limit'] is checked
                  for c in b.message(op='state')['settings']['containers']), 'saved limit and ready popup')

    scroll = popup("($('#containers').scrollTop=9999,$('#containers').scrollTop)")
    require(scroll > 0, 'Long list must scroll')
    change(ids[-1], True, 'label')
    change(ids[-2], True)
    change(ids[-2], False)
    require(popup("$('#containers').scrollTop") == scroll and tabs() == before,
            'Limit changes scrolled the list or affected an open tab')
    saved = b.message(op='export')['backup']
    require([c['id'] for c in saved['containers'] if c['limit']] == [ids[-1]], 'Wrong limit in backup')
    close()
    show()
    require(popup("$(%s).checked" % json.dumps(last+' input')), 'Saved limit lost after reopening popup')
    # Inject a refusal at the popup transport boundary and exercise the real error display.
    popup("""(()=>{
        const send=view.browser.runtime.sendMessage.bind(view.browser.runtime);
        view.browser.runtime.sendMessage=(m,...rest)=>m.op==='setLimit'
            ? Promise.resolve({error:'Test write refused'}) : send(m,...rest);
        return true;
    })()""")
    popup("($(%s).click(),true)" % json.dumps(last+' input'))
    until(lambda: popup("$('#status').textContent.includes('Test write refused') && $(%s)?.checked" %
                        json.dumps(last+' input')), 'failed save restores confirmed value')
    require(tabs() == before and b.message(op='export')['backup'] == saved, 'Refusal changed settings or tabs')
    close()
    show()
    popup("($(%s).click(),true)" % json.dumps(last+' button'))
    until(lambda: not popup('true'), 'new tab closes toolbar')
    after = tabs()
    created = [t for t in after if t[0] not in {old[0] for old in before}]
    require(len(after) == len(before)+1 and len(created) == 1 and created[0][1] == ids[-1] and created[0][3],
            'Plus must open exactly one active tab in the selected container')
    require(b.message(op='export')['backup'] == saved, 'Opening a tab changed settings')
    show()
    require(popup("$('#containers [aria-current=true]')?.dataset.store") == ids[-1], 'Current row not highlighted')
    close()
    ui('browser.tabs.remove(%s).then(()=>true)' % json.dumps([created[0][0], origin]))
    print('PASS SET-010 all rows from No Container, saved limits, scrolling, refusal, backup and one new tab')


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
    check(popup("!!$('#containers [data-store] input')"), 'SET-010 list available during loading')
    popup('view.close()')
    until(lambda: not popup('true'), 'popup closed')
    b.call('browsingContext.close', context=old)
    container_actions(b, ui, show, popup)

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
    require(container['name'] in text and popup("$('#containers [aria-current=true]')?.dataset.store") == store
            and not popup("!!$('#once')") and not lab.hits(path='popup-test'),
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
    # Change an unrelated container and require a new, checked preview for the same draft.
    other = settings['containers'][1]['id']
    selector = json.dumps('[data-store="'+other+'"] input')
    option = json.dumps('.actions [name=target] option[value="'+other+'"]')
    require(popup("!!$(%s)" % option), 'Unrestricted container missing from Reopen once')
    popup("(view.firstPreview=$('.preview .route'),$(%s).click(),true)" % selector)
    until(lambda: popup("""$(%s)?.checked && !$(%s) && $('details')?.open &&
        $('details [name=target]').value===%s && !!$('.preview .route') &&
        $('.preview .route')!==view.firstPreview && !$('#assign').disabled""" %
                        (selector, option, json.dumps(store))), 'updated eligibility and refreshed draft')
    print('PASS SET-010 limit refreshes Reopen once and the expanded assignment preview')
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
