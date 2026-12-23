"""Private-window exclusion on a synthetic destination, using only a disposable profile."""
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
    args=parser.parse_args()
    args.addon=args.addon.resolve()
    args.case,args.protocol,args.default_c='navigate','http',False
    args.headed=args.no_speculation=args.normal=False
    args.doh=True
    with Lab() as lab:
        try:
            with session(lab,args) as browser:
                blank=calibrate(browser,lab,args)
                browser.install(args.addon)
                configure(browser,lab,args)
                source=lab.url('a','normal')
                browser.go(blank,source,'none')
                tab_for(browser,source,'A')
                require(lab.hits(endpoint='A',path='normal'),'Expected proxied control')
                require(not browser.evaluate(browser.ui,'browser.extension.isAllowedIncognitoAccess()'),
                        'Unexpected incognito access')
                def windows():
                    return [w['context'] for w in browser.call('browsingContext.getTree',
                        **{'moz:scope':'chrome','maxDepth':0})['contexts'] if w['url'].endswith('browser.xhtml')]
                win=windows()[0]
                browser.evaluate(win,"(OpenBrowserWindow({private:true}),true)")
                private=until(lambda:next((w for w in windows() if w!=win),None),'private window')
                until(lambda:browser.evaluate(private,"typeof gBrowser !== 'undefined' && !!gBrowser.selectedBrowser"),
                      'ready private window')
                require(browser.evaluate(private,'PrivateBrowsingUtils.isWindowPrivate(window)'), 'Not private')
                dest=lab.url('b','private')
                start=len(lab.hits())
                lab.record('runner','private-window')
                browser.evaluate(private,"(gURLBar.select(),true)")
                until(lambda: browser.evaluate(private,"document.activeElement===gURLBar.inputField"), 'focused')
                steps=[dict(type=t,value=c) for c in dest+'\ue007' for t in ('keyDown','keyUp')]
                browser.call('input.performActions',context=private,actions=[dict(type='key',id='typing',actions=steps)])
                until(lambda: lab.hits(endpoint='direct',path='private'), 'expected private direct route')
                time.sleep(2)
                require(not any(e['endpoint'] in ('A','B','C') for e in lab.hits()[start:]),'Unexpected proxy')
                require(browser.evaluate(private,'gBrowser.selectedBrowser.currentURI.spec')==dest, 'Private URL moved')
                require(browser.evaluate(browser.ui,'browser.tabs.query({}).then(ts=>ts.length)')==2,
                        'Private tab disclosed or moved')
                lab.record('runner','private-excluded')
        finally:
            print(json.dumps(lab.events,indent=1))


if __name__=='__main__':
    main()
