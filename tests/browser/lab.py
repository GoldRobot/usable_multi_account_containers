"""Loopback-only observers. No open proxy, non-lab host lookup or raw header logs."""
import base64
import contextlib
import http.client
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import secrets
import select
import socket
import ssl
import struct
import sys
import subprocess
import threading
import time
from urllib.parse import urlsplit, parse_qs

IP = "127.0.0.1"


def require(condition, label):
    if not condition:
        raise AssertionError(label)


def until(test, label, timeout=15):
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        value = test()
        if value:
            return value
        time.sleep(0.05)
    raise AssertionError("Timeout waiting for " + label)


def dns_answer(data, lab):
    """Reply only to single, uncompressed test questions. Unknown names get NXDOMAIN."""
    if len(data) < 17 or data[4:6] != b"\0\1":
        raise ValueError()
    pos = 12
    parts = []
    while data[pos]:
        length = data[pos]
        if length > 63:
            raise ValueError()
        pos += 1
        parts.append(data[pos:pos + length].decode("ascii"))
        pos += length
    pos += 1
    kind, family = struct.unpack(">HH", data[pos:pos + 4])
    host = ".".join(parts).lower()
    ok = host in lab.hosts.values()
    if ok:
        lab.record("DNS", "lookup", host=host, rr=kind)
    body = b""
    if ok and (kind, family) == (1, 1):
        body = b"\xc0\x0c" + struct.pack(">HHIH", 1, 1, 0, 4) + socket.inet_aton(IP)
    hdr = struct.pack(">HHHHH", 0x8180 if ok else 0x8183, 1, int(bool(body)), 0, 0)
    return data[:2] + hdr + data[12:pos + 4] + body


def tls_context(root, extra_hosts):
    """Generate an ephemeral server certificate for loopback fixtures."""
    def openssl(*argv):
        subprocess.run(["openssl", *argv], cwd=root, check=True, stderr=subprocess.DEVNULL)
    openssl("req", "-x509", "-nodes", "-newkey", "rsa:2048", "-days", "1",
            "-subj", "/CN=Temporary lab root", "-addext", "basicConstraints=critical,CA:TRUE",
            "-keyout", "ca.key", "-out", "ca.crt")
    openssl("req", "-nodes", "-newkey", "rsa:2048", "-subj", "/CN=localhost",
            "-keyout", "peer.key", "-out", "peer.csr")
    names = "".join(",DNS:" + host for host in extra_hosts)
    (root / "ext").write_text("subjectAltName=DNS:localhost,IP:127.0.0.1" + names +
                              "\nextendedKeyUsage=serverAuth\n")
    openssl("x509", "-req", "-in", "peer.csr", "-days", "1", "-CA", "ca.crt",
            "-CAkey", "ca.key", "-CAcreateserial", "-out", "peer.crt", "-extfile", "ext")
    crt, key = str(root / "peer.crt"), str(root / "peer.key")
    ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    ctx.load_cert_chain(crt, key)
    return ctx


def make_tls(root, profile, certutil, extra_hosts=()):
    """One disposable NSS database. Nothing is trusted by the machine or other profiles."""
    ctx = tls_context(root, extra_hosts)
    db = "sql:" + str(profile)
    subprocess.run([certutil, "-N", "--empty-password", "-d", db], check=True)
    subprocess.run([certutil, "-A", "-d", db, "-n", "lab", "-t", "C,,", "-i", str(root / "ca.crt")],
                   check=True)
    return ctx


class Lab(contextlib.ExitStack):
    def __init__(self):
        super().__init__()
        self.started = time.monotonic()
        self.id = secrets.token_hex(5)
        self.hosts = {k: f"{k}-{self.id}.test" for k in
                      ("control", "a", "b", "shared", "hint", "stall", "other", "offline")}
        self.lock = threading.Lock()
        self.events = []
        self.servers = {}
        self.stopping = threading.Event()
        self.active = set()
        self.rendezvous = {}
        self.accounts = {name: (secrets.token_urlsafe(), secrets.token_urlsafe()) for name in "AB"}
        self.auth = {"Basic " + base64.b64encode(":".join(pair).encode()).decode(): name
                     for name, pair in self.accounts.items()}
        self.allow_connect = False
        self.require_auth = False
        self.challenge_c = False
        self.timeout_b = False
        self.drop_paths = set()
        self.drop_once = set()
        self.socks_tls = None

    def start(self, tls=None, protocol="http", root=None):
        self.protocol = protocol
        self.root = root
        self.connections = {k: [] for k in ("A", "B")}
        for name in ("control", "direct", "A", "B", "C", "DNS"):
            if name == "DNS" and not tls:
                continue
            self.start_one(name, tls if name == "DNS" or (self.protocol == "https" and name in "AB") else None)
        if self.allow_connect:
            self.start_one("origin", tls)
        self.callback(self.stopping.set)

    def stop_proxy(self, name):
        self.servers[name].shutdown()
        self.servers[name].server_close()
        for conn in self.connections[name]:
            with contextlib.suppress(OSError):
                conn.shutdown(socket.SHUT_RDWR)
                conn.close()

    def port(self, name):
        return self.servers[name].server_port

    def url(self, label, path, via="direct"):
        return f"http://{self.hosts[label]}:{self.port(via)}/{path}"

    def record(self, endpoint, kind, **kw):
        with self.lock:
            self.events.append(dict(t=round(time.monotonic() - self.started, 4),
                                    endpoint=endpoint, kind=kind, **kw))

    def hits(self, **kw):
        with self.lock:
            return [e for e in self.events if all(e.get(k) == v for k, v in kw.items())]

    def start_one(self, name, tls):
        lab = self

        class Handler(BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def handle(self):
                self.socks_account = None
                if name in "AB" and lab.protocol.startswith("socks"):
                    from socks import receive
                    ok, self.socks_account = receive(self.rfile, self.wfile.write, lab, name)
                    if not ok:
                        return
                    if lab.socks_tls:
                        # Terminate HTTPS locally after SOCKS negotiation.
                        self.finish()
                        self.request = lab.socks_tls.wrap_socket(self.request, server_side=True)
                        self.setup()
                super().handle()

            def log_message(self, *args):
                pass

            def reply(self, body, mime="text/html", status=200, headers=()):
                if isinstance(body, str):
                    body = body.encode()
                self.send_response(status)
                self.send_header("Content-Type", mime)
                self.send_header("Content-Length", str(len(body)))
                self.send_header("Cache-Control", "no-store")
                for key, value in headers:
                    self.send_header(key, value)
                self.end_headers()
                self.wfile.write(body)

            def do_CONNECT(self):
                target = self.path if self.path.split(":")[0] in lab.hosts.values() else "other"
                proxy = self.headers.get("Proxy-Authorization")
                account = lab.auth.get(proxy, "wrong" if proxy else None)
                lab.record(name, "connect", host=target, account=account)
                # Relay only generated authorities, never dial a client-supplied address.
                allowed = {f"{lab.hosts[k]}:{lab.port('direct')}" for k in ("a", "b")}
                if not lab.allow_connect or name != "A" or target not in allowed:
                    return self.reply("", status=403)
                self.close_connection = True
                if lab.require_auth and account not in ("A", "B"):
                    return self.reply("", status=407, headers=[
                        ("Connection", "close"), ("Proxy-Authenticate", 'Basic realm="trial"')])
                with socket.create_connection((IP, lab.port("origin")), timeout=5) as origin:
                    self.send_response(200)
                    self.end_headers()
                    peers = {self.connection: origin, origin: self.connection}
                    while not lab.stopping.is_set():
                        ready = select.select(list(peers), [], [], .1)[0]
                        if isinstance(self.connection, ssl.SSLSocket) and self.connection.pending():
                            ready = [self.connection]
                        for peer in ready:
                            data = peer.recv(16384)
                            if not data:
                                return
                            peers[peer].sendall(data)

            def do_POST(self):
                if name == "DNS":
                    length = int(self.headers.get("Content-Length", 0))
                    if not (0 < length < 65536):
                        return self.reply("", status=400)
                    return self.doh(self.rfile.read(length))
                self.close_connection = True
                self.do_GET()

            def doh(self, data):
                try:
                    self.reply(dns_answer(data, lab), "application/dns-message")
                except (ValueError, IndexError, struct.error):
                    self.reply("", status=400)

            def do_GET(self):
                u = urlsplit(self.path)
                if name == "DNS":
                    value = parse_qs(u.query).get("dns", [""])[0]
                    return self.doh(base64.urlsafe_b64decode(value + "==="))
                host = u.hostname or self.headers.get("Host", "").split(":")[0]
                if host not in lab.hosts.values():
                    return self.reply("", status=404)
                path = u.path.removeprefix("/")
                proxy = self.headers.get("Proxy-Authorization")
                account = self.socks_account or lab.auth.get(proxy, "wrong" if proxy else None)
                cookie = self.headers.get("Cookie", "")
                known = next((v for v in ("A", "B") if cookie == f"lab={v}"), None)
                lab.record(name, "request", host=host, path=path, method=self.command,
                           account=account, cookie=known, originAuth="Authorization" in self.headers)
                if name == "A" and (path in lab.drop_paths or
                                    (path in lab.drop_once and len(lab.hits(endpoint=name, path=path)) == 1)):
                    # Drop just this page before headers. Other paths on A keep working.
                    self.close_connection = True
                    return
                if name == "B" and lab.timeout_b:
                    self.hold("timeout")
                    return
                if ((name in "AB" and lab.require_auth) or (name == "C" and lab.challenge_c)) and account not in ("A", "B"):
                    return self.reply("", status=407, headers=[
                        ("Proxy-Authenticate", 'Basic realm="trial"')])
                pair = path.rsplit("-", 1)[0]
                if pair in lab.rendezvous:
                    # No response until both authenticated requests have arrived.
                    lab.record(name, "paired-open", account=account)
                    if lab.rendezvous[pair].wait(timeout=12) == 0:
                        lab.record(name, "concurrent-pair")
                if path == "challenge":
                    return self.reply("", status=401, headers=[
                        ("WWW-Authenticate", 'Basic realm="trial"')])
                if path == "stall" and len(lab.hits(path="stall")) == 1:
                    return self.hold("stall")
                if path == "redirect":
                    return self.reply("", status=302, headers=[("Location", lab.url("b", "land"))])
                if path == "worker.js":
                    # Intercept a synthetic POST only. Page GETs pass through.
                    return self.reply("""self.addEventListener('fetch', e=>{
                        if(e.request.method==='POST') e.respondWith(new Response('ok'));
                    });""", "text/javascript")
                if path.startswith("release-"):
                    return self.reply("", status=302, headers=[("Location", lab.url("other", path[8:]))])
                if path.startswith("attachment-"):
                    return self.reply("downloaded via " + name, "application/octet-stream", headers=[
                        ("Content-Disposition", f'attachment; filename="{path}.bin"')])
                if path.startswith("pixel-"):
                    return self.reply('<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>',
                                      "image/svg+xml")
                body = f'<!doctype html><link rel="icon" href="data:,"><title>{name}</title>'
                headers = []
                if path.startswith("seed-"):
                    tag = path[-1]
                    headers.append(("Set-Cookie", f"lab={tag}; Path=/; SameSite=Lax"))
                    body += f'<img src="{lab.url("shared", "pixel-" + str(tag))}">'
                if path == "preconnect":
                    hint = lab.url("hint", "pixel-hint")
                    body += f'<link rel="preconnect" href="{hint}">'
                links = [("a", "a"), ("b", "b"), ("inherit", "shared"), ("stall", "stall")]
                for key, dest in links if path == "home" else []:
                    target = lab.url(dest, "stall" if key == "stall" else "land")
                    body += f'<a id="{key}" href="{target}">{key}</a> &nbsp;'
                self.reply(body, headers=headers)

            def hold(self, stage):
                with lab.lock:
                    lab.active.add(stage)
                lab.record(name, "open", stage=stage)
                try:
                    while not lab.stopping.is_set():
                        if select.select([self.connection], [], [], 0.05)[0]:
                            if not self.connection.recv(1):
                                break
                finally:
                    with lab.lock:
                        lab.active.discard(stage)
                    lab.record(name, "closed", stage=stage)
                    self.close_connection = True

        class Server(ThreadingHTTPServer):
            def get_request(self):
                sock, addr = super().get_request()
                lab.record(name, "accept")
                if tls:
                    sock = tls.wrap_socket(sock, server_side=True, do_handshake_on_connect=False)
                if name in lab.connections:
                    lab.connections[name].append(sock)
                return sock, addr

            def handle_error(self, *args):
                # Suppress expected resets on cancelled stalls. No raw wire dumps.
                lab.record(name, "disconnect", reason=getattr(sys.exception(), "reason", None))

        server = self.enter_context(Server((IP, 0), Handler))
        self.servers[name] = server
        threading.Thread(target=server.serve_forever, args=(0.05,), daemon=True).start()
        self.callback(server.shutdown)

    def controls(self):
        for name in ("direct", "control", "A", "B", "C"):
            if name in "AB" and self.protocol.startswith("socks"):
                from socks import calibrate
                calibrate(IP, self.port(name), self)
                require(self.hits(endpoint=name, kind="handshake"), "SOCKS detector " + name)
                continue
            if name in "AB" and self.protocol == "https":
                context = ssl.create_default_context(cafile=str(self.root / "ca.crt"))
                conn = http.client.HTTPSConnection(IP, self.port(name), timeout=5, context=context)
            else:
                conn = http.client.HTTPConnection(IP, self.port(name), timeout=5)
            with contextlib.closing(conn) as c:
                c.request("GET", self.url("control", "calibrate"))
                response = c.getresponse()
                response.read()
                require(response.status == 200 and self.hits(endpoint=name, kind="accept")
                        and self.hits(endpoint=name, path="calibrate"), "positive control " + name)
        if self.allow_connect:
            context = ssl.create_default_context(cafile=str(self.root / "ca.crt"))
            conn = http.client.HTTPSConnection(IP, self.port("origin"), timeout=5, context=context)
            with contextlib.closing(conn):
                conn.request("GET", "/calibrate", headers={"Host": self.hosts["control"]})
                require(conn.getresponse().status == 200 and self.hits(endpoint="origin", path="calibrate"),
                        "TLS origin control")
        self.record("runner", "calibrated")
