"""Real Firefox controls and import behavior in disposable profiles.

Use --case native for MAC, restart, proxy and UI checks or --case pair for two
independent installations exchanging only their own storage.sync revisions.
"""
import argparse
import colorsys
import json
from pathlib import Path
import re
from types import SimpleNamespace
import uuid

from downloads import download
from firefox import browser_process, disposable_directory, manifest_for, session
from firefox_priority import MAC, MAC_VERSION, assign_then_disable, verify_addon
from lab import Lab, require, until
from scenarios import configure, check_priority, tab_for
from settings_sync import prepare, state, ui, WORK, OTHER
from signed_install import ID, browser_window, install
from sync_pair import join, transfer


EXACT = 'Import as exact rule'
DOMAIN = 'Import as subdomain rule'
REMOVE = 'Remove rule'


def open_rules(b, *, fresh=False):
    # Native edits advance the background revision without a storage.local
    # write. Open a fresh document after setup, then test live refresh in it.
    if fresh:
        b.go(b.ui, b.extension+'ui/options.html?import-test#rules')
    else:
        ui(b, 'location.hash="#rules"')
    revision = state(b)['revision']
    until(lambda: ui(b, 'document.querySelector("#new-rule") && document.body.dataset.revision')
          == str(revision), 'latest Settings revision')
    if fresh:
        print('CONTROL: Settings loaded at revision', revision)


def bind(b, host, target):
    entry = dict(site=host, cookieStoreId=target)
    ui(b, 'browser.contextualIdentities.setSiteAssociation(%s)' % json.dumps(entry))
    until(lambda: any(entry.items() <= a.items() for a in state(b)['associations']),
          'native assignment for ' + host)


def native_entries(b):
    items = ui(b, 'browser.contextualIdentities.querySiteAssociations({})')
    return sorted(items, key=lambda a: a['site'])


def row(b, host):
    return ui(b, """(()=>{
        const el=[...document.querySelectorAll('[data-firefox-site]')]
            .find(r=>r.dataset.firefoxSite===%s);
        if (!el || !el.getClientRects().length) return null;
        return {text:el.innerText, color:getComputedStyle(el).backgroundColor,
                buttons:[...el.querySelectorAll('button')].filter(n=>n.getClientRects().length)
                    .map(n=>n.textContent.trim())};
    })()""" % json.dumps(host))


def color(value):
    # Check the displayed color independently from the label without pinning a palette.
    if not value.startswith('rgb'):
        return None
    numbers = [float(s) for s in re.findall(r'[0-9.]+', value)]
    if len(numbers) < 3 or (len(numbers) == 4 and numbers[3] == 0):
        return None
    hue, lightness, saturation = colorsys.rgb_to_hls(*(n/255 for n in numbers[:3]))
    if not (0 < lightness < 1 and saturation > 0):
        return None
    if 38 <= hue * 360 <= 75:
        return 'yellow'
    if 80 <= hue * 360 <= 165:
        return 'green'


def matches_row(b, host, expected):
    info = row(b, host)
    label = 'In UMAC' if expected == 'green' else 'No UMAC match'
    return bool(info and label in info['text'] and color(info['color']) == expected)


def press_row(b, host, button):
    # Select by site and visible button label, never by row number.
    ok = ui(b, """(()=>{
        const el=[...document.querySelectorAll('[data-firefox-site]')]
            .find(r=>r.dataset.firefoxSite===%s);
        const btn=[...el.querySelectorAll('button:enabled')].find(n=>n.textContent.trim()===%s);
        btn?.click();
        return !!btn;
    })()""" % (json.dumps(host), json.dumps(button)))
    require(ok, 'Expected enabled button ' + button)


def preview(b, host, button):
    press_row(b, host, button)
    text = until(lambda: ui(b, 'document.querySelector("dialog[open]")?.innerText'), 'site preview')
    require(host in text, 'Preview missing site')
    return text


def press_dialog(b, choice):
    require(ui(b, """(()=>{
        const button=[...document.querySelectorAll('dialog[open] button:enabled')]
            .find(n=>n.textContent.trim()===%s);
        button?.click();
        return !!button;
    })()""" % json.dumps(choice)), 'Missing confirmation ' + choice)


def choose(b, choice, *, expect_error=False):
    press_dialog(b, choice)
    if expect_error:
        return until(lambda: ui(b, 'document.querySelector("dialog[open] #edit-error:not([hidden])")?.innerText'),
                     'refusal of stale confirmation')
    until(lambda: ui(b, '!document.querySelector("dialog[open]")'), 'closed preview')


def command(b, host, button, choice):
    preview(b, host, button)
    choose(b, choice)


def stale_removal(b, site):
    before = state(b)['settings']
    original = native_entries(b)
    text = preview(b, site, REMOVE)
    require('No enabled UMAC copy' in text, 'Missing warning about absent copy')
    # A different Firefox component changes the target while the dialog is open.
    bind(b, site, b.stores['B'])
    changed = native_entries(b)
    require(changed != original, 'The review must be out of date')
    error = choose(b, 'Remove rule', expect_error=True)
    require('changed' in error and native_entries(b) == changed and state(b)['settings'] == before,
            'Stale removal must leave both stores alone')
    choose(b, 'Cancel')
    bind(b, site, b.stores['A'])
    require(native_entries(b) == original, 'Failed to restore the synthetic assignment')
    print('PASS: stale removal refused after Firefox changed the target during confirmation')


def assert_downloads(b, win, lab, stage):
    for store, expected in [('firefox-default', 'B'), (b.stores['A'], 'A')]:
        path = stage+'-'+expected
        result = download(b, win, lab.url('a', path), store, False)
        require('<title>'+expected+'</title>' in result and
                [e['endpoint'] for e in lab.hits(path=path)] == [expected],
                'Wrong saved content or proxy for '+path)
    print('PASS: default-store and named downloads through B and A', stage)


def visit(b, lab, path, owner, context=None):
    url = lab.url('a', path)
    b.go(context or b.new(), url, 'none')
    _, ctx = tab_for(b, url, owner)
    require(b.evaluate(ctx, 'document.title') == owner and
            [e['endpoint'] for e in lab.hits(path=path)] == [owner],
            'Wrong displayed page or proxy for ' + path)


def inspect(b, lab, failures):
    # Record independent mismatches. Missing controls never turn into a pass.
    a, other = lab.hosts['a'], lab.hosts['other']
    sites = sorted([a, other, 'deep.mail.'+other, 'similar-'+other])
    require([entry['site'] for entry in native_entries(b)] == sites, 'Expected all four stored hosts')
    open_rules(b, fresh=True)
    def check(ok, label):
        print('PASS' if ok else 'MISMATCH', label)
        if not ok:
            failures.append(label)
    before = len(lab.hits(kind='request'))
    tabs = {t['context'] for t in b.tabs()}
    test = b.message(op='test', input=dict(url=lab.url('a', 'offline-test'), sourceId=b.stores['A']))
    route, = test['routes']
    require(route.get('native') and route['target'] == b.stores['B'] and
            route['rule']['target'] == b.stores['A'] and route['inheritance'], 'Bad competing-rule control')
    check(test.get('matches', {}).get('firefox', {}).get('site') == a and
          len(test['matches']['assignments']) == len(test['matches']['inheritance']) == 1,
          'IMPORT-006 separate tester sources')
    ui(b, 'location.hash="#tester"')
    until(lambda: ui(b, '!!document.querySelector("#tester")'), 'interactive tester')
    ui(b, """(()=>{
        const form=document.querySelector('#tester');
        form.elements.url.value=%s;
        form.requestSubmit();
    })()""" % json.dumps(lab.url('a', 'offline-test')))
    result = until(lambda: ui(b, 'document.querySelector("#results .route")?.innerText'), 'tested route')
    check(all(k in result for k in ['Firefox', 'UMAC assignment', 'UMAC inheritance']),
          'IMPORT-006 labels in interactive tester')
    # Observe the actual commands used by the list. Only delay a reply after
    # the real Rule Tester has computed it. No matching logic in this probe.
    ui(b, """(()=>{
        const send=browser.runtime.sendMessage.bind(browser.runtime);
        const probe=window.importProbe={batches:[], mode:'normal', observed:false};
        browser.runtime.sendMessage=async (m,...rest)=>{
            if (m.op==='state') probe.observed=true;
            const reply=await send(m,...rest);
            if (m.op!=='test' || !Array.isArray(m.inputs)) return reply;
            probe.batches.push({revision:m.revision, hosts:m.inputs.map(i=>new URL(i.url).hostname).sort()});
            const mode=probe.mode;
            probe.mode='normal';
            if (mode==='fail') return {error:'Synthetic tester failure'};
            if (mode==='hold') await new Promise(resolve=>{probe.release=resolve;});
            return reply;
        };
    })()""")
    state(b)
    require(ui(b, 'window.importProbe.observed'),
            'Could not observe the Settings message channel')
    open_rules(b)
    buttons = ui(b, "[...document.querySelectorAll('#content button')].map(n=>n.textContent.trim())")
    check(all(k in buttons for k in (EXACT, DOMAIN, REMOVE)), 'IMPORT-001 three row actions')
    if EXACT in buttons:
        until(lambda: all(any(t in (row(b, host) or {}).get('text', '') for t in
                               ['In UMAC', 'No UMAC match', 'Unable to check']) for host in sites),
              'offline batch completed')
    check(ui(b, 'window.importProbe.batches') == [dict(revision=state(b)['revision'], hosts=sites)],
          'IMPORT-006 one offline tester batch for all four stored hosts')
    check(matches_row(b, a, 'green'), 'IMPORT-001 green for overlapping UMAC rules')
    check(matches_row(b, other, 'yellow'), 'IMPORT-001 yellow for Firefox alone')
    require(len(lab.hits(kind='request')) == before and {t['context'] for t in b.tabs()} == tabs,
            'Offline test contacted a lab destination or changed tabs')


def check_refresh(b, site):
    def show_rules(mode):
        ui(b, 'location.hash="#tester"')
        until(lambda: ui(b, '!!document.querySelector("#tester")'), 'leave list')
        ui(b, 'window.importProbe.mode='+json.dumps(mode))
        open_rules(b)

    show_rules('fail')
    until(lambda: 'Unable to check' in (row(b, site) or {}).get('text', ''), 'tester error')
    require(color(row(b, site)['color']) is None, 'Failed check displayed a result color')
    ui(b, """(()=>{
        const row=[...document.querySelectorAll('[data-firefox-site]')]
            .find(el=>el.dataset.firefoxSite===%s);
        [...row.querySelectorAll('button')].find(btn=>btn.textContent.trim()==='Retry').click();
    })()""" % json.dumps(site))
    until(lambda: matches_row(b, site, 'yellow'), 'retry')
    show_rules('hold')
    until(lambda: ui(b, 'typeof window.importProbe.release==="function"'), 'older batch held')
    previous = state(b)
    settings = previous['settings']
    updated = dict(settings, inheritance=settings['inheritance'] + [
        dict(id='race', mode='exact', host=site, enabled=False)])
    b.message(op='save', revision=previous['revision'], settings=updated)
    until(lambda: matches_row(b, site, 'green'), 'newer disabled inheritance match')
    ui(b, """(async()=>{
        window.importProbe.release();
        await new Promise(resolve=>setTimeout(resolve, 0));
    })()""")
    require(matches_row(b, site, 'green'), 'Older tester response overwrote the current color')
    b.message(op='save', revision=state(b)['revision'], settings=settings)
    until(lambda: matches_row(b, site, 'yellow'), 'removed last match')
    print('PASS: failure, retry, disabled inheritance, stale batch and refresh')


def one_click(b, site, button):
    revision = state(b)['revision']
    press_row(b, site, button)
    def completed():
        require(not ui(b, '!!document.querySelector("dialog[open]")'),
                'IMPORT-007 free import opened a confirmation dialog')
        return state(b)['revision'] != revision
    until(completed, 'one-click assignment')
    open_rules(b)
    print('PASS: IMPORT-007 one click without confirmation', button)


def source_filter(b, key):
    ui(b, 'document.querySelector(\'[data-source="%s"]\').click()' % key)
    until(lambda: ui(b, 'document.querySelector("[data-source][aria-pressed=true]")?.dataset.source') == key,
          'source filter '+key)


def unified_table(b, a, other):
    initial = state(b)['settings']
    old = next(r for r in initial['assignments'] if r['host'] == a)
    child, similar = 'deep.mail.'+other, 'similar-'+other
    require(ui(b, 'document.querySelector("[data-source][aria-pressed=true]")?.dataset.source') == 'both',
            'First use must show both sources')
    require(ui(b, 'document.querySelectorAll("tbody tr[data-firefox-site]").length') == 4 and
            ui(b, 'document.querySelectorAll("tbody tr[data-umac-id]").length') == len(initial['assignments']),
            'SET-005 both sources must appear in one table')
    require(not ui(b, """[...document.querySelectorAll('[data-firefox-site] button')]
        .some(n=>['Edit','Delete','Enabled','Disabled'].includes(n.textContent.trim()))"""),
            'Native editing must be unavailable')
    source_filter(b, 'umac')
    require(not row(b, other), 'Firefox visible in UMAC only')
    source_filter(b, 'firefox')
    until(lambda: matches_row(b, a, 'green'), 'hidden UMAC rules still count')
    require(not ui(b, 'document.querySelector("tbody tr[data-umac-id]") !== null'), 'Visible UMAC row')
    source_filter(b, 'both')

    def toggle_all():
        ui(b, 'document.querySelector("thead input").click()')

    def search(value):
        ui(b, """(()=>{const n=document.querySelector('[name=search]');
            n.value=%s;n.dispatchEvent(new Event('input',{bubbles:true}));})()""" % json.dumps(value))

    def bulk(mode):
        ui(b, 'document.querySelector(\'[data-import-mode="%s"]:enabled\').click()' % mode)

    def restore():
        b.message(op='save', revision=state(b)['revision'], settings=initial)
        open_rules(b)

    toggle_all()
    search(other)
    require(not ui(b, '!!document.querySelector("tbody input:checked")'), 'Hidden selection survived search')
    toggle_all()
    bulk('domain')
    until(lambda: len(state(b)['settings']['assignments']) == len(initial['assignments'])+3,
          'three filtered copies without confirmation')
    open_rules(b)
    require(ui(b, 'document.querySelector("[name=search]").value') == other, 'Lost search filter')
    require(not ui(b, '!!document.querySelector("dialog[open],tbody input:checked")'), 'Dialog or stale selection')
    added = state(b)['settings']['assignments'][len(initial['assignments']):]
    require({r['host'] for r in added} == {other, child, similar} and all(r['mode']=='domain' for r in added),
            'Wrong filtered batch')
    search('')
    restore()

    off = dict(id='disabled', mode='exact', host=child, target=b.stores['A'], enabled=False)
    same = dict(id='same', mode='exact', host=similar, target=b.stores['A'], enabled=True)
    seed = dict(initial, assignments=initial['assignments']+[off, same])
    b.message(op='save', revision=state(b)['revision'], settings=seed)
    open_rules(b)
    toggle_all()
    ui(b, 'document.querySelector("#delete-umac").click()')
    text = until(lambda: ui(b, 'document.querySelector("dialog[open]")?.innerText'), 'mixed delete')
    require(str(len(seed['assignments']))+' rules' in text, 'Delete must count only UMAC assignments')
    choose(b, 'Cancel')

    def conflicts():
        bulk('exact')
        until(lambda: ui(b, 'document.querySelectorAll("dialog[open] select[data-conflict]").length') == 2,
              'one review with two conflicts')
        require(ui(b, """[...document.querySelectorAll('dialog select[data-conflict]')]
            .every(s=>s.value==='skip')"""), 'Conflict default must be Skip')
    conflicts()
    choose(b, 'Cancel')
    require(state(b)['settings'] == seed, 'Cancel wrote a free addition or changed a conflict')
    conflicts()
    ui(b, 'document.querySelector(\'select[data-conflict="%s"]\').value="replace"' % a)
    choose(b, 'Apply choices')
    changed = state(b)['settings']
    after = {r['host']:r for r in changed['assignments']}
    require(len(changed['assignments']) == len(seed['assignments'])+1 and
            after[a] == dict(old, target=b.stores['B']) and after[child] == off and
            after[similar] == same and after[other]['target'] == b.stores['B'] and
            changed['inheritance'] == initial['inheritance'], 'Incorrect mixed batch')
    summary = ui(b, 'document.querySelector("#status").innerText')
    require(all(word in summary for word in ['1 added','1 replaced','1 unchanged','1 skipped']), summary)
    require(ui(b, """[...document.querySelectorAll('[data-firefox-site] button:disabled')]
            .filter(btn=>btn.textContent.trim()==='Import as exact rule').length""") == 3,
            'Disable just the already copied scopes')
    restore()
    until(lambda: matches_row(b, other, 'yellow'), 'restored test fixture')
    print('PASS: SET-005 source filters, mixed selection and IMPORT-007 exact and domain batches')


def exercise(b, lab):
    a, other = lab.hosts['a'], lab.hosts['other']
    check_refresh(b, other)
    unified_table(b, a, other)
    initial = state(b)['settings']
    old = next(r for r in initial['assignments'] if r['host'] == a)
    for site in [a, other]:
        require(all(k in row(b, site)['buttons'] for k in [DOMAIN, EXACT, REMOVE]), 'Missing row action')
    command(b, a, EXACT, 'Skip')
    require(state(b)['settings'] == initial, 'Skip modified a rule')
    command(b, a, EXACT, 'Replace')
    one_click(b, other, DOMAIN)
    until(lambda: matches_row(b, other, 'green'), 'yellow to green on import')
    saved = state(b)['settings']
    copied = next(r for r in saved['assignments'] if r['host'] == other)
    require(copied == dict(id=copied['id'], host=other, target=b.stores['B'], mode='domain', enabled=True),
            'Wrong domain import')
    require([r for r in saved['assignments'] if r['host'] == a] == [dict(old, target=b.stores['B'])],
            'Expected one exact replacement with stable ID')
    require(saved['inheritance'] == initial['inheritance'], 'Import changed inheritance')
    child, similar = 'deep.mail.'+other, 'similar-'+other
    until(lambda: matches_row(b, child, 'green') and matches_row(b, similar, 'yellow'),
          'domain import covers deep subdomains but excludes similar suffixes')
    exact = dict(saved, assignments=[dict(r, mode='exact') if r['id'] == copied['id'] else r
                                     for r in saved['assignments']])
    b.message(op='save', revision=state(b)['revision'], settings=exact)
    until(lambda: matches_row(b, other, 'green') and matches_row(b, child, 'yellow')
          and matches_row(b, similar, 'yellow'), 'narrowing the rule excludes the child')
    b.message(op='save', revision=state(b)['revision'], settings=saved)
    until(lambda: matches_row(b, child, 'green'), 'restoring domain mode includes the child again')
    print('PASS: domain and exact colors distinguish children from similar suffixes')
    command(b, a, REMOVE, 'Cancel')
    stale_removal(b, similar)
    open_rules(b)
    source_filter(b, 'firefox')
    until(lambda: ui(b, 'browser.storage.local.get("assignmentSource").then(x=>x.assignmentSource)') == 'firefox', 'remember local source')
    print('PASS: conflict, both modes, unchanged inheritance and canceled removal')


def continue_review(b, parent, target):
    # A scrollable filtered group with the same UMAC destination.
    for i in range(12):
        bind(b, 'series-%02d.' % i + parent, target)
    original=native_entries(b)
    open_rules(b, fresh=True)
    source_filter(b,'firefox')
    ui(b, 'browser.tabs.getCurrent().then(t=>browser.tabs.update(t.id,{active:true})).then(()=>true)')
    until(lambda: ui(b, '!document.hidden'), 'active settings tab for keyboard review')
    ui(b, """(()=>{const n=document.querySelector('[name=search]');
        n.value='series-';n.dispatchEvent(new Event('input',{bubbles:true}));
        document.querySelector('#review-redundant').click()})()""")
    def wait(expr):
        until(lambda: ui(b, '!!('+expr+')'), expr, 8)

    def escape():
        ui(b, """(()=>{window.escapeEvents=[];
            for(const type of ['keydown','keyup','cancel','close']) document.querySelector('dialog').addEventListener(type,
                e=>escapeEvents.push([type,e.key,e.cancelable,e.defaultPrevented]),{once:true})})()""")
        b.call('input.performActions',context=b.ui,actions=[dict(type='key',id='keyboard',
               actions=[dict(type=k,value='\ue00c') for k in ('keyDown','keyUp')])])
        print('CONTROL: Escape',ui(b,"[escapeEvents,document.hasFocus(),document.querySelector('dialog[open] form')?.id,document.activeElement.tagName]"),flush=True)

    def confirm(site):
        ui(b, """(()=>{const n=[...document.querySelectorAll('[data-native-review]')]
            .find(n=>n.dataset.nativeReview===%s);
            n.scrollIntoView({block:'center'});n.focus();n.click()})()""" % json.dumps(site))
        wait("document.querySelector('dialog[open] #firefox-review')?.innerText.includes(%s)" % json.dumps(site))
        require(ui(b,"document.activeElement.textContent==='Cancel'"),'Focus on a destructive confirmation')

    def back_at(site):
        wait("document.activeElement.dataset.nativeReview===%s" % json.dumps(site))
        require(ui(b,"""(()=>{const list=document.querySelector('.cleanup-list'),
            r=document.activeElement.getBoundingClientRect(),box=list.getBoundingClientRect();
            return list.scrollTop>0 && r.top>=box.top-1 && r.bottom<=box.bottom+1 &&
                document.querySelector('[name=search]').value==='series-' &&
                document.querySelector('[data-source=firefox][aria-pressed=true]')!==null})()"""),
                'Lost scroll position, source or filter')

    wait("document.querySelectorAll('dialog [data-native-review]').length===12")
    order=ui(b,"[...document.querySelectorAll('dialog [data-native-review]')].map(n=>n.dataset.nativeReview)")
    confirm(order[7])
    press_dialog(b,'Cancel')
    back_at(order[7])
    require(native_entries(b)==original,'Cancel deleted an entry')
    for i in [7,8]:
        confirm(order[i])
        press_dialog(b, 'Remove rule')
        back_at(order[i+1])
        original=[e for e in original if e['site']!=order[i]]
        require(native_entries(b)==original,'Consecutive removal changed another Firefox rule')
    confirm(order[9])
    bind(b,order[9],b.stores['A'])
    changed=native_entries(b)
    choose(b,'Remove rule',expect_error=True)
    press_dialog(b,'Refresh')
    wait("document.querySelectorAll('dialog[open] [data-native-review]').length===9")
    require(native_entries(b)==changed,'Stale review removed a changed target')
    print('PASS: consecutive Firefox removals, scroll, focus and refresh after stale target',flush=True)
    confirm(order[10])
    escape()
    back_at(order[10])
    escape()
    wait("!document.querySelector('dialog[open]')")
    require(native_entries(b)==changed,'Escape wrote a change')
    print('PASS: consecutive Firefox removals, scroll, focus, stale target, refresh and two levels of Escape')


def review_firefox(b, lab, *, subdomains=False):
    parent='review-'+lab.id+'.example.org'
    child='www.'+parent
    exception='shop.'+parent
    target=b.stores['B']
    local=dict(id='review',host=parent,mode='domain',target=target,enabled=True)
    b.message(op='addAssignment',rule=local,revision=state(b)['revision'])
    if subdomains:
        entry=dict(site=parent,cookieStoreId=target,includeSubdomains=True)
        ui(b, 'browser.contextualIdentities.setSiteAssociation(%s)' % json.dumps(entry))
        require(any(entry.items() <= item.items() for item in native_entries(b)), 'Need a native subdomain parent')
    else:
        bind(b,parent,target)
    bind(b,child,target)
    bind(b,exception,b.stores['A'])
    mixed=state(b)
    mixed['settings']['assignments'].append(dict(local,id='review-child',host=child))
    b.message(op='save',revision=mixed['revision'],settings=mixed['settings'])
    opened=state(b)
    original=native_entries(b)
    open_rules(b,fresh=True)
    source_filter(b,'both')
    ui(b, "document.querySelector('#review-redundant').click()")
    until(lambda: ui(b, "!!document.querySelector('dialog[open] [data-native-review]')"),'Both review groups')
    ui(b, """document.querySelector('dialog [data-child="%s"]').click()""" % child)
    until(lambda: ui(b, """!!document.querySelector('dialog [type=submit]:enabled') &&
        !document.querySelector('dialog [data-native-review]:enabled')"""),'separate UMAC and Firefox actions')
    ui(b,"document.querySelector('dialog').requestClose()")
    until(lambda: ui(b, "!document.querySelector('dialog[open]')"),'close mixed review')
    require(native_entries(b)==original and state(b)['settings']==opened['settings'],'Cancelled mixed review wrote changes')
    source_filter(b,'firefox')
    ui(b, """(()=>{const n=document.querySelector('[name=search]');
        n.value=%s;n.dispatchEvent(new Event('input',{bubbles:true}));})()""" % json.dumps(child))
    require(ui(b, "!!document.querySelector('#review-redundant') && !document.querySelector('#clean-www')"),
            'Missing Firefox review or visible local cleanup in Firefox view')

    ui(b, """(()=>{window.reviewCloses=0;
        document.querySelector('dialog').addEventListener('close',()=>reviewCloses++);
        document.querySelector('#review-redundant').click()})()""")
    def review():
        text=until(lambda: ui(b, "document.querySelector('dialog[open] #cleanup-review')?.innerText"),
                   'Firefox review dialog')
        require(child in text and parent in text and exception not in text and 'Also covered by UMAC' in text,
                'Missing hidden Firefox parent, separate UMAC coverage or wrong filters')
        require(('Covered by Firefox' in text)==subdomains,'Only a covering native domain proves redundancy')
        require(ui(b, "document.querySelectorAll('dialog [data-native-review]').length===1 && !document.querySelector('dialog input')"),
                'Firefox entries cannot be bulk selected')
        ui(b, "document.querySelector('dialog [data-native-review]').click()")
        text=until(lambda: ui(b, "document.querySelector('dialog[open] #firefox-review')?.innerText"),
                   'individual Firefox confirmation')
        require('before removal' in text and 'after removal' in text and parent in text, 'Missing route preview')
    review()
    press_dialog(b,'Cancel')
    until(lambda: ui(b,"!document.querySelector('dialog[open]') || !!document.querySelector('#cleanup-review')"),
          'return from confirmation')
    require(ui(b,"!!document.querySelector('dialog[open] #cleanup-review') && !reviewCloses && "
                 "document.activeElement.dataset.nativeReview===%s" % json.dumps(child)),
            'IMPORT-008 cancel should return to the same row without closing the review')
    require(native_entries(b)==original,'Cancelled confirmation changed Firefox')
    review()
    press_dialog(b,'Remove rule')
    until(lambda: ui(b,"document.querySelector('dialog[open] #cleanup-review')?.innerText.includes("
                        "'No more rules to review in this view') && document.activeElement.textContent==='Close'"),
          'empty review stays open')
    require(ui(b, "!reviewCloses && !document.querySelector('[data-firefox-site]')"),
            'Review closed or underlying filtered table stayed stale')
    choose(b,'Close')
    require(native_entries(b)==[e for e in original if e['site']!=child], 'Unexpected native deletion')
    require(state(b)['settings']==opened['settings'], 'Firefox review changed local rules')
    actual=b.message(op='test',input=dict(url='https://'+child+'/',sourceId='firefox-default'))['routes'][0]
    require(actual['target']==target and (actual.get('native') or {}).get('site')==(parent if subdomains else None),
            'Unexpected Firefox coverage after removal')
    print('PASS: filtered Firefox review, separate UMAC coverage, individual cancellation and removal, parent scope',
          'subdomains' if subdomains else 'exact')
    continue_review(b,parent,target)
    require(state(b)['settings']==opened['settings'], 'Repeated removals changed UMAC rules')


def subdomain_trial(args):
    # Stable 162 exposes only exact sites. Exercise real parent scope on Nightly too.
    with Lab() as lab, session(lab,args) as b:
        win=browser_window(b)
        print('Firefox',b.evaluate(win,'Services.appinfo.version'))
        if args.addon.is_dir():
            b.install(args.addon)
        else:
            install(b,win,args.addon)
            b.ui=b.new()
            b.go(b.ui,b.extension+'ui/options.html')
        configure(b,lab,SimpleNamespace(case='mac',protocol='http',normal=False))
        review_firefox(b,lab,subdomains=True)


def native_trial(args):
    with disposable_directory() as profile, Lab() as lab:
        uuids = {key: str(uuid.uuid4()) for key in (ID, MAC)}
        prefs = {'extensions.webextensions.uuids': json.dumps(uuids),
                 'privacy.containers.switchDuringNavigation.enabled': False,
                 'network.proxy.type': 0, 'network.trr.mode': 5,
                 'network.dns.localDomains': ','.join(lab.hosts.values()),
                 'browser.shell.checkDefaultBrowser': False,
                 'browser.startup.homepage_override.mstone': 'ignore',
                 'network.captive-portal-service.enabled': False,
                 'network.connectivity-service.enabled': False}
        (profile/'user.js').write_text(''.join(f'user_pref({json.dumps(k)}, {json.dumps(v)});\n'
                                               for k, v in prefs.items()), encoding='utf-8')
        lab.start()
        lab.controls()
        temporary = args.addon.is_dir()
        failures = []
        for restart in [False, True]:
            with browser_process(args.firefox, profile, uuids[ID], lab=lab, restart=restart) as b:
                win = browser_window(b)
                print('Firefox', b.evaluate(win, 'Services.appinfo.version'), 'restart', restart)
                require(not b.evaluate(win, 'Services.prefs.getBoolPref("privacy.containers.switchDuringNavigation.enabled")'),
                        'Unexpected browser-driven switching')
                if temporary:
                    b.install(args.addon)
                else:
                    if not restart:
                        install(b, win, args.addon)
                    b.ui = b.new()
                    b.go(b.ui, b.extension+'ui/options.html')
                verify_addon(b, win, ID, manifest_for(args.addon)['version'], True, temporary)
                if not restart:
                    configure(b, lab, SimpleNamespace(case='mac', protocol='http', normal=False))
                    stores = b.stores.copy()
                    assign_then_disable(b, win, args.mac, uuids[MAC], lab)
                    bind(b, lab.hosts['other'], stores['B'])
                    for prefix in ['deep.mail.', 'similar-']:
                        bind(b, prefix+lab.hosts['other'], stores['A'])
                    original = native_entries(b)
                    check_priority(b, lab, 'before-import', 'B')
                    assert_downloads(b, win, lab, 'before')
                    inspect(b, lab, failures)
                    if not failures:
                        exercise(b, lab)
                    saved = state(b)['settings']
                    require(native_entries(b) == original, 'Copy or cancel changed native records')
                else:
                    b.stores = stores
                    verify_addon(b, win, MAC, MAC_VERSION, False)
                    require(native_entries(b) == original and state(b)['settings'] == saved,
                            'Changed originals or copies across restart')
                    visit(b, lab, 'after-restart', 'B')
                    print('CONTROL: native assignments, container and proxy survived restart')
                    if not failures:
                        open_rules(b)
                        require(ui(b, 'document.querySelector("[data-source][aria-pressed=true]")?.dataset.source') == 'firefox', 'Source preference lost on restart')
                        a = lab.hosts['a']
                        until(lambda: matches_row(b, a, 'green'), 'copied site on restart')
                        command(b, a, REMOVE, 'Remove rule')
                        until(lambda: native_entries(b) == [r for r in original if r['site'] != a],
                              'only selected native entry removed')
                        require(state(b)['settings'] == saved, 'Removal modified the UMAC copy')
                        assert_downloads(b, win, lab, 'removed')
                        visit(b, lab, 'from-default', 'B')
                        source = lab.url('stall', 'named-source')
                        b.go(b.new(), source, 'none')
                        _, ctx = tab_for(b, source, 'A')
                        visit(b, lab, 'inherited', 'A', ctx)
                        print('PASS: removal, import fallback and inheritance on the actual proxy')
                        review_firefox(b,lab)
        require(not failures, 'Missing import behavior: '+', '.join(failures))


def pair_trial(args):
    with Lab() as first, session(first, args) as a, Lab() as second, session(second, args) as b:
        aw, bw = browser_window(a), browser_window(b)
        left, _, _ = prepare(a, aw, args, [WORK, OTHER], {})
        right, _, _ = prepare(b, bw, args, [OTHER, WORK], {})
        require(left[WORK] != right[WORK], 'Distinct local stores required')
        author = join(a, 'upload')
        first_seq = transfer(a, b, author)
        join(b, 'download')
        site = second.hosts['a']
        bind(a, site, left[WORK])
        bind(b, site, right[OTHER])
        before = native_entries(a), native_entries(b)
        for browser, target in [(a, left[WORK]), (b, right[OTHER])]:
            open_rules(browser, fresh=True)
            decision = browser.message(op='test', input=dict(url=second.url('a', 'test')))
            require(decision['routes'][0]['native']['cookieStoreId'] == target,
                    'Expected different local Firefox winners')
            require(not state(browser)['settings']['assignments'], 'Not a clean rule list')
        print('CONTROL: two profiles, same hostname, different Firefox targets, '
              'real settings sync keys relayed without an account')
        buttons = ui(a, "[...document.querySelectorAll('#content button')].map(n=>n.textContent.trim())")
        if EXACT not in buttons:
            print('MISMATCH IMPORT-004 no exact import action on enrolled sender')
            raise AssertionError('Cannot send a copied rule through sync without import')
        for browser in [a, b]:
            until(lambda: matches_row(browser, site, 'yellow'), 'Firefox-only site before import')
        notice = 'Firefox Sync' in row(a, site)['text']
        if ui(a, '!!document.querySelector("[data-source]")'):
            source_filter(a, 'firefox')
        one_click(a, site, EXACT)
        require(notice, 'Missing inline sync notice on the sender')
        transfer(a, b, author, first_seq)
        until(lambda: matches_row(b, site, 'green'), 'import delivered and highlighted')
        require(ui(b, 'document.querySelector("[data-source][aria-pressed=true]")?.dataset.source') == 'both', 'The source preference must stay local')
        saved, = state(b)['settings']['assignments']
        require(saved['host'] == site and saved['target'] == right[WORK] and saved['mode'] == 'exact',
                'Incoming copy failed to map to the receiver store')
        decision = b.message(op='test', input=dict(url=second.url('a', 'test')))
        require(decision['routes'][0]['target'] == right[OTHER] and
                decision['matches']['assignments'] == [saved], 'Local Firefox priority changed')
        require(before == (native_entries(a), native_entries(b)), 'Native assignments changed during sync')
        print('PASS: copy mapped by UUID, local Firefox still wins, green despite different targets')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--firefox', required=True, type=Path)
    parser.add_argument('--addon', required=True, type=Path)
    parser.add_argument('--mac', type=Path)
    parser.add_argument('--case', choices=['native', 'pair', 'subdomains'], required=True)
    args = parser.parse_args()
    args.addon, args.firefox = args.addon.resolve(), args.firefox.resolve()
    args.protocol = 'http'
    args.doh = args.default_c = args.headed = args.no_speculation = False
    if args.case == 'native':
        if not args.mac:
            parser.error('--mac is required for the native trial')
        args.mac = args.mac.resolve()
        native_trial(args)
    elif args.case == 'subdomains':
        subdomain_trial(args)
    else:
        pair_trial(args)
