"""Exercise Firefox's real storage and container APIs in two disposable profiles.

Inject a synthetic peer revision at storage.sync, never a Mozilla account. A detector
failure aborts the run. Product mismatches are collected so one missing switch does
not hide independent failures in an already-enrolled profile.
"""
import argparse
from copy import deepcopy
import json
from pathlib import Path
import sys
import time
import uuid

from downloads import download_result
from firefox import manifest_for, session
from firefox_priority import verify_addon
from lab import Lab, require, until
from signed_install import browser_window, install, toolbar_limits, ID


WORK = 'Lab Work'
OTHER = 'Lab Other'


def ui(b, expression):
    return b.evaluate(b.ui, expression)


def state(b):
    return b.message(op='state')


def open_settings(b):
    b.ui = b.new()
    b.go(b.ui, b.extension + 'ui/options.html#sync')
    until(lambda: ui(b, 'document.body.dataset.revision !== undefined'), 'Settings ready')


def prepare(b, win, args, names, ids):
    if args.addon.is_dir():
        b.install(args.addon)
        b.go(b.ui, b.extension + 'ui/options.html#sync')
    else:
        install(b, win, args.addon)
        open_settings(b)
    version = manifest_for(args.addon)['version']
    verify_addon(b, win, ID, version, True, temporary=args.addon.is_dir())
    print('Firefox', b.evaluate(win, 'Services.appinfo.version'), 'simulated peer delivery')
    require(ui(b, 'browser.storage.sync.get(null)') == {}, 'Unexpected sync data in fresh profile')
    stores = {}
    for name in names:
        fields = dict(name=name, color='blue', icon='circle')
        stores[name] = ui(b, 'browser.contextualIdentities.create(%s)' % json.dumps(fields))['cookieStoreId']
    until(lambda: set(stores.values()) <= {c['id'] for c in state(b)['settings']['containers']},
          'new container IDs in extension settings')
    old = state(b)
    old['settings']['keepEmptyDestinationTabs'] = False
    b.message(op='save', settings=old['settings'], revision=old['revision'])
    require(ui(b, 'browser.storage.sync.get(null)') == {}, 'Unexpected upload before opt-in')
    containers, mapping = [], {}
    for c in state(b)['settings']['containers']:
        key = ids.setdefault(c['name'], str(uuid.uuid4()))
        mapping[key] = c['id']
        containers.append(dict(id=key, name=c['name'], color=c['color'], icon=c['icon'],
                               limit=False, profileName=None))
    base = dict(containers=containers, assignments=[], inheritance=[], profiles=[], renames=[],
                deleted=[], keepOriginalTab=True, keepEmptyDestinationTabs=False)
    return stores, mapping, base


def packet(data, seq, fmt=1):
    return {'sync.head.laptop': dict(format=fmt, seq=seq, parts=1, seen=dict(pc=1, laptop=seq-1)),
            f'sync.{fmt}.laptop.{seq}.0': json.dumps(data, separators=(',', ':'))}


def enroll(b, win, args, base, mapping):
    # Simulate previously approved pairing independently of the setup UI.
    local = dict(enabled=True, device='pc', mapping=mapping, base=base, seen=dict(pc=1, laptop=1))
    ui(b, 'browser.storage.sync.set(%s).then(()=>true)' % json.dumps(packet(base, 1)))
    ui(b, 'browser.storage.local.set({syncState:%s}).then(()=>true)' % json.dumps(local))
    b.evaluate(win, """(async()=>{
        const {AddonManager:M}=ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs");
        await (await M.getAddonByID(%s)).reload();
        return true;
    })()""" % json.dumps(ID))
    open_settings(b)
    verify_addon(b, win, ID, manifest_for(args.addon)['version'], True, temporary=args.addon.is_dir())
    require(ui(b, "browser.storage.local.get('syncState').then(x=>x.syncState.mapping)") == mapping,
            'Local pairing did not survive reload')
    require(not state(b)['settings']['keepEmptyDestinationTabs'], 'Local preference lost on restart')
    ui(b, """(()=>{
        window.received=[];
        browser.storage.onChanged.addListener((changes,area)=>{
            const head=changes['sync.head.laptop']?.newValue;
            if (area==='sync' && head) received.push(head.seq);
        });
        return true;
    })()""")


def deliver(b, data, seq, fmt=1):
    values = packet(data, seq, fmt)
    ui(b, 'browser.storage.sync.set(%s).then(()=>true)' % json.dumps(values))
    until(lambda: ui(b, f'window.received.includes({seq})'), 'Firefox storage.sync change event')
    stored = ui(b, 'browser.storage.sync.get(null)')
    require(all(stored.get(k) == v for k, v in values.items()), 'Peer data overwritten')
    # The runtime state message goes through the same queue as storage.onChanged.
    return state(b)


def incompatible(b, base, check):
    before = state(b)
    before_store = ui(b, 'browser.storage.local.get("settings")')
    deliver(b, base, 2, 999)
    toolbar_limits(b, before['settings'], read_only=True)
    edit = dict(op='save', settings=before['settings'], revision=state(b)['revision'])
    edit['settings']['keepOriginalTab'] = False
    response = ui(b, 'browser.runtime.sendMessage(%s)' % json.dumps(edit))
    after = ui(b, 'browser.storage.local.get("settings")')
    check(response.get('error') and before_store == after and
          state(b).get('sync', {}).get('status') == 'incompatible',
          'SYNC-007 incompatible format rejects settings writes', 'save rejected' if response.get('error')
          else 'save accepted')


def request_status(events, url, store):
    if not isinstance(events, list):
        return 'malformed'
    matches = []
    for row in events:
        if (not isinstance(row, list) or len(row) != 3 or
                not isinstance(row[0], str) or not row[0] or type(row[1]) is not int or
                not isinstance(row[2], str) or not row[2]):
            return 'malformed'
        if row[0] == url:
            matches.append(row)
    if not matches:
        return 'missing'
    if len(matches) > 1:
        return 'duplicate'
    if matches[0][1] != -1:
        return 'wrong-tab'
    if matches[0][2] != store:
        return 'wrong-store'
    return 'match'


def wait_for_download(b, url, store, control_url=None):
    """Only sample the passive observer. Firefox may finish the download first."""
    phase = 'blocked' if control_url else 'control'
    start = time.monotonic()
    deadline = start + 1
    reads = 0

    def report(outcome):
        elapsed = (time.monotonic() - start) * 1000
        summary = f'Sync download {phase} {outcome} reads={reads} elapsed_ms={elapsed:.1f}'
        print(summary, file=sys.stderr, flush=True)
        return summary

    outcome = 'missing'
    while time.monotonic() < deadline:
        reads += 1
        try:
            events = b.evaluate(b.ui, 'window.syncRequests', deadline=deadline)
        except Exception:
            report('command-error')
            raise
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            outcome = 'deadline'
            break
        outcome = request_status(events, url, store)
        if outcome not in ('match', 'missing'):
            break
        if control_url:
            # The same buffer must still contain the original, unique control.
            previous = request_status(events, control_url, store)
            if previous != 'match':
                outcome = previous + '-control'
                break
        if outcome == 'match':
            report('immediate' if reads == 1 else 'delayed')
            return
        time.sleep(min(.01, remaining))
    raise AssertionError(report(outcome))


def control_download(b, win, lab, work):
    url = lab.url('a', 'control-download')
    # Keep both observations and enough space to prove a duplicate.
    ui(b, """(()=>{
        const urls = %s;
        const events = window.syncRequests = [];
        browser.webRequest.onBeforeRequest.addListener(d=>{
            if (urls.includes(d.url) && events.length < 3) {
                events.push([d.url, d.tabId, d.cookieStoreId]);
            }
        }, {urls:['<all_urls>']});
        return true;
    })()""" % json.dumps([url, lab.url('a', 'missing-proxy')]))
    succeeded, result = download_result(b, win, url, work, False)
    wait_for_download(b, url, work)
    require(succeeded is True and isinstance(result, str) and '<title>direct</title>' in result
            and len(lab.hits(path='control-download')) == 1, 'Named download positive control failed')


def blocked_download(b, win, lab, work, profiles, check):
    url = lab.url('a', 'missing-proxy')
    succeeded, result = download_result(b, win, url, work, False)
    wait_for_download(b, url, work, lab.url('a', 'control-download'))
    hits = [e['endpoint'] for e in lab.hits(path='missing-proxy')]
    check(not hits and succeeded is False and isinstance(result, str) and '<title>' not in result and
          any(p['name'] == 'Office' and p.get('unconfigured') for p in profiles),
          'SYNC-005 missing Office blocks the download', hits)


def incoming(b, lab, win, base, ids, stores, check):
    work, other = stores[WORK], stores[OTHER]
    host = lab.hosts['a']
    assoc = dict(site=lab.hosts['b'], cookieStoreId=work)
    ui(b, 'browser.contextualIdentities.setSiteAssociation(%s).then(()=>true)' % json.dumps(assoc))
    until(lambda: any(c['site'] == assoc['site'] for c in state(b)['associations']), 'native control')
    for store in (work, other):
        cookie = dict(url=lab.url('a', ''), storeId=store, name='syncprobe', value='test', path='/')
        ui(b, 'browser.cookies.set(%s)' % json.dumps(cookie))

    def markers():
        # Inspect the test cookies through Firefox even after the identity is gone.
        return [b.evaluate(win, """Array.from(Services.cookies.getCookiesFromHost(
            %s,{userContextId:%d})).filter(c=>c.name==='syncprobe').length"""
                           % (json.dumps(host), int(store.split('-')[-1]))) for store in (work, other)]

    require(markers() == [1, 1], 'Synthetic cookie controls missing')
    tabs = ui(b, """(async()=>{
        const first=await browser.windows.getCurrent();
        const second=await browser.windows.create({url:'about:blank'});
        const add=(windowId,cookieStoreId)=>browser.tabs.create({windowId,cookieStoreId,
            active:false,url:'about:blank'}).then(t=>t.id);
        return [await add(first.id,%s),await add(second.id,%s),await add(second.id,%s)];
    })()""" % (json.dumps(work), json.dumps(work), json.dumps(other)))

    def remaining():
        return ui(b, 'browser.tabs.query({}).then(ts=>ts.map(t=>t.id))')

    require(set(tabs) <= set(remaining()), 'Missing multi-window tab control')
    control_download(b, win, lab, work)
    next_state = deepcopy(base)
    target = next(c for c in next_state['containers'] if c['id'] == ids[WORK])
    target.update(name='Lab Team', profileName='Office')
    next_state['profiles'] = ['Office']
    next_state['assignments'] = [dict(id='new', host=host, mode='exact', enabled=True, target=ids[WORK])]
    updated = deliver(b, next_state, 2)
    name = ui(b, 'browser.contextualIdentities.get(%s).then(c=>c.name)' % json.dumps(work))
    check(name == 'Lab Team' and markers() == [1, 1] and set(tabs) <= set(remaining()) and
          any(r['target'] == work for r in updated['settings']['assignments']),
          'SYNC-003 rename in place and remap the assignment', name)
    blocked_download(b, win, lab, work, updated['settings']['profiles'], check)
    removed = deepcopy(next_state)
    removed['deleted'] = [ids[WORK]]
    removed['containers'] = [c for c in removed['containers'] if c['id'] != ids[WORK]]
    deliver(b, removed, 3)
    stores_left = ui(b, 'browser.contextualIdentities.query({}).then(cs=>cs.map(c=>c.cookieStoreId))')
    if work not in stores_left:
        until(lambda: markers() == [0, 1], 'target cookie cleared by Firefox')
    open_tabs = set(remaining())
    present = [t in open_tabs for t in tabs]
    associations = ui(b, 'browser.contextualIdentities.querySiteAssociations({})')
    check(present == [False, False, True] and work not in stores_left and other in stores_left and
          markers() == [0, 1] and not any(a['site'] == assoc['site'] for a in associations),
          'SYNC-004 remove only the linked tabs, identity and site data', dict(tabs=present, cookies=markers()))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--firefox', required=True, type=Path)
    parser.add_argument('--addon', required=True, type=Path)
    args = parser.parse_args()
    args.addon, args.firefox = args.addon.resolve(), args.firefox.resolve()
    args.case, args.protocol = 'sync', 'http'
    args.doh = args.default_c = args.headed = args.no_speculation = False
    failures, ids, local = [], {}, []

    def check(ok, label, actual):
        print('PASS' if ok else 'MISMATCH', label, 'observed', actual, flush=True)
        if not ok:
            failures.append(label)

    for index, names in enumerate(((WORK, OTHER), (OTHER, WORK))):
        with Lab() as lab, session(lab, args) as b:
            win = browser_window(b)
            stores, mapping, base = prepare(b, win, args, names, ids)
            print('CONTROL', stores, 'no pre-enrollment upload')
            local.append(stores[WORK])
            if index == 0:
                switch = ui(b, """Array.from(document.querySelectorAll('input[type=checkbox]'))
                    .filter(c=>Array.from(c.labels).some(l=>l.innerText.includes('Sync settings with Firefox')))
                    .map(c=>c.checked)""")
                check(switch == [False], 'SYNC-001 one opt-in switch, initially off', switch)
            enroll(b, win, args, base, mapping)
            if index == 0:
                incompatible(b, base, check)
            else:
                incoming(b, lab, win, base, ids, stores, check)
    require(local[0] != local[1], 'Expected different local IDs for the same shared UUID')
    print('CONTROL two isolated profiles, different Work IDs, real storage events, simulated delivery')
    require(not failures, 'Firefox sync regression checks failed\n' + '\n'.join(failures))


if __name__ == '__main__':
    main()
