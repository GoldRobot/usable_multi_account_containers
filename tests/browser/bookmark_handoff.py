"""TAB-004. Middle-click a real Firefox toolbar bookmark while the server holds its response."""
import argparse
import json
from pathlib import Path
import threading
import time

from firefox import manifest_for, session
from firefox_priority import verify_addon
from lab import Lab, require, until
from signed_install import browser_window, install, ID


PERSONAL = 'firefox-container-1'
WORK = 'firefox-container-2'
DEFAULT = 'firefox-default'


def configure(b, win, lab, addon):
    if addon.is_dir():
        b.install(addon)
    else:
        install(b, win, addon)
        b.ui = b.new()
        b.go(b.ui, b.extension + 'ui/options.html')
    verify_addon(b, win, ID, manifest_for(addon)['version'], True, temporary=addon.is_dir())
    print('Firefox', b.evaluate(win, 'Services.appinfo.version'), flush=True)
    b.evaluate(win, """(()=>{
        const p=Services.prefs;
        p.setBoolPref('privacy.containers.switchDuringNavigation.enabled',false);
        p.setBoolPref('browser.tabs.loadUILinkInTab',false);
        p.setStringPref('browser.toolbars.bookmarks.visibility','always');
        setToolbarVisibility(document.getElementById('PersonalToolbar'),'always');
        p.setIntPref('browser.download.folderList',2);
        p.setStringPref('browser.download.dir',PathUtils.profileDir);
        p.setBoolPref('browser.download.useDownloadDir',true);
        return true;
    })()""")
    host = lab.hosts['a']
    assoc = dict(site=host, cookieStoreId=PERSONAL)
    b.evaluate(b.ui, 'browser.contextualIdentities.setSiteAssociation(%s)' % json.dumps(assoc))
    until(lambda: any(a['site'] == host and a['cookieStoreId'] == PERSONAL
                      for a in b.message(op='state')['associations']), 'Firefox assignment')
    for store, value in [(DEFAULT, 'A'), (PERSONAL, 'B')]:
        cookie = dict(url=lab.url('a', ''), storeId=store, name='lab', value=value, path='/')
        saved = b.evaluate(b.ui, 'browser.cookies.set(%s)' % json.dumps(cookie))
        require(saved['storeId'] == store, 'Cookie setup failed')
    # Observe the actual WebExtension tab IDs. B can be gone before the first poll.
    b.evaluate(b.ui, """(()=>{
        window.trace=[];
        browser.tabs.onCreated.addListener(t=>trace.push(['open',t.id,t.cookieStoreId]));
        browser.tabs.onActivated.addListener(t=>trace.push(['select',t.tabId]));
        browser.tabs.onRemoved.addListener(id=>trace.push(['close',id]));
        return true;
    })()""")


def middle_click(b, win, url, background):
    b.evaluate(win, """(async()=>{
        Services.prefs.setBoolPref('browser.tabs.loadUILinkInBackground',%s);
        const {PlacesUtils:P}=ChromeUtils.importESModule("resource://gre/modules/PlacesUtils.sys.mjs");
        const item=await P.bookmarks.insert({parentGuid:P.bookmarks.toolbarGuid,
            index:0,title:'Handoff',url:%s});
        window.handoffButton=()=>Array.from(document.querySelectorAll('#PlacesToolbarItems > toolbarbutton'))
            .find(n=>n._placesNode?.bookmarkGuid===item.guid);
        return true;
    })()""" % (json.dumps(background), json.dumps(url)))

    def position():
        return b.evaluate(win, """(()=>{
            const n=handoffButton();
            if (!n) return null;
            const r=n.getBoundingClientRect();
            const x=Math.floor(r.x+r.width/2),y=Math.floor(r.y+r.height/2);
            return r.width && n.contains(document.elementFromPoint(x,y)) ? [x,y] : null;
        })()""")

    x, y = until(position, 'visible toolbar bookmark')
    b.evaluate(b.ui, 'window.trace=[]')
    b.call('input.performActions', context=win, actions=[dict(
        type='pointer', id='mouse', parameters=dict(pointerType='mouse'),
        actions=[dict(type='pointerMove', x=x, y=y, origin='viewport'),
                 dict(type='pointerDown', button=1), dict(type='pointerUp', button=1)])])


def tabs(b):
    rows = b.evaluate(b.ui, """browser.tabs.query({currentWindow:true}).then(ts=>
        ts.map(t=>({id:t.id,store:t.cookieStoreId,active:t.active,url:t.url,status:t.status})))""")
    return {t['id']: t for t in rows}


def selected(rows):
    return next(t['id'] for t in rows.values() if t['active'])


def trial(b, win, lab, number, background, attachment, keep, original, source_store):
    state = b.message(op='state')
    settings = state['settings']
    require(not settings['assignments'] and not settings['inheritance'], 'Expected no local rules')
    prefs = dict(keepEmptyDestinationTabs=keep, keepOriginalTab=original)
    if not prefs.items() <= settings.items():
        settings.update(prefs)
        saved = b.message(op='save', settings=settings, revision=state['revision'])
        require(prefs.items() <= saved['settings'].items(), 'Preference setup failed')
    mode = 'background' if background else 'foreground'
    name = f'{mode} {"file" if attachment else "page"} keepEmpty={keep} keepOriginal={original}'
    path = ('attachment-' if attachment else '') + f'bookmark{number}-trial'
    url = lab.url('a', path)
    initial = set(tabs(b))
    a = b.evaluate(b.ui, 'browser.tabs.create({cookieStoreId:%s,active:true}).then(t=>t.id)' %
                   json.dumps(source_store))
    until(lambda: tabs(b)[a]['url'] == 'about:newtab', 'named New Tab')
    source = tabs(b)[a]
    require(source['active'] and source['store'] == source_store, 'Expected empty named tab A')
    print('CASE', name, 'source', source_store, flush=True)

    # The lab server joins this barrier after logging the request, before
    # sending any headers. The test owns the other side of the barrier.
    gate = threading.Barrier(2)
    lab.rendezvous[path.rsplit('-', 1)[0]] = gate
    errors = []
    middle_click(b, win, url, background)
    until(lambda: gate.n_waiting == 1, 'server holding bookmark response')
    try:
        trace = until(lambda: b.evaluate(b.ui, "trace.filter(e=>e[0]==='open').length>=2 && trace"),
                      'creation of B and C', 3)
        created = [row for row in trace if row[0] == 'open']
        require([row[2] for row in created] == [DEFAULT, PERSONAL], f'Unexpected tabs {trace}')
        temporary, dest = (row[1] for row in created)
        require((['select', temporary] in trace) != background, f'Unexpected click mode {trace}')
        expected_focus = a if background else dest
        # A timeout only bounds a stalled test. Assert on the actual tab
        # state while the response is still withheld, then verify completion.
        deadline = time.monotonic() + 3
        while True:
            pending = tabs(b)
            if temporary not in pending and selected(pending) == expected_focus:
                break
            if time.monotonic() >= deadline:
                break
            time.sleep(.05)
        require(gate.n_waiting == 1, 'Server released before tab inspection')
        require(a in pending and dest in pending and pending[dest]['store'] == PERSONAL,
                'Lost original or assigned destination before response')
        trace = b.evaluate(b.ui, 'window.trace')
        print(f'HELD A={a} B={temporary} C={dest} open={list(pending)} selected={selected(pending)}',
              trace, flush=True)
        if temporary in pending:
            errors.append('B still open before response')
        if selected(pending) != expected_focus:
            errors.append(f'expected focus {expected_focus}, got {selected(pending)}')
        if background and ['select', dest] in trace:
            errors.append('background destination took focus')
    finally:
        gate.wait(timeout=5)
        del lab.rendezvous[path.rsplit('-', 1)[0]]

    if attachment:
        until(lambda: b.evaluate(win, """(async()=>{
            const file=PathUtils.join(PathUtils.profileDir,%s);
            return await IOUtils.exists(file) && await IOUtils.readUTF8(file)==='downloaded via C';
        })()""" % json.dumps(path + '.bin')), 'saved attachment bytes')
        # Observe beyond the existing 400 ms delayed blank-tab cleanup.
        time.sleep(1)
    else:
        def displayed():
            result = tabs(b)
            return temporary not in result and result.get(dest, {}).get('url') == url
        until(displayed, 'assigned page displayed and placeholder closed after release')

    final = tabs(b)
    hits = lab.hits(kind='request', path=path)
    require([(r['endpoint'], r['method'], r['cookie']) for r in hits] == [('C', 'GET', 'B')],
            'Expected one request with only the assigned store cookie')
    require(final[a]['url'] == 'about:newtab' and final[a]['store'] == source_store, 'Original A changed')
    print(f'RELEASED open={list(final)} selected={selected(final)} one assigned GET',
          'saved bytes verified' if attachment else 'page displayed', flush=True)
    expected = initial | {a}
    if not (attachment and background and not keep):
        expected.add(dest)
    if set(final) != expected or selected(final) != expected_focus:
        errors.append(f'after response expected tabs {sorted(expected)} and focus {expected_focus}')
    if errors:
        print('FAIL TAB-004', name, *errors, sep=' | ', flush=True)
    b.evaluate(b.ui, 'browser.tabs.remove(%s)' % json.dumps(list(set(final) - initial)))
    until(lambda: set(tabs(b)) == initial, 'trial cleanup')
    return [name + ': ' + e for e in errors]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--firefox', required=True, type=Path)
    parser.add_argument('--addon', required=True, type=Path, help='Signed XPI or unpacked candidate')
    args = parser.parse_args()
    args.firefox, args.addon = args.firefox.resolve(), args.addon.resolve()
    args.case, args.protocol, args.default_c = 'bookmark', 'http', True
    args.doh = args.headed = args.no_speculation = False
    errors = []
    with Lab() as lab, session(lab, args) as b:
        win = browser_window(b)
        configure(b, win, lab, args.addon)
        # Pages from both a different and the already assigned container.
        # Downloads cover both preferences independently in both click modes.
        cases = [(False, True, True, WORK), (False, False, False, PERSONAL)]
        cases.extend((True, keep, original, WORK)
                     for keep in (False, True) for original in (False, True))
        for i, case in enumerate(cases):
            for background in (False, True):
                errors.extend(trial(b, win, lab, 2*i + int(background), background, *case))
    require(not errors, 'TAB-004 handoff failures\n' + '\n'.join(errors))
    print('PASS TAB-004 handoff, focus, isolated requests and downloaded bytes')


if __name__ == '__main__':
    main()
