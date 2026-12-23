"""Loopback-only Firefox proxy protocol probe. This is separate from the product.
Usage: python accounts.py /absolute/path/to/firefox [http socks socks4 https]
"""
import base64
import collections
import contextlib
import json
import os
import secrets
import socketserver
import ssl
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path
from websockets.sync.client import connect


def string(stream):
    buf = bytearray()
    for _ in range(256):
        c = stream.read(1)
        if c == b'\0':
            return bytes(buf)
        if not c:
            break
        buf.extend(c)
    raise ValueError()


class Endpoint(socketserver.StreamRequestHandler):
    def handle(self):
        try:
            self.request.settimeout(8)
            self.serve()
        except (OSError, EOFError, IndexError, ValueError):
            return  # Ignore sockets opened without a request.

    def serve(self):
        f = self.rfile
        send = self.wfile.write
        mode = self.server.mode
        label = None
        hostname = None
        if mode == 'socks':
            assert f.read(3) == b'\x05\x01\x02'
            send(b'\x05\x02')
            assert f.read(1) == b'\x01'
            pair = tuple(f.read(f.read(1)[0]) for _ in range(2))
            label = self.server.logins.get(pair, 'invalid')
            send(b'\x01\x00')
            assert f.read(4) == b'\x05\x01\x00\x03'
            hostname = f.read(f.read(1)[0])
            f.read(2)
            send(b'\x05\x00\x00\x01\x7f\x00\x00\x01\x00\x50')
        elif mode == 'socks4':
            header = f.read(8)
            assert header[:2] == b'\x04\x01' and header[4:7] == bytes(3) and header[7]
            user = string(f)
            label = next((v for (u, _), v in self.server.logins.items() if u == user), 'invalid')
            hostname = string(f)
            send(b'\0\x5a' + bytes(6))
        first = f.readline(4096).split()
        if not first:
            return
        path = first[1].split(b'/')[-1].decode()
        headers = {}
        while line := f.readline(8192).strip():
            k, _, v = line.partition(b':')
            headers[k.lower()] = v.strip()
        if path not in self.server.paths:
            return
        if mode in ('http', 'https'):
            auth = headers.get(b'proxy-authorization')
            if not auth:
                self.server.events.append((path, 'challenge'))
                send(b'HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm="lab"\r\nContent-Length: 0\r\nConnection: close\r\n\r\n')
                return
            label = self.server.tokens.get(auth, 'invalid')
        elif hostname != b'account-check.test':
            label = 'wrong-host'
        self.server.events.append((path, label))
        send(b'HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nCache-Control: no-store\r\nConnection: close\r\nContent-Length: 2\r\n\r\nOK')


PROBE = """
(async () => {
  const match={urls:["http://account-check.test/*"]};
  const users = new Map(), pending = new Map();
  for (const [i,entry] of creds.entries()) {
    const {cookieStoreId} = await browser.contextualIdentities.create({
      name:'Lab '+i, color:'blue', icon:'circle'
    });
    users.set(cookieStoreId,entry);
  }
  browser.proxy.onRequest.addListener(d=>{
    const account=users.get(d.cookieStoreId);
    if (!account) return;
    const [username,password]=account;
    const p={host:type==='https'?'localhost':'127.0.0.1',port,type,connectionIsolationKey:d.cookieStoreId};
    if (type.startsWith('socks')) {
      p.proxyDNS=true;p.username=username;
      if (type==='socks') p.password=password;
    } else if (type==='https') {
      p.proxyAuthorizationHeader='Basic '+btoa(username+':'+password);
    } else pending.set(d.requestId,{username,password});
    return [p,null];
  },match);
  browser.webRequest.onAuthRequired.addListener(d=>{
    const creds=pending.get(d.requestId);
    if (!d.isProxy || d.challenger.host!=='127.0.0.1' || d.challenger.port!==port ||
        !creds || d.scheme.toLowerCase()!=='basic') return {cancel:true};
    pending.delete(d.requestId);
    return {authCredentials:creds};
  },match,["blocking"]);
  const ids=[...users.keys()];
  const open=(i,n)=>browser.tabs.create({cookieStoreId:ids[i],url:'http://account-check.test/'+i+'-'+n});
  await browser.tabs.create({url:browser.runtime.getURL("ready.html")});
  browser.runtime.onMessage.addListener(([n,indices])=>Promise.all(indices.map(i=>open(i,n))).then(()=>true));
})();
"""


def trial(binary, mode):
    with contextlib.ExitStack() as stack:
        root = Path(stack.enter_context(tempfile.TemporaryDirectory())).resolve()
        profile = root / 'profile'
        profile.mkdir()
        server = stack.enter_context(socketserver.ThreadingTCPServer(('127.0.0.1', 0), Endpoint))
        server.daemon_threads = True
        server.mode = mode
        if mode == 'https':
            key, cert = root/'key.pem', root/'cert.pem'
            def run(args):
                subprocess.run(args, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            run(['openssl','req','-new','-newkey','rsa:2048','-x509','-days','1','-nodes',
                 '-subj','/CN=Lab','-addext','subjectAltName=DNS:localhost,IP:127.0.0.1','-keyout',key,'-out',cert])
            run(['certutil','-N','--empty-password','-d','sql:'+str(profile)])
            run(['certutil','-A','-n','Lab','-t','P,,','-d','sql:'+str(profile),'-i',cert])
            tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
            tls.load_cert_chain(cert,key)
            server.socket = tls.wrap_socket(server.socket,server_side=True)
        pairs = [(secrets.token_hex(8),secrets.token_hex(12)) for _ in range(2)]
        server.logins = {(a.encode(),b.encode()):str(i) for i,(a,b) in enumerate(pairs)}
        server.tokens = {b'Basic '+base64.b64encode(b':'.join(k)):v for k,v in server.logins.items()}
        server.events = []
        server.paths = set()
        threading.Thread(target=server.serve_forever,daemon=True).start()
        stack.callback(server.shutdown)
        addon = root/'addon'
        addon.mkdir()
        (addon/'manifest.json').write_text(json.dumps(dict(manifest_version=2,name='Protocol probe',
            version='1',incognito='not_allowed',background={'scripts':['probe.js']},
            permissions=['tabs','cookies','proxy','webRequest','webRequestBlocking',
                         'contextualIdentities','http://account-check.test/*'])))
        (addon/'ready.html').write_text('<title>Ready</title>')
        (addon/'probe.js').write_text('const [creds,type,port]='+json.dumps([pairs,mode,server.server_address[1]])+';'+PROBE)
        (profile/'user.js').write_text('user_pref("network.http.speculative-parallel-limit",0);\n'
            'user_pref("network.dns.localDomains","account-check.test");\nuser_pref("network.proxy.type",0);')
        p = subprocess.Popen([binary,'--headless','--no-remote','--profile',str(profile),
                              '--remote-debugging-port','0','about:blank'],env={**os.environ,"MOZ_REMOTE_ALLOW_SYSTEM_ACCESS":"1"},stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
        def stop():
            try:
                p.wait(timeout=4)
            except subprocess.TimeoutExpired:
                p.kill()
                p.wait()
        stack.callback(stop)
        def until(predicate, seconds=15):
            end = time.monotonic()+seconds
            while time.monotonic()<end:
                result = predicate()
                if result:
                    return result
                time.sleep(.05)
            raise TimeoutError('Missing expected observation')
        portfile=profile/'WebDriverBiDiServer.json'
        until(portfile.exists)
        port=json.loads(portfile.read_text())['ws_port']
        ws=stack.enter_context(connect(f'ws://127.0.0.1:{port}/session',proxy=None,close_timeout=1))
        serial = 0
        def call(method, **params):
            nonlocal serial
            serial+=1
            ws.send(json.dumps(dict(id=serial,method=method,params=params)))
            while True:
                msg=json.loads(ws.recv(timeout=10))
                if msg.get('id')==serial:
                    if msg['type']!='success':
                        raise RuntimeError(method+' '+msg['error'])
                    return msg['result']
        version=call('session.new',capabilities={})['capabilities']['browserVersion']
        call('webExtension.install',extensionData={'type':'path','path':str(addon)})
        page=until(lambda:next((c['context'] for c in call('browsingContext.getTree')['contexts']
                                if c['url'].endswith('/ready.html')),None))
        for n,indices in enumerate([[0],[1],[0],[1],[0,1],[0,1],[0,1],[0,1]]):
            paths={f'{i}-{n}' for i in indices}
            server.paths.update(paths)
            result=call('script.evaluate',target={'context':page},awaitPromise=True,
                        expression='browser.runtime.sendMessage('+json.dumps([n,indices])+')')
            if result['type']!='success':
                raise RuntimeError('Probe not loaded')
            try:
                until(lambda:paths <= {path for path,v in server.events if v!='challenge'}, 5)
            except TimeoutError:
                break
        with contextlib.suppress(Exception):
            call('browser.close')
        counts=collections.Counter('correct' if name[0]==value else
            'challenge' if value=='challenge' else 'wrong' for name,value in server.events)
        print(version,mode,dict(counts),flush=True)
        return counts['correct']==12 and not counts['wrong']


if __name__=='__main__':
    outcomes=[trial(sys.argv[1],mode) for mode in sys.argv[2:] or ['http','socks','socks4','https']]
    sys.exit(0 if all(outcomes) else 1)
