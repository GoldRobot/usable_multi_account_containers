"""Use real mouse actions on the public GitHub Releases page in isolated Firefox profiles."""
import argparse
import json
from pathlib import Path
import time
import uuid

from firefox import browser_process, disposable_directory, manifest_for
from firefox_priority import verify_addon
from lab import require, until
from scenarios import check_empty_destination
from signed_install import browser_window, install, ID
from upgrade import RELEASES


def probe(args, button, keep_empty, assigned):
    package = args.addon.resolve()
    version = manifest_for(package)['version']
    asset = args.asset
    # The release index is paginated. Keep the chosen asset in view across releases.
    page = f'{RELEASES}/tag/v{asset}'
    link = f'{RELEASES}/download/v{asset}/umac-{asset}.xpi'
    mode = 'middle' if button else 'left'
    with disposable_directory() as profile:
        uid=str(uuid.uuid4())
        prefs={'extensions.webextensions.uuids': json.dumps({ID:uid}),
            'browser.shell.checkDefaultBrowser':False,'browser.download.folderList':2,
            'browser.download.dir':str(profile),'browser.download.useDownloadDir':True,
            'browser.startup.homepage_override.mstone':'ignore',
            'network.captive-portal-service.enabled':False,'network.connectivity-service.enabled':False}
        (profile/'user.js').write_text(''.join(f'user_pref({json.dumps(k)}, {json.dumps(v)});\n' for k,v in prefs.items()),encoding='utf-8')
        with browser_process(args.firefox.resolve(),profile,uid) as b:
            win=browser_window(b)
            def chrome(expr):return b.evaluate(win,expr)
            def ui(expr):return b.evaluate(b.ui,expr)
            print('CASE',mode,'keep empty destination',keep_empty,'assigned',assigned,chrome('Services.appinfo.version'))
            if args.signed:
                install(b,win,package)
            else:
                b.call('webExtension.install',extensionData={'type':'path','path':str(package)})
            verify_addon(b,win,ID,version,True,temporary=not args.signed)
            b.ui=b.new()
            b.go(b.ui,b.extension+'ui/options.html')
            state=b.message(op='state')
            s=state['settings']
            store=s['containers'][0]['id']
            # This trial needs a cross-container transfer on the first unmatched hop.
            s['containers'][0]['limit']=True
            require(s['keepOriginalTab'] is True, 'Keep original tab must default to on')
            if not args.legacy:
                require(s['keepEmptyDestinationTabs'] is True, 'Keep empty destination tabs must default to on')
                if not keep_empty:
                    s['keepEmptyDestinationTabs']=False
            if assigned:
                s['assignments'].append(dict(id='local',host='github.com',mode='domain',target=store,enabled=True))
            b.message(op='save',settings=s,revision=state['revision'])
            assoc=dict(site='github.com',cookieStoreId=store)
            ui(f'browser.contextualIdentities.setSiteAssociation({json.dumps(assoc)})')
            until(lambda:any(n['site']=='github.com' and n['cookieStoreId']==store for n in b.message(op='state')['associations']),'native rule')
            origin=ui("browser.tabs.create({cookieStoreId:"+json.dumps(store)+",url:"+json.dumps(page)+"}).then(t=>t.id)")
            ctx=until(lambda:next((t['context'] for t in b.tabs() if t['url']==page),None),'release page',35)
            b.call('browsingContext.activate',context=ctx)
            def position():
                return b.evaluate(ctx,"""(()=>{
                   const a=Array.from(document.links).find(a=>a.href===%s);
                   if (!a) {
                     const f=document.querySelector('include-fragment[src*="expanded_assets/v%s"]');
                     if(f){ const details=f.closest('details'); if(details)details.open=true; f.scrollIntoView({block:'center'}); }
                     return null;
                   }
                   const details=a.closest('details'); if(details)details.open=true;
                   a.scrollIntoView({block:'center',behavior:'instant'});
                   let r=a.getBoundingClientRect();
                   const x=Math.floor(r.x+r.width/2),y=Math.floor(r.y+r.height/2);
                   if(document.elementFromPoint(x,y)?.closest('a')!==a)return null;
                   return [x,y,a.target,a.hasAttribute('download')];
                })()"""%(json.dumps(link),asset))
            until(position,'visible XPI asset link',30)
            if not assigned:
                # Start in a named tab, then remove the setup association so
                # the click runs with no local rules or Firefox assignments.
                ui("browser.contextualIdentities.removeSiteAssociation({site:'github.com'})")
                until(lambda:not b.message(op='state')['associations'],'Firefox assignment removed')
                rules=b.message(op='state')['settings']
                require(not rules['assignments'] and not rules['inheritance'],'Expected empty local rules')
            time.sleep(.6)
            x,y,target,download=until(position,'stable XPI link')
            print('Link target',target,'download attribute',download)
            require(ui('browser.tabs.query({active:true,currentWindow:true}).then(t=>t[0].cookieStoreId)')==store,'wrong initial container')
            # Keep a real Back entry and a marker in this document. A newly
            # loaded copy of the same URL is not the original tab.
            marker=b.evaluate(ctx,"""(()=>{
                const input=document.createElement('input');
                input.id='umac-unsaved';input.value='draft';document.body.append(input);
                history.pushState(history.state,'','#umac-test');
                return history.length;
            })()""")
            def tab_ids():
                return ui("browser.tabs.query({}).then(ts=>ts.map(t=>t.id).sort())")
            before=tab_ids()
            ui("""(()=>{
                window.created=[];
                browser.tabs.onCreated.addListener(t=>created.push(t.cookieStoreId));
                return true;
            })()""")
            # Observe only hosts and response metadata. Never log temporary
            # signed asset URLs or grant any website installation permission.
            chrome("""(()=>{
                window.recorded=[];
                Services.obs.addObserver(c=>{
                    try {
                        c.QueryInterface(Ci.nsIHttpChannel);
                        const host=c.URI.host;
                        if (host!=='release-assets.githubusercontent.com' &&
                            !(host==='github.com' && c.URI.spec.split('?')[0].endsWith('.xpi'))) return;
                        let blockedBy=null;
                        try { blockedBy=c.QueryInterface(Ci.nsIPropertyBag).getProperty('cancelledByExtension'); } catch {}
                        window.recorded.push([host,c.loadInfo.originAttributes.userContextId,
                            c.responseStatus,c.contentType,c.status,blockedBy]);
                    } catch {}
                },'http-on-stop-request');
                return true;
            })()""")
            b.call('input.performActions',context=ctx,actions=[dict(type='pointer',id='mouse',
                parameters=dict(pointerType='mouse'),actions=[dict(type='pointerMove',x=x,y=y),
                dict(type='pointerDown',button=button),dict(type='pointerUp',button=button)])])
            def asset_response():
                return next((r for r in chrome('window.recorded') if
                    r[0]=='release-assets.githubusercontent.com' and r[2]==200),None)
            try:
                response=until(asset_response,'GitHub release asset HTTP 200',30)
                check_empty_destination(b,before,keep_empty)
            finally:
                print('Network',chrome('window.recorded'),'new tab stores',ui('window.created'),flush=True)
            first_store=int(store.split('-')[-1]) if assigned else 0
            require(any(r[:3]==['github.com',first_store,302] for r in chrome('window.recorded')),
                    'Unexpected container for the GitHub redirect')
            require(response[1]==0 and response[3]=='application/x-xpinstall' and not response[5],
                    'XPI did not reach Firefox in No Container')
            require(ui('window.created')==([store] if button else [])+['firefox-default'],
                    'Unexpected click routing')
            require(ui('browser.tabs.query({active:true,currentWindow:true}).then(t=>[t[0].id,t[0].cookieStoreId])')
                    ==[origin,store], 'Original release tab lost focus or changed store')
            require(b.evaluate(ctx,"[history.length,location.hash,document.querySelector('#umac-unsaved')?.value]")
                    ==[marker,'#umac-test','draft'], 'Document or history changed')
            b.call('browsingContext.traverseHistory',context=ctx,delta=-1)
            until(lambda:b.evaluate(ctx,"location.href") == page,'Back on original page')
            require(b.evaluate(ctx,"document.querySelector('#umac-unsaved')?.value")=='draft','Back lost document')
            print(f'PASS: {mode} click on umac-{asset}.xpi, keep empty destination={keep_empty}, '
                  f'original tab, focus, draft and Back preserved. Firefox channel status={response[4]}. '
                  'This check covers tab behavior only.')


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--firefox',required=True,type=Path)
    parser.add_argument('--addon',required=True,type=Path)
    parser.add_argument('--signed',action='store_true')
    parser.add_argument('--asset',default='0.1.7')
    args=parser.parse_args()
    # The published 0.1.7 upgrade check predates the new preference.
    args.legacy=args.signed and manifest_for(args.addon)['version']=='0.1.7'
    for keep_empty in ((False,) if args.legacy else (True,False)):
        for assigned in (False,True):
            for button in (0,1):
                probe(args,button,keep_empty,assigned)
