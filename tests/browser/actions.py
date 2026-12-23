"""Page-initiated transitions and refusal to transfer form data in Firefox."""
import argparse
import json
from pathlib import Path
import time

from firefox import session
from lab import Lab, require, until
from product import calibrate
from scenarios import assign_shared, configure, tab_for, notice


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--firefox', required=True, type=Path)
    parser.add_argument('--addon', type=Path, default=Path('dist/umac-0.1.0.xpi'))
    parser.add_argument('--certutil', default='certutil')
    parser.add_argument('--case',choices=['middle','popup','noopener','post','frame'],required=True)
    parser.add_argument('--local-dns', action='store_true')
    args=parser.parse_args()
    args.addon=args.addon.resolve()
    args.protocol,args.default_c='http',False
    args.headed=args.no_speculation=args.normal=False
    args.doh=not args.local_dns
    with Lab() as lab:
        try:
            with session(lab,args) as browser:
                blank=calibrate(browser,lab,args)
                browser.install(args.addon)
                configure(browser,lab,args)
                if args.case in ('popup','noopener'):
                    assign_shared(browser, lab)  # Inherit A before the conflicting local B rule.
                source=lab.url('a','home')
                browser.go(blank,source,'none')
                _,ctx=tab_for(browser,source,'A')
                require(lab.hits(endpoint='A',path='home'),'Expected proxied control')
                browser.call('browsingContext.activate',context=ctx)
                mode=args.case
                dest=lab.url('b' if mode in ('post','frame','middle') else 'shared',mode)
                start=len(lab.hits())
                lab.record('runner','action',case=mode)
                x,y=browser.evaluate(ctx,"""(() => {
                  const link=document.querySelector('#b');
                  link.href=DEST;
                  const mode=MODE;
                  if(mode==='popup' || mode==='noopener') {
                    link.onclick=e=>{e.preventDefault();window.open(link.href,'_blank',mode==='popup'?'popup':'noopener,noreferrer')};
                  } else if(mode==='post') {
                    link.onclick=e=>{
                      e.preventDefault();
                      const form=document.createElement('form');
                      form.method='post';form.action=link.href;
                      const field=document.createElement('input');field.name='test';field.value='1';
                      form.appendChild(field);document.body.appendChild(form);form.submit();
                    };
                  } else if(mode==='frame') {
                    const frame=document.createElement('iframe');
                    frame.src=link.href;document.body.appendChild(frame);
                  }
                  const r=link.getBoundingClientRect();
                  return [Math.floor(r.x+r.width/2),Math.floor(r.y+r.height/2)];
                })()""".replace('DEST',json.dumps(dest)).replace('MODE',json.dumps(mode)))
                if mode!='frame':
                    btn=1 if mode=='middle' else 0
                    browser.call('input.performActions',context=ctx,actions=[dict(type='pointer',id='mouse',
                        parameters=dict(pointerType='mouse'),actions=[dict(type='pointerMove',x=x,y=y),
                        dict(type='pointerDown',button=btn),dict(type='pointerUp',button=btn)])])
                if mode=='post':
                    notice(browser,lab)
                elif mode=='frame':
                    until(lambda:lab.hits(endpoint='A',path=mode),'page-owned frame')
                else:
                    tab_for(browser,dest,'B' if mode=='middle' else 'A')
                time.sleep(2)
                rows=lab.hits()[start:]
                require(not any(e['kind']=='lookup' or e['endpoint'] in ('direct','C') for e in rows),
                        'Detected destination DNS or unexpected network route')
                require([e['endpoint'] for e in lab.hits(path=mode)]==
                        ([] if mode=='post' else ['B' if mode=='middle' else 'A']),'Wrong request(s)')
                require(len(browser.tabs())==(2 if mode in ('post','frame') else 3), 'Unexpected tab count')
                require(any(t['context']==ctx for t in browser.tabs()), 'Source tab closed')
                if mode=='middle':
                    require(browser.evaluate(browser.ui,'browser.tabs.query({active:true}).then(t=>t[0].url)')==source,
                            'Middle click stole focus')
                lab.record('runner','verified')
        finally:
            print(json.dumps(lab.events,indent=1))


if __name__=='__main__':
    main()
