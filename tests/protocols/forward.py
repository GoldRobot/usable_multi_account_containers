"""Loopback HTTP forwarding and TLS CONNECT through an HTTP or HTTPS proxy.

Requires Python 3.12, websockets 16, OpenSSL and NSS certutil. Run from repo root:
python tests/protocols/forward.py --firefox /path/to/firefox --protocol https
Use --auth --rotate --origin-401 to exercise two accounts and an origin challenge.
Use --failure untrusted (HTTPS only), --failure refused, or --failure password.
The default profile has a calibrated HTTP fallback C. Use --direct-default for direct.
No arbitrary destinations can be forwarded. The proxy maps two generated names
to separate, local synthetic origins. The client resolver answers the same names
at a third, monitored port. Never point this program at an existing profile.
"""
import argparse
import base64
import contextlib
import hashlib
import http.client
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import secrets
import select
import socket
import ssl
import subprocess
import sys
import threading
import time

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "browser"))
from firefox import session
from lab import IP, Lab, require, until
from product import calibrate
from scenarios import notice, tab_for


def certificate(root, host, trusted=True, other=None):
    """Issue a second leaf from the lab CA or a deliberately untrusted proxy leaf."""
    def run(*argv):
        subprocess.run(["openssl", *argv], cwd=root, check=True, stderr=subprocess.DEVNULL)
    name = "origin" if trusted else "untrusted"
    if trusted:
        (root / "origin.ext").write_text(f"subjectAltName=DNS:{host},DNS:{other}\nextendedKeyUsage=serverAuth\n")
        run("req", "-nodes", "-newkey", "rsa:2048", "-subj", "/CN=" + host,
            "-keyout", "origin.key", "-out", "origin.csr")
        run("x509", "-req", "-in", "origin.csr", "-days", "1", "-CA", "ca.crt",
            "-CAkey", "ca.key", "-CAcreateserial", "-out", "origin.crt", "-extfile", "origin.ext")
    else:
        run("req", "-x509", "-nodes", "-newkey", "rsa:2048", "-days", "1",
            "-subj", "/CN=localhost", "-addext", "subjectAltName=IP:" + IP,
            "-keyout", "untrusted.key", "-out", "untrusted.crt")
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    context.load_cert_chain(root / (name + ".crt"), root / (name + ".key"))
    return context


class Quiet(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass


class Origin(Quiet):
    def do_GET(self):
        srv = self.server
        srv.lab.record(srv.name, "received", proxyAuth="Proxy-Authorization" in self.headers,
                       originAuth="Authorization" in self.headers, hostOK=self.headers["Host"] in srv.owners,
                       expectedPath=self.path in ("/probe", "/challenge", "/changed"), challenge=self.path=="/challenge")
        barrier = getattr(srv.lab, "pair", None)
        if barrier and self.path == "/probe":
            try:
                barrier.wait(timeout=8)
            except threading.BrokenBarrierError:
                return self.send_error(504)
        if self.path == "/challenge":
            self.send_response(401)
            self.send_header("WWW-Authenticate", 'Basic realm="trial"')
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        page = b'<!doctype html><link rel="icon" href="data:,"><title>Forwarded</title>'
        self.send_response(200)
        self.send_header("Content-Length", str(len(page)))
        self.send_header("Content-Type", "text/html")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(page)


class Proxy(Quiet):
    def resolve(self, destination, origin):
        endpoint = self.server.lab.servers[origin]
        if destination not in endpoint.owners:
            self.send_error(403)
            return
        lab = self.server.lab
        expected = endpoint.owners[destination]
        value = self.headers.get("Proxy-Authorization")
        account = lab.auth.get(value, "unknown" if value else None)
        rejected = lab.require_auth and account != expected
        lab.record("proxy", "challenge" if rejected else "resolved", origin=origin, method=self.command,
                   owner=expected, account=account, proxyAuth=value is not None,
                   tls=isinstance(self.connection, ssl.SSLSocket))
        if rejected:
            self.send_response(407)
            self.send_header("Proxy-Authenticate", 'Basic realm="trial"')
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        return endpoint.server_port

    def do_GET(self):
        from urllib.parse import urlsplit
        dest = urlsplit(self.path)
        if dest.scheme != "http" or dest.path not in ("/probe", "/challenge", "/changed"):
            return self.send_error(403)
        port = self.resolve(dest.netloc, "plain")
        if not port:
            return
        # Forward to the fixed, loopback-only origin. Strip hop-by-hop fields.
        with contextlib.closing(http.client.HTTPConnection(IP, port, timeout=5)) as conn:
            conn.request("GET", dest.path, headers={k: v for k, v in self.headers.items()
                         if k.lower() not in ("proxy-authorization", "proxy-connection", "connection")})
            response = conn.getresponse()
            body = response.read()
            self.send_response(response.status)
            if response.status == 401:
                self.send_header("WWW-Authenticate", 'Basic realm="trial"')
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Content-Type", "text/html")
            self.end_headers()
            self.wfile.write(body)

    def do_CONNECT(self):
        port = self.resolve(self.path, "secure")
        if not port:
            return
        with socket.create_connection((IP, port), timeout=5) as upstream:
            self.send_response(200)
            self.end_headers()
            self.wfile.flush()
            # Copy the TLS stream only. The client validates the origin certificate.
            pair = [self.connection, upstream]
            while not self.server.lab.stopping.is_set():
                ready = [s for s in pair if isinstance(s, ssl.SSLSocket) and s.pending()]
                if not ready:
                    ready = select.select(pair, [], [], 5)[0]
                if not ready:
                    return
                for source in ready:
                    data = source.recv(65536)
                    if not data:
                        return
                    (upstream if source is self.connection else self.connection).sendall(data)


class LocalServer(ThreadingHTTPServer):
    def process_request_thread(self, request, client_address):
        self.lab.record(self.name, "accept")
        request.settimeout(8)
        if self.tls:
            try:
                request = self.tls.wrap_socket(request, server_side=True)
                self.lab.record(self.name, "tls", version=request.version())
            except OSError:
                self.lab.record(self.name, "tls-error")
                request.close()
                return
        super().process_request_thread(request, client_address)

    def handle_error(self, *_):
        self.lab.record(self.name, "handler-error")


class ForwardingLab(Lab):
    def start(self, tls, protocol, root):
        super().start(tls, protocol, root)
        for name, context, label in [("plain", None, "a"), ("secure", certificate(root, self.hosts["b"], other=self.hosts["hint"]), "b"),
                                     ("proxy", tls if protocol == "https" else None, "control")]:
            server = self.enter_context(LocalServer((IP, 0), Proxy if name == "proxy" else Origin))
            server.name, server.tls, server.lab = name, context, self
            server.authority = f"{self.hosts[label]}:{self.port('direct')}"
            second = "shared" if name == "plain" else "hint"
            server.owners = {server.authority: "A", f"{self.hosts[second]}:{self.port('direct')}": "B"}
            self.servers[name] = server
            threading.Thread(target=server.serve_forever, args=(.05,), daemon=True).start()
            self.callback(server.shutdown)

    def controls(self):
        super().controls()
        trust = ssl.create_default_context(cafile=str(self.root / "ca.crt"))
        for name in ("plain", "secure", "proxy"):
            server = self.servers[name]
            with contextlib.ExitStack() as stack:
                conn = stack.enter_context(socket.create_connection((IP, self.port(name)), timeout=5))
                if server.tls:
                    hostname = self.hosts["b"] if name == "secure" else IP
                    conn = stack.enter_context(trust.wrap_socket(conn, server_hostname=hostname))
                path = self.url("a", "probe") if name == "proxy" else "/probe"
                # An inert calibration marker proves the header detector.
                conn.sendall(f"GET {path} HTTP/1.0\r\nHost: {self.servers['secure' if name == 'secure' else 'plain'].authority}\r\nProxy-Authorization: {secrets.token_urlsafe()}\r\n\r\n".encode())
                reply = http.client.HTTPResponse(conn)
                reply.begin()
                require(reply.status == 200 and b"Forwarded" in reply.read(), "Forwarding control")
        for label in ("plain", "secure"):
            require(self.hits(endpoint=label, kind="received", proxyAuth=True), "Origin header control")
        require(self.hits(endpoint="proxy", kind="resolved", proxyAuth=True), "Proxy header control")


def exercise(b, lab, args):
    blank = calibrate(b, lab, args)
    b.install(args.addon)
    state = b.message(op="state")
    s = state["settings"]
    b.stores = {}
    lab.require_auth = args.auth
    owners = ["A","B"] if args.auth else ["A"]
    for c, owner in zip(s["containers"], owners):
        b.stores[owner] = c["id"]
        c["profileId"] = owner
        profile = dict(id=owner, name="Forward " + owner, host=IP, port=lab.port("proxy"),
                       type=args.protocol, proxyDNS=True, auth="none")
        if args.auth:
            user, password = lab.accounts[owner]
            if args.failure == "password":
                password = secrets.token_urlsafe()
            profile.update(auth="password", username=user, password=password)
        s["profiles"].append(profile)
        for k in (("a","b") if owner == "A" else ("shared","hint")):
            s["assignments"].append(dict(id=k, host=lab.hosts[k], mode="exact", target=c["id"], enabled=True))
    b.message(op="save", settings=s, revision=state["revision"])
    proxy = lab.servers["proxy"]
    if args.failure == "untrusted":
        proxy.tls = certificate(lab.root, IP, False)
    elif args.failure == "refused":
        proxy.shutdown()
        proxy.server_close()

    lab.record("runner", "measuring")
    start = len(lab.events)
    def destination(owner, secure, path="probe"):
        key = ("a", "b") if owner == "A" else ("shared", "hint")
        target = lab.url(key[int(secure)], path)
        return target.replace("http:", "https:") if secure else target

    if args.failure:
        b.go(blank, destination("A", args.secure_failure), "none")
        notice(b, lab)
    else:
        contexts = {}
        tab_ids = {}
        for secure in (False, True):
            for owner in owners:
                ctx = contexts.get(owner)
                if ctx is None:
                    ctx = blank if owner == "A" else b.new()
                url = destination(owner, secure)
                b.go(ctx, url, "none")
                tab_ids[owner], ctx = tab_for(b, url, owner)
                require(b.evaluate(ctx, "document.title") == "Forwarded", "Response missing")
                contexts[owner] = ctx
        if args.auth:
            lab.record("runner", "concurrent")
            lab.pair = threading.Barrier(2, action=lambda:lab.record("runner", "overlap"))
            actions = [[tab_ids[owner], destination(owner, False)] for owner in owners]
            b.evaluate(b.ui, f"Promise.all({json.dumps(actions)}.map(([id,url])=>browser.tabs.update(id,{{url}}))).then(()=>true)")
            for owner in owners:
                tab_for(b, destination(owner, False), owner)
            lab.pair = None
            require(lab.hits(kind="overlap"), "Concurrent requests did not overlap at the origin")
        if args.rotate:
            # Invalidate only A. Retain the old synthetic marker in memory
            # to distinguish accidental reuse from an anonymous challenge.
            lab.record("runner", "password-change")
            fresh = b.message(op="state")
            changed = fresh["settings"]
            profile = next(p for p in changed["profiles"] if p["id"] == "A")
            for key, account in list(lab.auth.items()):
                if account == "A":
                    lab.auth[key] = "stale"
            profile["password"] = secrets.token_urlsafe()
            payload = (profile["username"] + ":" + profile["password"]).encode()
            lab.auth["Basic " + base64.b64encode(payload).decode()] = "A"
            b.message(op="save", settings=changed, revision=fresh["revision"])
            for owner in owners:
                url = destination(owner, False, "changed")
                b.go(contexts[owner], url, "none")
                _, ctx = tab_for(b, url, owner)
                require(b.evaluate(ctx, "document.title") == "Forwarded", "Changed profile route failed")
        if args.origin_401:
            # A top-level BiDi navigation can wait for an origin authentication dialog.
            # Start from the document and observe the origin independently.
            challenge = json.dumps(destination("A", False, "challenge"))
            b.evaluate(contexts["A"], f"setTimeout(()=>location.assign({challenge}),0)")
            until(lambda: lab.hits(kind="received", challenge=True), "Origin 401")
    time.sleep(args.observe)  # Delayed fallback observation, never used for readiness.
    rows = lab.events[start:]
    require(not any(e["endpoint"] in ("C", "A", "B", "direct", "DNS") for e in rows),
            "Wrong route, direct socket or destination DoH")
    forwarded = [e for e in rows if e["kind"] == "resolved"]
    received = [e for e in rows if e["kind"] == "received"]
    if args.failure:
        require(not forwarded and not received, "Failure reached a destination")
        if args.failure == "untrusted":
            require(any(e["kind"] == "tls-error" for e in rows), "No observed TLS rejection")
        if args.failure == "password":
            count = sum(e["kind"] == "challenge" and e["account"] == "unknown" for e in rows)
            require(count == 1, "Invalid password was not tried exactly once")
        return
    attempts = [e for e in rows if e["kind"] in ("resolved", "challenge")]
    require(all(e["tls"] == (args.protocol == "https") for e in attempts), "Wrong proxy transport")
    require(all(e["account"] is None or e["account"] == e["owner"] for e in attempts), "Wrong account")
    require(all(e["proxyAuth"] == args.auth for e in forwarded), "Unexpected proxy authentication")
    methods = ["GET","CONNECT"] * len(owners) + (["GET","GET"] if args.auth else [])
    if args.rotate:
        methods.extend(["GET", "GET"])
    if args.origin_401:
        methods.append("GET")
    require(sorted(e["method"] for e in forwarded) == sorted(methods), "Unexpected proxy requests")
    require(len(received) == len(methods), "Missing or duplicate origin requests")
    require(all(e["expectedPath"] and e["hostOK"] and not e["proxyAuth"] and not e["originAuth"]
                for e in received), "Incorrect origin headers or URL")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--firefox", required=True, type=Path)
    parser.add_argument("--addon", type=Path, default=Path("dist/umac-0.1.0.xpi"))
    parser.add_argument("--protocol", choices=["http","https"], required=True)
    parser.add_argument("--failure", choices=["untrusted","refused","password"])
    parser.add_argument("--auth", action="store_true", help="Two accounts on a single endpoint and realm")
    parser.add_argument("--rotate", action="store_true", help="Change A’s password, retest both open tabs")
    parser.add_argument("--origin-401", action="store_true", help="Challenge from the origin after success")
    parser.add_argument("--secure-failure", action="store_true", help="Use HTTPS destination for failure")
    parser.add_argument("--direct-default", action="store_true")
    parser.add_argument("--no-speculation", action="store_true")
    parser.add_argument("--observe", type=float, default=3)
    parser.add_argument("--certutil", default="certutil")
    args = parser.parse_args()
    args.addon = args.addon.resolve()
    args.case, args.doh, args.headed, args.default_c = "forward", True, False, not args.direct_default
    if args.failure == "untrusted" and args.protocol != "https":
        parser.error("untrusted requires --protocol https")
    if args.failure and (args.rotate or args.origin_401):
        parser.error("Choose either a failure or a successful authentication sequence")
    if args.secure_failure and not args.failure:
        parser.error("--secure-failure requires --failure")
    if args.failure == "password" or args.rotate:
        args.auth = True
    require(args.observe > 0, "A positive observation window is required")
    with ForwardingLab() as lab:
        lab.record("runner", "start", protocol=args.protocol, failure=args.failure, observed=args.observe,
                   auth=args.auth, rotate=args.rotate, origin401=args.origin_401, secureFailure=args.secure_failure,
                   defaultC=args.default_c, zero=args.no_speculation, sha256=hashlib.sha256(args.addon.read_bytes()).hexdigest())
        try:
            with session(lab, args) as browser:
                exercise(browser, lab, args)
            lab.record("runner", "passed")
        finally:
            print(json.dumps(lab.events, indent=1))


if __name__ == "__main__":
    main()
