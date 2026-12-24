"""SET-006 through SET-009 and SYNC-008. Exercise the editor, toolbar and cleanup in disposable profiles."""
import argparse
import json
from pathlib import Path

from firefox import manifest_for, session
from firefox_priority import verify_addon
from lab import Lab, require, until
from scenarios import configure, tab_for
from settings_sync import state, ui, prepare, WORK, OTHER
from signed_install import browser_window, install, ID
from sync_pair import join, transfer


def section(b, page):
    revision = state(b)['revision']
    b.go(b.ui, b.extension + 'ui/options.html?rev=' + str(revision) + '#' + page)
    until(lambda: ui(b, 'document.body.dataset.revision') == str(revision), 'Current ' + page)


def star(b, target, clear=False):
    section(b, 'containers')
    selector = json.dumps('[data-container="' + target + '"] button[data-default]')
    exists = ui(b, f'!!document.querySelector({selector})')
    require(exists, 'Missing star for the default container')
    ui(b, f'document.querySelector({selector}).click()')
    expected = None if clear else target
    until(lambda: state(b)['settings'].get('assignmentDefault') == expected, 'Saved star')
    until(lambda: ui(b, """(()=>{
        const star=document.querySelector(%s);
        return star.title && star.getAttribute('aria-label') &&
            star.getAttribute('aria-pressed')===%s &&
            document.querySelectorAll('button[data-default][aria-pressed=true]').length===%d;
    })()""" % (selector, json.dumps('false' if clear else 'true'), 0 if clear else 1)), 'Unique accessible star')


def trial(b, lab, args):
    win = browser_window(b)
    if args.addon.is_dir():
        b.install(args.addon)
    else:
        install(b, win, args.addon)
        b.ui = b.new()
        b.go(b.ui, b.extension + 'ui/options.html')
    verify_addon(b, win, ID, manifest_for(args.addon)['version'], True, args.addon.is_dir())
    configure(b, lab, args)
    a, other = b.stores['A'], b.stores['B']

    def js(code):
        return ui(b, '(()=>{const $=s=>document.querySelector(s);' + code + '})()')

    def wait(expr):
        return until(lambda: js('return !!(' + expr + ')'), expr, 8)

    def click(selector):
        wait(f'$({json.dumps(selector)})')
        js(f'$({json.dumps(selector)}).click()')

    def fill(selector, value):
        js(f'const n=$({json.dumps(selector)});n.value={json.dumps(value)};'
           'n.dispatchEvent(new Event("input",{bubbles:true}))')

    def settings():
        section(b, 'rules')
        wait("$('#new-rule')")

    settings()
    click('#new-rule')
    require(js("return $('dialog [name=target]').value") == '', 'Unexpected default on fresh install')
    js("$('dialog').close()")
    star(b, other)
    star(b, other, clear=True)
    star(b, other)
    settings()
    click('#new-rule')
    require(js("return $('dialog [name=target]').value") == other, 'Wrong initial assignment target')
    fill('dialog [name=host]', 'https://www.nexusmods.com/')
    controls = js("""return [$('#assignment-preview strong')?.textContent==='nexusmods.com',
        !!$('#clean-www'), !!$('#review-redundant')]""")
    print('CONTROL: URL preview, www cleanup and redundant review available', controls, flush=True)
    require(all(controls), 'Missing URL preview or www cleanup')
    require(js("""return $('dialog [name=host]').value==='https://www.nexusmods.com/' &&
        [...document.querySelectorAll('#assignment-preview s')].map(n=>n.textContent).join('')==='https://www./'
        && !$('dialog [type=submit]').disabled"""), 'Keep editable input and strike only removed components')
    fill('dialog [name=host]', 'http://127.0.0.1:8080/mods')
    wait("$('dialog [name=mode]').value==='exact' && $('#assignment-preview strong').textContent==='127.0.0.1'")
    fill('dialog [name=host]', 'https://test:pass@example.org/')
    wait("$('dialog [type=submit]').disabled && !$('#assignment-preview').textContent.includes('pass')")
    fill('dialog [name=host]', 'https://www.nexusmods.com/games?key=sensitive#private')
    wait("$('dialog [name=mode]').value==='domain' && !$('#assignment-preview').textContent.includes('sensitive')")
    fill('dialog [name=mode]', 'exact')
    wait("$('#assignment-preview strong').textContent==='www.nexusmods.com'")
    fill('dialog [name=mode]', 'domain')
    click('dialog [type=submit]')
    wait("!$('dialog').open")
    require(state(b)['settings']['assignments'][-1]['host']=='nexusmods.com', 'Pasted URL persisted in settings')
    print('PASS: pasted address, strikeout, exact switch, IP mode, credential rejection and stored hostname')
    click('#new-rule')
    fill('dialog [name=host]', 'WWW.Example.org.')
    fill('dialog [name=target]', a)
    checks = js("""return [!!$('#assignment-preview s'), !!$('#review-redundant')]""")
    print('CONTROL: stripped prefix and redundant review available', checks, flush=True)
    require(all(checks), 'Missing live www preview or on-demand review')
    require(js("""const input=$('dialog [name=host]'), p=$('#assignment-preview'), s=p.querySelector('s');
        return input.value==='WWW.Example.org.' && input.getAttribute('aria-describedby')===p.id &&
        s.textContent==='www.' && getComputedStyle(s).textDecorationLine.includes('line-through') &&
        getComputedStyle(s).color!==getComputedStyle(p.querySelector('strong')).color &&
        p.innerText.includes('example.org') && p.textContent.includes('subdomains')"""), 'Live accessible preview')
    fill('dialog [name=mode]', 'exact')
    wait("!$('#assignment-preview s') && $('#assignment-preview').innerText.includes('www.example.org')")
    fill('dialog [name=mode]', 'domain')
    fill('dialog [name=host]', 'www.co.uk')
    wait("$('#assignment-preview').innerText.includes('suffix') && $('dialog [type=submit]').disabled")
    fill('dialog [name=host]', 'www.www.example.org')
    click('dialog [type=submit]')
    wait("!$('dialog').open")
    saved = state(b)['settings']
    item = saved['assignments'][-1]
    require(item['host'] == 'www.example.org', 'Exactly one strip')
    require(item['target'] == a and saved['assignmentDefault'] == other, 'Override changed the star')
    click('[data-umac-id="' + item['id'] + '"] button:not(.pill)')
    require(js("return $('dialog [name=target]').value") == a, 'Edit used the default')
    fill('dialog [name=host]', 'https://www.example.org/docs#edit')
    wait("$('#assignment-preview strong').textContent==='www.example.org'")
    click('dialog [type=submit]')
    wait("!$('dialog').open")
    require(state(b)['settings']['assignments'][-1]==item,'Editing an address shortened an existing www host')
    click('#new-rule')
    require(js("return $('dialog [name=target]').value") == other, 'Next rule lost the default')
    fill('dialog [name=host]', 'www.www.example.org')
    wait("$('#assignment-preview').textContent.includes('already') && $('dialog [type=submit]').disabled")
    js("$('dialog').close()")
    print('PASS: unchanged input, accessible prefix, exact switch, blocked suffix, one strip and collision')

    star(b, a)
    require(b.message(op='export')['backup']['assignmentDefault'] == a, 'Lost star in backup')
    old = state(b)
    old['settings']['assignments'].append(dict(id='disabled', host=lab.hosts['www'], mode='exact',
                                                target=other, enabled=False))
    b.message(op='save', settings=old['settings'], revision=old['revision'])
    print('PASS: star, clear, switch, explicit override, edit and next assignment')

    def open_site(label, path, owner):
        url = lab.url(label, path)
        ui(b, 'browser.tabs.create({active:true,cookieStoreId:%s,url:%s}).then(t=>t.id)' %
           (json.dumps(b.stores[owner] if owner else 'firefox-default'), json.dumps(url)))
        if owner:
            tab_for(b, url, owner, foreground=True)
            require([e['endpoint'] for e in lab.hits(path=path)] == [owner], 'Unexpected route '+path)
        return url

    url = open_site('www', 'prefilled', None)
    until(lambda: lab.hits(path='prefilled'), 'initial page')
    until(lambda: ui(b, 'browser.tabs.query({active:true,currentWindow:true}).then(([t])=>t.status==="complete" && t.url===%s)' %
                     json.dumps(url)), 'active www tab')
    ui(b, 'browser.browserAction.openPopup().then(()=>true)')

    def popup(code):
        return ui(b, """(()=>{const p=browser.extension.getViews({type:'popup'})[0];
            if (!p) return null;const $=s=>p.document.querySelector(s);%s})()""" % code)

    until(lambda: popup("return $('#assignment-preview s')?.textContent==='www.'"), 'prefilled toolbar')
    popup("$('details').open=true")
    def ready():
        return popup("""return $('details [name=target]').value===%s && !$('#assign').disabled
            && $('.preview').textContent.includes('Test A')""" % json.dumps(a))
    until(ready, 'automatic preview without target input')
    def scope(value):
        popup("""const n=$('details [name=mode]');n.value=%s;
            n.dispatchEvent(new p.Event('input',{bubbles:true}))""" % json.dumps(value))
    scope('exact')
    until(lambda: popup("return !$('details [name=target]').value && $('#assign').disabled"),
          'disabled existing assignment needs a deliberate replacement')
    scope('domain')
    until(ready, 'restore new assignment preview')
    popup("""const n=$('details [name=host]');n.value=%s;
        n.dispatchEvent(new p.Event('input',{bubbles:true}))""" % json.dumps(url + '?different=1#fragment'))
    until(ready, 'pasted popup URL preview')
    require([e['endpoint'] for e in lab.hits(path='prefilled')] == ['direct'], 'Preview caused contact')
    print('PASS: star preview, disabled rule protection and unchanged unassigned route')
    popup("$('#assign').click()")
    tab_for(b, url, 'A', foreground=True)
    require(state(b)['settings']['assignments'][-1]['host']==lab.hosts['parent'], 'Popup stored original hostname')
    require([e['endpoint'] for e in lab.hits(path='prefilled')] == ['direct','A'], 'Original URL via proxy A')
    print('PASS: toolbar preview saved the parent and reopened the original URL via A')

    def rule(host, target):
        return dict(id=host, host=host, target=target, mode='domain', enabled=True)

    before=state(b)
    s=before['settings']
    parent=lab.hosts['parent']
    media='media.'+parent
    child=lab.hosts['child']
    s['assignments'].extend([rule(media,a),rule(child,a),rule('shop.'+parent,other),
                             rule('www.shop.'+parent,a),rule(lab.hosts['www'],a)])
    b.message(op='save',revision=before['revision'],settings=s)
    open_site('child','before-cleanup','A')
    settings()
    ui(b, 'browser.tabs.getCurrent().then(t=>browser.tabs.update(t.id,{active:true})).then(()=>true)')
    wait('!document.hidden')
    fill('[name=search]', 'media.')
    click('#review-redundant')
    wait("$('#cleanup-review')")
    require(js("return document.querySelectorAll('dialog [data-child]').length") == 2, 'Filtered review')
    wait("$('dialog [type=submit]').disabled")
    js("$('dialog button[type=button]').click()")
    wait("!$('dialog').open")
    require(state(b)['settings']['assignments']==s['assignments'],'Cancel modified assignments')
    click('#review-redundant')
    wait("$('#cleanup-review')")
    js("window.closedReviews=0; $('dialog').addEventListener('close',()=>closedReviews++)")
    click('dialog [data-child="'+media+'"]')
    wait("!$('dialog [type=submit]').disabled")
    click('dialog [type=submit]')
    wait("!$('dialog').open || document.querySelectorAll('dialog [data-child]').length===1")
    require(js("""return !!$('dialog[open] #cleanup-review') && !closedReviews &&
        document.activeElement.dataset.child===%s && !$('dialog input:checked') &&
        $('dialog [type=submit]').disabled && $('dialog [data-parent]').dataset.parent===%s""" %
        (json.dumps(child),json.dumps(parent))), 'SET-007 keep review open, focus the child and update its parent')
    require(state(b)['settings']['assignments']==[r for r in s['assignments'] if r['host']!=media],
            'Only the checked parent should have been removed')
    click('dialog [data-child="'+child+'"]')
    wait("!$('dialog [type=submit]').disabled")
    # Fail the list reload after the actual verified write. A refresh must never repeat it.
    js("""const send=browser.runtime.sendMessage.bind(browser.runtime);
        window.writes=0;
        browser.runtime.sendMessage=async (m,...rest)=>{
            if(m.op==='cleanupApply') writes++;
            if(m.op==='cleanupPreview' && writes && !window.failedOnce){
                window.failedOnce=true;
                return {error:'Synthetic review failure'};
            }
            return send(m,...rest);
        }""")
    js("const button=$('dialog [type=submit]'); button.click(); button.click()")
    wait("$('dialog[open] #edit-error:not([hidden])')?.innerText.includes('Synthetic review failure')")
    require(js("return /saved|removed/i.test($('#edit-error').innerText) && writes===1"),
            'A failed refresh must distinguish the successful save')
    js("[...document.querySelectorAll('dialog button')].find(n=>n.textContent==='Refresh').click()")

    def finish_review():
        wait("""$('dialog[open] #cleanup-review')?.innerText.includes('No more rules to review in this view')
             && document.activeElement.textContent==='Close'""")
        require(js("return !$('dialog [data-child]') && $('[name=search]').value==='media.'"),
                'Expected empty filtered review')
        js("document.activeElement.click()")
        wait("!$('dialog').open")

    finish_review()
    expected=[r for r in s['assignments'] if r['host'] not in (child,media)]
    require(js('return writes')==1 and state(b)['settings']['assignments']==expected,
            'Refresh repeated a removal or changed the wrong rule')
    print('PASS: consecutive UMAC removals, fresh parent, focus, failed refresh without replay and explicit Close')

    # Restore the fixture to keep the independent two-rule batch and backup checks.
    b.message(op='save',revision=state(b)['revision'],settings=s)
    settings()
    fill('[name=search]', 'media.')
    click('#review-redundant')
    wait("$('#cleanup-review')")
    for host in (child,media):
        click('dialog [data-child="'+host+'"]')
    wait("!$('dialog [type=submit]').disabled && $('dialog [type=submit]').textContent.includes('2')")
    require(js("""return [...document.querySelectorAll('dialog [data-parent]')].every(e=>e.dataset.parent===%s)
        && document.querySelectorAll('dialog [data-parent]').length===2 && $('dialog').innerText.includes('Test A')""" %
               json.dumps(parent)), 'Surviving parent and route preview')
    click('dialog [type=submit]')
    finish_review()
    require(state(b)['settings']['assignments']==expected, 'Changed hidden row, survivor or exception')
    require(js("return $('[name=search]').value")== 'media.', 'Filter lost')
    backup=b.message(op='export')['backup']
    require(backup['assignments']==expected,'Backup differs')
    b.message(op='preview',backup=backup)
    b.message(op='restore',backup=backup,revision=state(b)['revision'],
              mapping={c['id']:c['id'] for c in backup['containers']})
    require(state(b)['settings']['assignments']==expected, 'Restore rewrote an existing domain')
    require(state(b)['settings']['assignmentDefault'] == a, 'Lost default on restore')
    open_site('child','after-cleanup','A')
    print('PASS: cancellation, filtered chain, final survivor, preserved IDs, backup and one GET on A before and after')

    before=state(b)
    old=rule('www.clean.'+parent,other)
    before['settings']['assignments'].append(old)
    b.message(op='save',revision=before['revision'],settings=before['settings'])
    open_site('sibling','before-rename','A')
    settings()
    ui(b, 'browser.tabs.getCurrent().then(t=>browser.tabs.update(t.id,{active:true})).then(()=>true)')
    wait('!document.hidden')
    fill('[name=search]', 'www.')
    click('#clean-www')
    wait("$('#www-review')")
    require(js("""return !$('dialog input:checked') && $('dialog [type=submit]').disabled &&
        !!$('dialog [data-action=rename]') && !!$('dialog [data-action=remove]') &&
        !!$('dialog [data-action=skip]') && !$('dialog [data-action=skip] input')"""),
        'Expected unchecked renames and removals, separate conflict and exact skips')
    click('#www-all')
    wait("!$('dialog [type=submit]').disabled && $('dialog [type=submit]').textContent.includes('3')")
    require(js("""return $('dialog').innerText.includes('Before') && $('dialog').innerText.includes('After') &&
        $('dialog').innerText.includes('Test B')"""), 'Missing combined route preview')
    click('#www-all')
    wait("!$('dialog input:checked') && $('dialog [type=submit]').disabled")
    click('#www-all')
    wait("!$('dialog [type=submit]').disabled")
    js("$('dialog').close()")
    wait("!$('dialog').open")
    require(state(b)['settings']==before['settings'], 'Cancelled www batch saved changes')
    click('#clean-www')
    wait("$('#www-review')")
    for host in (old['host'],lab.hosts['www']):
        click('dialog [data-child="'+host+'"]')
    wait("!$('dialog [type=submit]').disabled && $('dialog [type=submit]').textContent.includes('2')")
    click('dialog [type=submit]')
    wait("!$('dialog').open")
    changed=[dict(r,host='clean.'+parent) if r==old else r for r in before['settings']['assignments']
             if r['id']!=lab.hosts['www']]
    require(state(b)['settings']==dict(before['settings'],assignments=changed), 'Incorrect selective www cleanup')
    require(b.message(op='export')['backup']['assignments']==changed, 'Incorrect backup after www cleanup')
    open_site('sibling','after-rename','B')
    print('PASS: www select all, skips, cancel, rename and removal, backup and sibling proxy A to B')


def paired(args):
    with Lab() as first, session(first,args) as a, Lab() as second, session(second,args) as b:
        left, _, _ = prepare(a,browser_window(a),args,[WORK,OTHER],{})
        right, _, _ = prepare(b,browser_window(b),args,[OTHER,WORK],{})
        require(left[WORK]!=right[WORK], 'Need different local container IDs')
        star(a,left[WORK])
        section(a,'sync')
        author=join(a,'upload')
        seq=transfer(a,b,author)
        peer=join(b,'download')
        require(state(b)['settings']['assignmentDefault']==right[WORK], 'Wrong downloaded star')
        star(b,right[OTHER])
        back=transfer(b,a,peer)
        until(lambda: state(a)['settings'].get('assignmentDefault')==left[OTHER], 'returning star')
        star(b,right[OTHER],clear=True)
        transfer(b,a,peer,back)
        until(lambda: not state(a)['settings'].get('assignmentDefault'), 'cleared peer star')
        print('PASS: paired profiles shared and cleared the default in both directions across distinct IDs')
        child=dict(id='child',host='media.example.org',target=left[WORK],enabled=True,mode='domain')
        parent=dict(child,id='parent',host='www.example.org')
        for rule in (child,parent):
            a.message(op='addAssignment',rule=rule,revision=state(a)['revision'])
        seq=transfer(a,b,author,seq)
        until(lambda: len(state(b)['settings']['assignments'])==2, 'two delivered assignments')
        plan=a.message(op='cleanupPreview',visible=['child','parent'],selected=['child'],
                       revision=state(a)['revision'])
        a.message(op='cleanupApply',token=plan['token'])
        seq=transfer(a,b,author,seq)
        until(lambda: len(state(b)['settings']['assignments'])==1, 'accepted cleanup delivered')
        survivor,=state(b)['settings']['assignments']
        require(survivor==dict(parent,host='example.org',target=right[WORK]),'Unexpected peer rule')
        print('PASS: two profiles received the shortened rule and selected removal with local IDs')
        saved=state(a)
        saved['settings']['assignments'].extend([dict(child,host='www.example.org'),
                                                 dict(child,id='rename',host='www.rename.org')])
        a.message(op='save',settings=saved['settings'],revision=saved['revision'])
        seq=transfer(a,b,author,seq)
        until(lambda: len(state(b)['settings']['assignments'])==3, 'original www rules on second profile')
        plan=a.message(op='cleanupPreview',kind='www',visible=['child','rename'],selected=['child','rename'],
                       revision=state(a)['revision'])
        a.message(op='cleanupApply',token=plan['token'])
        transfer(a,b,author,seq)
        until(lambda: len(state(b)['settings']['assignments'])==2, 'selected www changes on second profile')
        require(sorted(state(b)['settings']['assignments'],key=lambda r:r['id'])==
                [survivor,dict(child,id='rename',host='rename.org',target=right[WORK])], 'Unexpected peer www changes')
        print('PASS: www rename and removal delivered with preserved rule ID and mapped container')


if __name__ == '__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--firefox',required=True,type=Path)
    parser.add_argument('--addon',default=Path('src'),type=Path)
    args=parser.parse_args()
    args.addon,args.firefox=args.addon.resolve(),args.firefox.resolve()
    args.case,args.protocol='domain-rules','http'
    args.doh=args.normal=args.default_c=args.headed=False
    args.no_speculation=True
    with Lab() as lab:
        base='demo-'+lab.id+'.example.org'
        lab.hosts.update(parent=base,www='www.'+base,child='api.media.'+base,sibling='other.clean.'+base)
        with session(lab,args) as browser:
            trial(browser,lab,args)
    paired(args)
