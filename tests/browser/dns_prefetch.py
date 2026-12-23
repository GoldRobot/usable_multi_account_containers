"""Probe DNS prefetch with a synthetic host and a calibrated DNS-over-HTTPS sensor."""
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
    parser.add_argument('--observe', type=float, default=3.0)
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
                url=lab.url('a','home')
                browser.go(blank,url,'none')
                tab,ctx=tab_for(browser,url,'A')
                require(lab.hits(endpoint='A',path='home'),'Work page')
                host=lab.hosts['hint']
                lab.record('runner','insert DNS hint')
                browser.evaluate(ctx, """(()=>{
                  const link = document.createElement('link');
                  link.rel='dns-prefetch';
                  link.href='//"""+host+"""';
                  document.head.appendChild(link);
                  return true;
                })()""")
                time.sleep(args.observe)
                lab.record('runner','hint end')
                browser.evaluate(ctx,'(new Image()).src='+json.dumps(lab.url('hint','pixel-after')))
                until(lambda:lab.hits(endpoint='A',path='pixel-after'),'embedded image on A')
                require(not lab.hits(kind='lookup',host=host),'Client resolved hinted destination')
        finally:
            print(json.dumps(lab.events, indent=1))


if __name__ == '__main__':
    main()
