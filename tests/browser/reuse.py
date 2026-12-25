"""Authenticated CONNECT origin check, including live reuse and HTTP/2 multiplexing.

Runs a loopback Node 22+ TLS origin in the browser lab's disposable PKI.
Reports only generated paths, protocol, connection ID and header presence.
"""
import argparse
import json
from pathlib import Path
import subprocess
import threading
import time

from firefox import session
from lab import Lab, require, until
from product import calibrate
from scenarios import configure, tab_for


SERVER = r"""
const fs=require('node:fs');
const http2=require('node:http2');
const tls={key:fs.readFileSync('peer.key'),cert:fs.readFileSync('peer.crt')};
const h2=process.argv[1]==='2';
const srv=h2 ? http2.createSecureServer(tls) : require('node:https').createServer(tls);
const connections=new WeakMap();
let serial=0;
srv.on('request',(req,res)=>{
  const conn=req.stream?.session || req.socket;
  if (!connections.has(conn)) connections.set(conn,++serial);
  console.log(JSON.stringify({version:req.httpVersion,connection:connections.get(conn),
    path:req.url,proxy:'proxy-authorization' in req.headers,origin:'authorization' in req.headers}));
  res.writeHead(200,{'content-type':'text/html','cache-control':'no-store'});
  res.end('<!doctype html><link rel="icon" href="data:,"><title>Trial</title>');
});
srv.listen(0,'127.0.0.1',()=>console.log(JSON.stringify({port:srv.address().port})));
"""


def check(browser, lab, blank, args):
    browser.install(args.addon)
    configure(browser, lab, args)
    child = subprocess.Popen(['node', '-e', SERVER, args.version], cwd=lab.root,
                             stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True)
    try:
        port = json.loads(child.stdout.readline())['port']
        original = lab.port
        lab.port = lambda name: port if name == 'origin' else original(name)

        def watch():
            for line in child.stdout:
                lab.record('origin', 'tunnel', **json.loads(line))
        thread = threading.Thread(target=watch, daemon=True)
        thread.start()
        start = len(lab.hits())
        for owner in 'AB':
            path = 'visit-' + owner
            url = lab.url(owner.lower(), path).replace('http:', 'https:')
            browser.go(blank if owner == 'A' else browser.new_source(), url, 'none')
            _, ctx = tab_for(browser, url, owner)
            browser.evaluate(ctx, """(async()=>{
                for (let i=0; i<3; i++)
                    await (await fetch('/serial-""" + owner + """-'+i)).text();
                await Promise.all([0,1,2].map(async i=>
                    (await fetch('/paired-""" + owner + """-'+i)).text()));
                return true;
            })()""")
            until(lambda: lab.hits(kind='tunnel', path='/paired-' + owner + '-2'), 'parallel requests')
        time.sleep(args.observe)
        events = lab.hits()[start:]
        origin = [e for e in events if e['kind']=='tunnel']
        require(not any(e['proxy'] or e['origin'] for e in origin), 'Origin received unwanted credentials')
        require(not any(e['endpoint'] in ('direct','C','B') or e['kind']=='lookup' for e in events),
                'Unexpected route or client DNS')
        for owner in 'AB':
            authority = f"{lab.hosts[owner.lower()]}:{lab.port('direct')}"
            attempts = [e for e in events if e['kind']=='connect' and e['host']==authority]
            require(attempts and all(e['account']==owner for e in attempts), 'Wrong CONNECT account')
            visits = [e for e in origin if '-'+owner in e['path']]
            require(len(visits)==7 and all(e['version'].startswith(args.version+'.') for e in visits),
                    'Incorrect TLS request count or protocol')
            require(len({e['connection'] for e in visits}) < len(visits), 'No reused tunnel observed')
    finally:
        child.terminate()
        child.wait(timeout=5)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--firefox', required=True, type=Path)
    parser.add_argument('--addon', type=Path, default=Path('dist/umac-0.1.0.xpi'))
    parser.add_argument('--version', choices=['1','2'], default='2', help='TLS origin HTTP protocol')
    parser.add_argument('--protocol', choices=['http','https'], default='http')
    parser.add_argument('--certutil', default='certutil')
    parser.add_argument('--observe', type=float, default=2.0)
    args = parser.parse_args()
    args.addon = args.addon.resolve()
    args.case, args.default_c, args.doh = 'connect-accounts', False, True
    args.headed = args.no_speculation = args.normal = False
    require(args.observe > 0, 'Choose a positive observation duration')
    with Lab() as lab:
        try:
            with session(lab, args) as browser:
                blank = calibrate(browser, lab, args)
                check(browser, lab, blank, args)
        finally:
            print(json.dumps(lab.events, indent=1))


if __name__ == '__main__':
    main()
