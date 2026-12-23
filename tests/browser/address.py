"""Type into Firefox's real address bar in a disposable, headless BiDi lab."""
import argparse
import json
from pathlib import Path
import time

from firefox import session
from lab import Lab, require, until
from product import calibrate
from scenarios import configure, tab_for


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--firefox', required=True, type=Path)
    parser.add_argument('--addon', type=Path, default=Path('dist/umac-0.1.0.xpi'))
    parser.add_argument('--certutil', default='certutil')
    parser.add_argument('--ambiguous', action='store_true')
    parser.add_argument('--paste', action='store_true',help='Use the disposable headless browser clipboard')
    parser.add_argument('--observe', type=float, default=3)
    args = parser.parse_args()
    args.addon = args.addon.resolve()
    args.case, args.protocol, args.default_c = 'navigate', 'http', False
    args.headed = args.no_speculation = args.normal = False
    args.doh = True
    require(args.observe > 0, 'Choose a positive observation duration')
    with Lab() as lab:
        try:
            with session(lab, args) as browser:
                blank = calibrate(browser, lab, args)
                browser.install(args.addon)
                configure(browser, lab, args)
                url=lab.url('a','home')+'?keep=1#visible'
                browser.go(blank,url,'none')
                _,ctx=tab_for(browser,url,'A')
                browser.call('browsingContext.activate',context=ctx)
                chrome=browser.call('browsingContext.getTree',**{'moz:scope':'chrome','maxDepth':0})
                win=next(w['context'] for w in chrome['contexts'] if w['url'].endswith('browser.xhtml'))
                dest=lab.url('shared' if args.ambiguous else 'b','typed')
                browser.evaluate(browser.ui, """(() => {
                  window.stages=[];
                  for (const phase of ['onBeforeNavigate','onCommitted']) {
                    browser.webNavigation[phase].addListener(d=>{
                      if (d.url===DEST) window.stages.push({
                        phase,transition:d.transitionType || null,qualifiers:d.transitionQualifiers || []
                      });
                    });
                  }
                  return true;
                })()""".replace('DEST',json.dumps(dest)))
                # Focus only. WebDriver sends actual key actions and Return to
                # browser chrome. No assignment to the address value or tab URL.
                browser.evaluate(win,"(gURLBar.select(),true)")
                until(lambda: browser.evaluate(win,"document.activeElement===gURLBar.inputField"), 'address bar focus')

                def keys(text):
                    steps=[dict(type=t,value=c) for c in text for t in ('keyDown','keyUp')]
                    browser.call('input.performActions',context=win,actions=[
                        dict(type='key',id='typing',actions=steps)])

                start=len(lab.hits())
                lab.record('runner','paste' if args.paste else 'typing',ambiguous=args.ambiguous)
                if args.paste:
                    # In this disposable, headless browser copy only the synthetic URL.
                    browser.evaluate(win,"""(() => {
                      const temp=document.createElementNS('http://www.w3.org/1999/xhtml','input');
                      document.documentElement.append(temp);
                      temp.value=DEST;
                      temp.select();
                      if (!document.execCommand('copy')) throw Error('Copy unavailable');
                      temp.remove();
                      gURLBar.select();
                      return true;
                    })()""".replace('DEST',json.dumps(dest)))
                    browser.call('input.performActions',context=win,actions=[dict(type='key',id='typing',actions=[
                        dict(type=t,value=k) for t,k in [('keyDown','\ue009'),('keyDown','v'),
                            ('keyUp','v'),('keyUp','\ue009')]])])
                else:
                    keys(dest)
                require(browser.evaluate(win,'gURLBar.value')==dest, 'Firefox address input mismatch')
                lab.record('runner','submit')
                keys('\ue007')
                if args.ambiguous:
                    prompt=until(lambda:next((t['context'] for t in browser.tabs()
                                 if t['url'].startswith(browser.extension+'choice.html#')),None),'ambiguity prompt')
                    until(lambda:browser.evaluate(prompt,"document.querySelectorAll('#choices button').length===2"),
                          'exactly two routes')
                    browser.evaluate(prompt,"document.querySelector('#cancel').click()")
                    until(lambda: all(t['context']!=prompt for t in browser.tabs()), 'cancel prompt')
                else:
                    tab_for(browser,dest,'B')
                time.sleep(args.observe)
                stages=browser.evaluate(browser.ui,"window.stages")
                lab.record('runner','navigation-events',observations=stages)
                rows=lab.hits()[start:]
                require(any(r['phase']=='onBeforeNavigate' for r in stages),'Missing early address event')
                require(not any(e['kind']=='lookup' or e['endpoint'] in ('direct','A','C')
                                for e in rows),'Destination DNS, direct or wrong-proxy traffic')
                requests=lab.hits(path='typed')
                if args.ambiguous:
                    require(not requests and not any(e['endpoint']=='B' for e in rows),'Contact on cancel')
                else:
                    require([e['endpoint'] for e in requests]==['B'],'Expected one attempt via B')
        finally:
            print(json.dumps(lab.events,indent=1))


if __name__=='__main__':
    main()
