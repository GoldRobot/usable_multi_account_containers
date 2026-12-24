"""One disposable, local Firefox connected to the observers over WebDriver BiDi."""
import contextlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time
import uuid
import zipfile

from websockets.sync.client import connect

from lab import IP, make_tls, require, until


class DriverError(RuntimeError):
    pass


class Browser:
    def __init__(self, client, lab, addon_uuid):
        self.socket = client
        self.lab = lab
        self.number = 0
        self.extension = "moz-extension://" + addon_uuid + "/"

    def call(self, method, **params):
        self.number += 1
        self.socket.send(json.dumps(dict(id=self.number, method=method, params=params)))
        while True:
            response = json.loads(self.socket.recv(timeout=20))
            if response.get("id") != self.number:
                continue
            if response["type"] == "error":
                detail = ""
                if method == "browsingContext.navigate" and response["error"] == "invalid argument":
                    detail = ": " + response.get("message", "")[:240]
                raise DriverError(method + " " + response["error"] + detail)
            return response["result"]

    def tabs(self):
        return self.call("browsingContext.getTree", maxDepth=0)["contexts"]

    def initial_context(self):
        tabs = self.tabs()
        return tabs[0].get("context") if tabs else None

    def new(self):
        return self.call("browsingContext.create", type="tab")["context"]

    def go(self, ctx, url, wait="complete"):
        try:
            return self.call("browsingContext.navigate", context=ctx, url=url, wait=wait)
        except DriverError:
            if wait != "none":
                raise
            # Firefox can report NS_BINDING_ABORTED while replacing a tab.
            # Every initiated navigation still requires independent positive evidence.
            self.lab.record("runner", "navigate-interrupted")

    def evaluate(self, context, expr):
        result = self.call("script.evaluate", target={"context": context}, awaitPromise=True,
                           expression=f"(async()=>JSON.stringify(await ({expr})))()")
        if result["type"] != "success":
            raise DriverError("script.evaluate failed in " +
                              ("extension" if context == getattr(self, "ui", None) else "tab"))
        encoded = result["result"].get("value")
        return json.loads(encoded) if encoded else None

    def message(self, **payload):
        result = self.evaluate(self.ui, f"browser.runtime.sendMessage({json.dumps(payload)})")
        if not result or "error" in result:
            raise DriverError("Extension rejected " + payload["op"])
        return result

    def install(self, addon):
        data = {"type": "path", "path": str(addon)}
        self.call("webExtension.install", extensionData=data)
        self.ui = self.new()
        self.go(self.ui, self.extension + "ui/options.html")
        require(self.evaluate(self.ui, "typeof browser.runtime.sendMessage") == "function",
                "Settings realm unavailable")
        self.lab.record("runner", "installed")


def manifest_for(addon):
    if addon.is_dir():
        return json.loads((addon / "manifest.json").read_text(encoding="utf-8"))
    with zipfile.ZipFile(addon) as bundle:
        return json.loads(bundle.read("manifest.json"))


@contextlib.contextmanager
def disposable_directory():
    """Firefox subprocesses can hold cache files briefly after shutdown on Windows."""
    directory = tempfile.TemporaryDirectory()
    try:
        yield Path(directory.name).resolve()
    finally:
        deadline = time.monotonic() + 10
        while True:
            try:
                directory.cleanup()
                break
            except OSError as error:
                if getattr(error, "winerror", None) not in (5, 32, 145) or time.monotonic() >= deadline:
                    raise
                time.sleep(0.2)


@contextlib.contextmanager
def session(lab, args):
    with contextlib.ExitStack() as stack:
        root = stack.enter_context(disposable_directory())
        profile = root / "profile"
        profile.mkdir()
        lab.allow_connect = args.case in ("connect", "connect-accounts")
        need_tls = args.doh or args.protocol == "https" or lab.allow_connect
        tls = make_tls(root, profile, args.certutil, lab.hosts.values()) if need_tls else None
        lab.start(tls, args.protocol, root)
        lab.controls()
        addon_uuid = str(uuid.uuid4())
        prefs = {
            "network.proxy.type": 0,
            "network.captive-portal-service.enabled": False,
            "network.connectivity-service.enabled": False,
            "browser.shell.checkDefaultBrowser": False,
            "browser.startup.homepage_override.mstone": "ignore",
            "browser.startup.page": 0,
            "datareporting.policy.dataSubmissionEnabled": False,
        }
        if args.case not in ("control", "hint-control"):
            manifest = manifest_for(args.addon)
            ident = manifest["browser_specific_settings"]["gecko"]["id"]
            prefs["extensions.webextensions.uuids"] = json.dumps({ident: addon_uuid})
            lab.record("runner", "manifest", version=manifest["version"])
        if args.doh:
            prefs.update({
                "network.trr.mode": 3,
                "network.trr.uri": f"https://localhost:{lab.port('DNS')}/dns-query",
                "network.trr.bootstrapAddress": IP,
                "network.trr.allow-rfc1918": True,
                "network.trr.confirmationNS": "skip",
            })
        else:
            prefs["network.dns.localDomains"] = ",".join(lab.hosts.values())
        if args.no_speculation:
            prefs["network.http.speculative-parallel-limit"] = 0
        if args.default_c:
            prefs.update({"network.proxy.type": 1, "network.proxy.http": IP,
                          "network.proxy.http_port": lab.port("C"),
                          "network.proxy.no_proxies_on": "localhost,127.0.0.1," + lab.hosts["control"]})
        (profile / "user.js").write_text("".join(
            f"user_pref({json.dumps(k)}, {json.dumps(v)});\n" for k, v in prefs.items()
        ), encoding="utf-8")
        with browser_process(args.firefox, profile, addon_uuid, lab=lab, headed=args.headed) as driver:
            yield driver


@contextlib.contextmanager
def browser_process(firefox, profile, addon_uuid, *, lab=None, headed=False, restart=False):
    """Retry only a Windows launch with no BiDi context, before any test operations."""
    launches = 5 if os.name == "nt" and not restart else 1
    for attempt in range(1, launches + 1):
        with contextlib.ExitStack() as stack:
            port_file = profile / "WebDriverBiDiServer.json"
            port_file.unlink(missing_ok=True)
            command = [str(firefox), "--no-remote", "--profile", str(profile),
                       "--remote-debugging-port", "0"]
            if not headed:
                command.append("--headless")
            proc = subprocess.Popen(command + ["about:blank"],
                                    env={**os.environ, "MOZ_REMOTE_ALLOW_SYSTEM_ACCESS":"1"},
                                    stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

            def stop():
                if proc.poll() is None:
                    proc.terminate()
                    try:
                        proc.wait(5)
                    except subprocess.TimeoutExpired:
                        proc.kill()
                        proc.wait()

            def debug_port():
                require(proc.poll() is None, "Firefox startup failed")
                try:
                    return json.loads(port_file.read_bytes())["ws_port"]
                except (FileNotFoundError, json.JSONDecodeError):
                    return None

            stack.callback(stop)
            port = until(debug_port, "WebDriver BiDi server", 35)
            # On Windows the remote port can appear before browser startup completes.
            if os.name == "nt":
                time.sleep(2)
            client = stack.enter_context(connect(f"ws://{IP}:{port}/session", proxy=None,
                                                 open_timeout=10, close_timeout=2))
            driver = Browser(client, lab, addon_uuid)
            caps = driver.call("session.new", capabilities={})["capabilities"]
            if lab:
                lab.record("runner", "firefox", version=caps["browserVersion"], os=caps["platformName"])
            if restart and os.name == "nt":
                # BiDi can connect before the first Windows tab has an ID.
                # Keep the original process, session and profile for every restart check.
                until(driver.initial_context, "initial WebDriver context after restart", 15)
            elif not driver.initial_context():
                require(attempt < launches, "Firefox returned no initial WebDriver context ID")
                print(f"Windows launch {attempt} returned no context ID. Restarting before tests.",
                      file=sys.stderr)
                with contextlib.suppress(Exception):
                    driver.call("browser.close")
                    proc.wait(timeout=15)
                continue
            # From here all failures propagate, including signed restart checks.
            yield driver
            driver.call("browser.close")
            require(proc.wait(timeout=30) == 0, "Test Firefox did not exit cleanly")
            return
