"""One disposable, local Firefox connected to the observers over WebDriver BiDi."""
import contextlib
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile
import time
import uuid
import zipfile

from websockets.sync.client import connect

from diagnostics import Trace, startup_report, startup_window
from lab import IP, make_tls, require, until


class DriverError(RuntimeError):
    def __init__(self, message, *, error=None, code=None):
        super().__init__(message)
        self.error = error
        self.code = code


class Browser:
    def __init__(self, client, lab, addon_uuid, trace=None):
        self.socket = client
        self.lab = lab
        self.trace = trace or Trace(lab)
        self.sources = {}
        self.number = 0
        self.extension = "moz-extension://" + addon_uuid + "/"

    def call(self, method, *, deadline=None, **params):
        if deadline is not None and time.monotonic() >= deadline:
            raise TimeoutError("Firefox observation deadline")
        self.trace.command = method
        self.number += 1
        self.socket.send(json.dumps(dict(id=self.number, method=method, params=params)))
        while True:
            timeout = 20 if deadline is None else deadline - time.monotonic()
            if timeout <= 0:
                raise TimeoutError("Firefox observation deadline")
            response = json.loads(self.socket.recv(timeout=timeout))
            if response.get("id") != self.number:
                continue
            if response["type"] == "error":
                error = response["error"]
                code = None
                if method == "browsingContext.navigate" and error == "unknown error":
                    # Preserve the Firefox result code without printing URLs or arguments.
                    match = re.search(r"(?:^|[\s\[(])(NS_[A-Z0-9_]+)\b", response.get("message", ""))
                    if match:
                        code = match.group(1)
                raise DriverError(method + " " + error + (" " + code if code else ""),
                                  error=error, code=code)
            return response["result"]

    def tabs(self):
        return self.call("browsingContext.getTree", maxDepth=0)["contexts"]

    def initial_context(self):
        tabs = self.tabs()
        return tabs[0].get("context") if tabs else None

    def new(self):
        return self.call("browsingContext.create", type="tab")["context"]

    def new_source(self):
        """Observe the newly created foreground blank without forcing focus."""
        self.trace.phase = "source readiness"
        ctx = self.new()

        def ready():
            return self.evaluate(ctx, """location.href==='about:blank' &&
                document.readyState==='complete' && !document.hidden && !window.opener""") and self.evaluate(
                self.ui, """browser.tabs.query({currentWindow:true,active:true}).then(([t]) =>
                    t?.url==='about:blank' && t.status==='complete' &&
                    t.cookieStoreId==='firefox-default' && t.openerTabId==null && t.id)""")
        self.sources[ctx] = until(ready, "active default blank source", timeout=9)
        self.trace.mark("source ready", self.sources[ctx])
        self.trace.phase = "navigation"
        return ctx

    def go(self, ctx, url, wait="complete"):
        source = self.sources.pop(ctx, None)
        if wait == "none":
            self.trace.phase = "navigation"
            self.trace.mark("navigate")
        try:
            return self.call("browsingContext.navigate", context=ctx, url=url, wait=wait)
        except DriverError as exc:
            if wait != "none" or exc.error != "unknown error":
                raise
            code = exc.code
            if code is None:
                with contextlib.suppress(DriverError):
                    code = self.trace.replacement_abort(source, url)
                self.trace.command = "browsingContext.navigate"
                if code:
                    self.trace.mark("Firefox confirmed replacement", source)
            if code not in ("NS_ERROR_ABORT", "NS_BINDING_ABORTED"):
                raise
            # Firefox canceled the original channel. The trial must still
            # independently verify the replacement or the intended block.
            self.trace.mark("interrupted", code)
            self.lab.record("runner", "navigate-interrupted", code=code)

    def evaluate(self, context, expr, *, deadline=None):
        result = self.call("script.evaluate", deadline=deadline, target={"context": context}, awaitPromise=True,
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


def initial_tab_ready(driver, report, *, windows, restart):
    """Only a confirmed missing first ID can make a fresh start retryable."""
    def sample():
        tabs = driver.tabs()
        require(isinstance(tabs, list), "Invalid initial WebDriver tree")
        ctx = None
        state = "empty"
        if tabs:
            require(isinstance(tabs[0], dict) and "context" in tabs[0],
                    "Malformed first WebDriver context")
            ctx = tabs[0]["context"]
            require(ctx is None or (isinstance(ctx, str) and ctx.strip()),
                    "Invalid initial WebDriver context ID")
            state = "null" if ctx is None else "id"
        report.setdefault("first", state)
        report["last"] = state
        report["samples"] += 1
        return ctx

    report["stage"] = "tree"
    ctx = sample()
    if windows and ctx is None:
        # A short confirmation catches a transient miss. A restart must
        # keep its original session for the entire existing wait.
        deadline = time.monotonic() + (15 if restart else 0.5)
        while ctx is None and time.monotonic() < deadline:
            time.sleep(0.05)
            ctx = sample()
    if ctx is None:
        # Freeze the decision before inspecting chrome. A window is never
        # evidence that the original content document is usable.
        report["stage"] = "observer"
        report["window"] = startup_window(driver)
        report["stage"] = "tree"
        return False

    # Read the original document without navigating or creating a substitute.
    # A restart may restore a page from the previous session.
    report["stage"] = "document"
    expression = "document.readyState === 'complete' && document.documentElement !== null"
    if not restart:
        expression += " && location.href === 'about:blank'"

    def readable():
        result = driver.evaluate(ctx, expression)
        require(isinstance(result, bool), "Invalid initial document response")
        return result

    until(readable, "readable initial Firefox document", timeout=15)
    require(driver.initial_context() == ctx, "Initial Firefox tab changed during startup")
    return True


def windows_startup_pause():
    """The BiDi port can appear before Firefox attaches the first remote tab."""
    time.sleep(2)


@contextlib.contextmanager
def browser_process(firefox, profile, addon_uuid, *, lab=None, headed=False, restart=False):
    """Retry only a Windows launch with no BiDi context, before any test operations."""
    windows = os.name == "nt"
    launches = 5 if windows and not restart else 1
    for attempt in range(1, launches + 1):
        with contextlib.ExitStack() as stack, Trace(lab, attempt, restart) as trace:
            port_file = profile / "WebDriverBiDiServer.json"
            command = [str(firefox), "--no-remote", "--profile", str(profile),
                       "--remote-debugging-port", "0"]
            if not headed:
                command.append("--headless")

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

            with startup_report(attempt, restart) as report:
                port_file.unlink(missing_ok=True)
                env = {**os.environ, "MOZ_REMOTE_ALLOW_SYSTEM_ACCESS": "1"}
                with contextlib.ExitStack() as streams:
                    stdout = stderr = subprocess.DEVNULL
                    if windows:
                        # NUL correlated with sandboxed child launch failures on Windows.
                        # Close our handles after spawn and remove the files after Firefox exits.
                        output = stack.enter_context(disposable_directory())
                        stdout = streams.enter_context((output / "stdout").open("xb"))
                        stderr = streams.enter_context((output / "stderr").open("xb"))
                        env.pop("MOZ_LOG", None)
                        env.pop("MOZ_LOG_FILE", None)
                    proc = subprocess.Popen(command + ["about:blank"], env=env, stdout=stdout, stderr=stderr)
                    stack.callback(stop)
                    report["stage"] = "port"
                port = until(debug_port, "WebDriver BiDi server", 35)
                if windows:
                    windows_startup_pause()
                report["stage"] = "connect"
                client = stack.enter_context(connect(f"ws://{IP}:{port}/session", proxy=None,
                                                     open_timeout=10, close_timeout=2))
                driver = Browser(client, lab, addon_uuid, trace)
                report["stage"] = "session"
                caps = driver.call("session.new", capabilities={})["capabilities"]
                if lab:
                    lab.record("runner", "firefox", version=caps["browserVersion"], os=caps["platformName"])
                if not initial_tab_ready(driver, report, windows=windows, restart=restart):
                    if attempt == launches:
                        if launches > 1:
                            report["result"] = "exhausted"
                        raise AssertionError("Firefox returned no initial WebDriver context ID")
                    report["stage"] = "close"
                    driver.call("browser.close")
                    require(proc.wait(timeout=15) == 0, "Failed Firefox launch did not exit cleanly")
                    report["result"] = "relaunch"
                    continue
                report["stage"] = "ready"
                report["result"] = "ready" if attempt == 1 else "recovered"
            # From here all failures propagate, including signed restart checks.
            trace.phase = "setup"
            trace.mark("initial context")
            yield driver
            trace.phase = "shutdown"
            driver.call("browser.close")
            require(proc.wait(timeout=30) == 0, "Test Firefox did not exit cleanly")
            return
