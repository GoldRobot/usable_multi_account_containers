"""Operations performed only in a clean browser and only against generated test names."""
import json
import secrets
import time
import threading
import uuid

from firefox import DriverError
from lab import IP, require, until

CASES = ("control", "hint-control", "connect", "connect-accounts", "unknown", "settings", "navigate", "inherit", "redirect", "preconnect",
         "stop-b", "timeout-b", "missing", "accounts", "native", "denied", "invalid",
         "stall-once", "stall-assign", "stall-deny", "cookies")


def trial_id():
    return str(uuid.uuid4())


def settings_ui(browser, lab, source):
    def ui(expression):
        return browser.evaluate(browser.ui, expression)

    def form(page, selector, name, fields, trigger=None):
        ui(f'location.hash={json.dumps(page)}')
        if trigger:
            until(lambda: ui(f'!!document.querySelector({json.dumps(trigger)})'), trigger)
            ui(f'document.querySelector({json.dumps(trigger)}).click()')
        until(lambda: ui(f'!!document.querySelector("#{name}")'), name)
        before = ui("document.body.dataset.revision")
        ui(f"""(() => {{
            const f=document.getElementById({json.dumps(name)});
            for (const [k,v] of Object.entries({json.dumps(fields)})) {{
                const node=f.elements.namedItem(k);
                if (typeof v==='boolean') node.checked=v;
                else node.value=v;
                node.dispatchEvent(new Event('input', {{bubbles:true}}));
                node.dispatchEvent(new Event('change', {{bubbles:true}}));
            }}
            f.requestSubmit();
        }})()""")
        if selector:
            until(lambda: ui(selector), "tester result")
        else:
            until(lambda: ui("document.body.dataset.revision") != before, name + " saved")

    user, password = lab.accounts["A"]
    form("profiles", None, "profile-editor", dict(name="Test A", host=IP, port=lab.port("A"),
         type="http", auth="password", username=user, password=password), "#new-profile")
    profile = browser.message(op="state")["settings"]["profiles"][0]
    form("containers", None, "container-editor", dict(profileId=profile["id"], limit=True),
         f'[data-container="{source["id"]}"] [data-edit]')
    form("rules", None, "rule-editor", dict(host=lab.hosts["offline"],
         target=source["id"], enabled=True), "#new-rule")
    saved, = browser.message(op="state")["settings"]["assignments"]
    require(saved["mode"] == "domain", "New assignment did not include subdomains")
    ui("""[...document.querySelectorAll('button[aria-pressed]')]
          .find(b=>b.textContent.startsWith('Inheritance')).click()""")
    ui("document.querySelector('#new-rule').click()")
    mode = "document.querySelector('#rule-editor select[name=mode]').value"
    require(ui(mode) == "domain", "New inheritance rule should include subdomains")
    form("rules", None, "rule-editor", dict(mode="exact", host=lab.hosts["shared"]))
    ui("""[...document.querySelectorAll('tbody button')].find(b=>b.textContent==='Edit').click()""")
    require(ui(mode) == "exact", "Manual or saved match mode was lost")
    ui("document.querySelector('#editor').close()")
    form("tester", "!!document.querySelector('#results .route')", "tester",
         dict(url=lab.url("offline", "test")))
    result = ui("document.querySelector('#results').textContent")
    require("Test A" in result and source["name"] in result, "Wrong tester decision")
    backup = browser.message(op="export")["backup"]
    require(all(v not in result + json.dumps(backup) for v in [user, password]), "Secret exposed")
    require(backup["profiles"][0]["auth"] == "password", "Auth requirement lost")
    browser.message(op="preview", backup=backup)
    lab.record("runner", "settings-ui")


def configure(browser, lab, args):
    state = browser.message(op="state")
    s = state["settings"]
    a, b = [c for c in s["containers"] if not c.get("missing")][:2]
    browser.stores = {"A": a["id"], "B": b["id"]}
    if args.case == "settings":
        return settings_ui(browser, lab, a)
    lab.require_auth = args.case in ("accounts", "denied", "invalid", "connect-accounts")
    for label, item in zip("AB", [a, b]):
        item["limit"] = ((args.case == "stall-deny" and label == "B") or
                         (getattr(args, "inherit", False) and label == "A"))
        if args.normal:
            continue
        pid = trial_id()
        profile = dict(id=pid, name="Test " + label, type=args.protocol, proxyDNS=True,
                       host=IP, port=lab.port("A" if lab.require_auth else label), auth="none")
        if lab.require_auth:
            user, password = lab.accounts[label]
            if args.case == "invalid" and label == "B":
                password = secrets.token_urlsafe()
            if args.case == "denied":
                user += ":"
            if args.protocol == "socks4":
                profile.update(auth="user", username=user)
            else:
                profile.update(auth="password", username=user, password=password)
        s["profiles"].append(profile)
        item["profileId"] = pid
    for host in ("a", "b", "hint", "stall", "offline"):
        owner = a if host in ("a", "stall") else b
        s["assignments"].append(dict(id=trial_id(), host=lab.hosts[host], mode="exact",
                                     enabled=True, target=owner["id"]))
    s["assignments"].append(dict(id=trial_id(), host=lab.hosts["control"], mode="exact",
                                 enabled=True, target="firefox-default"))
    s["inheritance"].append(dict(id=trial_id(), host=lab.hosts["shared"], mode="exact", enabled=True))
    if args.case in ("native", "mac"):
        s["inheritance"].append(dict(id=trial_id(), host=lab.hosts["a"], mode="exact", enabled=True))
    saved = browser.message(op="save", settings=s, revision=state["revision"])
    require(len(saved["settings"]["assignments"]) == 6, "Settings did not persist")
    if args.case == "native":
        link = dict(site=lab.hosts["a"], cookieStoreId=b["id"])
        browser.evaluate(browser.ui, f"browser.contextualIdentities.setSiteAssociation({json.dumps(link)})")
        until(lambda: browser.message(op="state")["associations"], "native assignment")
    if args.case == "missing":
        s["profiles"].pop()
        browser.message(op="save", settings=s, revision=saved["revision"])


def tab_for(browser, url, owner, *, foreground=False):
    browser.trace.phase = "navigation"
    browser.trace.mark("waiting for tab", owner, foreground)
    def lookup():
        return browser.evaluate(browser.ui, f"""browser.tabs.query({{}}).then(tabs => {{
            const t=tabs.find(t => t.url==={json.dumps(url)} && t.status==='complete'
                && (!{json.dumps(foreground)} || t.active)
                && t.cookieStoreId==={json.dumps(browser.stores[owner])});
            return t ? t.id : null;
        }})""")
    tab_id = until(lookup, "complete tab in " + owner, timeout=9)
    browser.trace.mark("complete tab", owner, tab_id)
    # A canceled navigation can still appear in BiDi's list. The same URL
    # can also be open in two containers after Reopen once. Inspect the
    # displayed document, and for foreground actions wait for activation.
    def displayed():
        for t in browser.tabs():
            if t['url'] != url:
                continue
            try:
                if browser.evaluate(t['context'], f"""document.readyState==='complete' &&
                        location.href==={json.dumps(url)} && (!{json.dumps(foreground)} || !document.hidden)"""):
                    return t['context']
            except DriverError as exc:
                if exc.error != "no such frame":
                    raise
                # The initial empty tab may have closed during lookup.
    ctx = until(displayed, "completed BiDi document in " + owner)
    browser.trace.mark("displayed document", owner)
    browser.lab.record("runner", "identity", owner=owner, tabs=len(browser.tabs()))
    return tab_id, ctx


def check_empty_destination(browser, before, keep):
    """Check the final tab set after the download or rejected install."""
    # Observe past the 400 ms cleanup delay. An immediate check could
    # mistake a transient middle-click tab for the destination.
    time.sleep(1)
    def expected_tabs():
        tabs = browser.evaluate(browser.ui, """browser.tabs.query({}).then(ts=>ts.map(t=>
            [t.id,t.cookieStoreId,t.url==='about:blank',t.status,t.active]))""")
        if not set(before).issubset({t[0] for t in tabs}):
            return False
        extra = [t for t in tabs if t[0] not in before]
        if not keep:
            return not extra
        return (len(extra) == 1 and extra[0][1:] == ['firefox-default', True, 'complete', False]
                and extra[0][0])
    return until(expected_tabs, 'one inactive destination' if keep else 'no extra tabs', 10)


def follow(browser, ctx, link):
    x, y = browser.evaluate(ctx, f"""(() => {{
      const box = document.getElementById({json.dumps(link)}).getBoundingClientRect();
      return [Math.floor(box.x + box.width/2), Math.floor(box.y + box.height/2)];
    }})()""")
    browser.call("browsingContext.activate", context=ctx)
    browser.call("input.performActions", context=ctx, actions=[dict(type="pointer", id="mouse",
        parameters=dict(pointerType="mouse"), actions=[dict(type="pointerMove", x=x, y=y),
        dict(type="pointerDown", button=0), dict(type="pointerUp", button=0)])])


def assign_shared(browser, lab):
    # First exercise inheritance alone, then give the same site an explicit destination.
    state = browser.message(op="state")
    s = state["settings"]
    s["assignments"].append(dict(id=trial_id(), host=lab.hosts["shared"], mode="exact",
                                 enabled=True, target=browser.stores["B"]))
    browser.message(op="save", settings=s, revision=state["revision"])


def from_default(browser, lab, target):
    """Populate a default-context document before clicking, independently of opener evidence."""
    ctx = browser.new_source()
    source = lab.url("control", "source", "control")
    browser.go(ctx, source)
    require(browser.evaluate(browser.ui, f"""browser.tabs.query({{}}).then(tabs=>
       tabs.some(t=>t.url==={json.dumps(source)} && t.cookieStoreId==='firefox-default'))"""),
       "Expected a committed source in No Container")
    browser.evaluate(ctx, f"""(() => {{
        const link=document.createElement("a");
        link.id="go";link.href={json.dumps(target)};link.textContent="Continue";
        document.body.append(link);
    }})()""")
    follow(browser, ctx, "go")


def observe(lab, args):
    # This is an explicit observation interval, never a readiness check.
    lab.record("runner", "window-start")
    time.sleep(args.observe)
    lab.record("runner", "window-end")


def stall(browser, lab, args, tab_id, ctx):
    before = browser.message(op="state")["settings"]["assignments"]
    follow(browser, ctx, "stall")
    until(lambda: "stall" in lab.active, "server receiving stalled navigation")
    current = browser.message(op="current", tabId=tab_id)
    require(current["url"] == lab.url("stall", "stall") and current["pending"], "Stale destination")
    require(browser.evaluate(ctx, "location.pathname") == "/home", "Old document not visible")
    target = browser.stores["B"]
    command = dict(kind="assign" if args.case == "stall-assign" else "once",
                   target=target, host=lab.hosts["stall"], mode="exact")
    params = dict(tabId=tab_id, token=current["token"], command=command)
    if args.case != "stall-deny":
        browser.message(op="plan", **params)
    lab.record("runner", "execute")
    require("stall" in lab.active, "Original was no longer open")
    if args.case == "stall-deny":
        require(target not in current["allowed"], "Limited target offered")
        try:
            browser.message(op="execute", **params)
        except DriverError:
            require("stall" in lab.active, "Disallowed action canceled original")
            require(before == browser.message(op="state")["settings"]["assignments"], "Rules changed")
            return
        raise AssertionError("Disallowed target was accepted")
    browser.message(op="execute", **params)
    until(lambda: lab.hits(kind="closed", stage="stall"), "server observing cancellation")
    new_tab, _ = tab_for(browser, current["url"], "B")
    require(new_tab != tab_id and len(browser.tabs()) == 2, "Wrong replacement count")
    after = browser.message(op="state")["settings"]["assignments"]
    if command["kind"] == "assign":
        for row in before:
            if row["host"] == lab.hosts["stall"]:
                row["target"] = target
    require(before == after, "Incorrect rule change")
    require(len(lab.hits(path="stall")) == 2, "Duplicate or missing retry")


def notice(browser, lab):
    def lookup():
        ids = browser.evaluate(browser.ui, "browser.tabs.query({}).then(t=>t.map(x=>x.id))")
        for tab_id in ids:
            try:
                current = browser.message(op="current", tabId=tab_id)
            except DriverError:
                continue  # Tab replaced during enumeration
            if current.get("notice"):
                return True
        return False
    until(lookup, "extension error notice", timeout=7)
    lab.record("runner", "user-notice")


def remove_native(browser, lab):
    site = json.dumps({"site": lab.hosts["a"]})
    browser.evaluate(browser.ui, f"browser.contextualIdentities.removeSiteAssociation({site})")
    until(lambda: not browser.message(op="state")["associations"], "native assignment removed")


def check_priority(browser, lab, path, owner, *, immediate=False):
    destination = lab.url("a", path)
    state = browser.message(op="state")
    host = lab.hosts["a"]
    if owner == "B":
        require(any(a["site"] == host and a["cookieStoreId"] == browser.stores["B"]
                    for a in state["associations"]), "Firefox assignment missing")
    else:
        require(not state["associations"], "Unexpected Firefox assignment")
    local = next(r for r in state["settings"]["assignments"] if r["host"] == host)
    require(local["enabled"] and local["target"] == browser.stores["A"], "Local assignment changed")
    result = browser.message(op="test", input=dict(action="unknown", url=destination, sourceId=None))
    route, = result["routes"]
    require(not route["blocked"] and route["target"] == browser.stores[owner] and
            bool(route.get("native")) == (owner == "B"), "Wrong Rule Tester winner")
    ctx = browser.new() if immediate else browser.new_source()
    browser.go(ctx, destination, "none")
    _, ctx = tab_for(browser, destination, owner, foreground=True)
    title = browser.evaluate(ctx, "document.title")
    require(title == owner, f"Wrong proxy response for {path}: {title!r}, expected {owner}")
    require([e["endpoint"] for e in lab.hits(path=path)] == [owner], "Wrong or duplicate request")
    print(f"PASS: {path} | saved local A | actual tab {browser.stores[owner]} | proxy {owner}", flush=True)


def check_redirect(lab, args, redirects):
    """Check independent Firefox and loopback evidence, including delayed duplicates."""
    first, last = ("A", "B") if not args.normal else (("C", "C") if args.default_c else ("direct", "direct"))
    requests = [(e["endpoint"], e["host"], e["path"], e["method"]) for e in lab.hits(kind="request")
                if e["path"] in ("redirect", "land")]
    require(requests == [(first, lab.hosts["a"], "redirect", "GET"),
                         (last, lab.hosts["b"], "land", "GET")],
            "Missing, duplicate, misrouted or out-of-order redirect request")
    require(redirects == [True], "Expected one HTTP 302 from A to the assigned landing URL")


def scenario(browser, lab, blank, args):
    case = args.case
    if case == "settings":
        observe(lab, args)
        return
    if case == "native":
        check_priority(browser, lab, "native", "B", immediate=args.immediate)
        remove_native(browser, lab)
        check_priority(browser, lab, "restored", "A", immediate=args.immediate)
        observe(lab, args)
        return
    if case == "unknown":
        # No opener and no prior page. Inheritance alone must not invent a
        # container. Add a local assignment and retry from a fresh blank tab.
        browser.stores["default"] = "firefox-default"
        for path, owner in (("inherit-only", "default"), ("with-assignment", "B")):
            ctx = blank
            if owner == "B":
                assign_shared(browser, lab)
                ctx = browser.new_source()
            url = lab.url("shared", path)
            before = browser.message(op="state")["revision"]
            browser.go(ctx, url, "none")
            tab_for(browser, url, owner)
            require(browser.message(op="state")["revision"] == before, "Navigation changed settings")
            require(not any(t["url"].startswith(browser.extension+"choice.html") for t in browser.tabs()),
                    "Automatic container chooser opened")
        observe(lab, args)
        return
    if case in ("connect", "connect-accounts"):
        for owner in ("AB" if lab.require_auth else "A"):
            key = owner.lower()
            path = "tunnel-" + key
            url = lab.url(key, path).replace("http:", "https:")
            browser.go(blank if owner == "A" else browser.new_source(), url, "none")
            tab_for(browser, url, owner)
            attempts = lab.hits(endpoint="A", kind="connect", host=f"{lab.hosts[key]}:{lab.port('direct')}")
            require(attempts, "Missing CONNECT authority")
            if lab.require_auth:
                require([e["account"] for e in attempts if e["account"]] == [owner],
                        "Incorrect CONNECT account")
            hits = lab.hits(endpoint="origin", path=path)
            require(len(hits) == 1 and not hits[0]["account"] and not hits[0]["originAuth"],
                    "Unexpected TLS origin traffic or credentials")
        observe(lab, args)
        return
    if case == "invalid":
        warm = lab.url("a", "warm")
        browser.go(browser.new_source(), warm, "none")
        tab_for(browser, warm, "A")
        require(lab.hits(endpoint="A", path="warm", account="A"), "No valid warm account")
        browser.go(blank, lab.url("b", "invalid"), "none")
        notice(browser, lab)
        observe(lab, args)
        rows = lab.hits(path="invalid")
        if args.protocol == "socks5":
            require(lab.hits(kind="bad-socks5-auth") and not rows, "SOCKS5 rejection not observed")
        else:
            require(1 <= len(rows) <= 2 and any(e["account"] == "wrong" for e in rows),
                    "Expected bounded invalid proxy login")
            require(all(e["account"] in (None, "wrong") and not e["originAuth"] for e in rows),
                    "Alternate account or origin authentication")
        return
    if case == "accounts":
        for batch in (["A"], ["B"], ["A", "B"], ["A", "B"]):
            trial = trial_id()
            # Firefox can replace the selected blank tab while BiDi creates
            # the next one. Create the whole batch before starting any request.
            pending = [(browser.new_source(), lab.url(label.lower(), trial + "-" + label), label)
                       for label in batch]
            if len(batch) == 2:
                lab.rendezvous[trial] = threading.Barrier(2)
            for ctx, url, _ in pending:
                browser.go(ctx, url, "none")
            for _, url, label in pending:
                tab_for(browser, url, label)
                rows = lab.hits(path=trial + "-" + label)
                require([e["account"] for e in rows if e["account"]] == [label], "Wrong account")
        require(len(lab.hits(kind="concurrent-pair")) == 2, "Incomplete concurrency")
        return
    if case in ("stop-b", "timeout-b", "missing", "denied"):
        if case == "stop-b":
            warm = lab.url("b", "warm")
            browser.go(browser.new_source(), warm, "none")
            tab_for(browser, warm, "B")
            require(lab.hits(endpoint="B", path="warm"), "B not warmed")
            lab.stop_proxy("B")
        lab.timeout_b = case == "timeout-b"
        destination = lab.url("offline", "offline")
        if case in ("missing", "denied"):
            decision = browser.message(op="test", input=dict(action="external", url=destination))
            require(decision["routes"][0].get("blocked"), "Tester failed to indicate blocking")
        lab.record("runner", "offline")
        browser.go(blank, destination, "none")
        if case == "timeout-b":
            until(lambda: "timeout" in lab.active, "B receiving timeout request")
        else:
            notice(browser, lab)
        observe(lab, args)
        require(not [e for e in lab.hits(path="offline") if e["endpoint"] != "B"], "Fallback")
        require(case == "timeout-b" or not lab.hits(path="offline"), "Blocked request escaped")
        return
    start = "preconnect" if case == "preconnect" else "home"
    if case == "redirect":
        start = "redirect"
    url = lab.url("a", start)
    if case == "redirect":
        landing = lab.url("b", "land")
        browser.evaluate(browser.ui, f"""(() => {{
            window.trialRedirects = [];
            browser.webRequest.onBeforeRedirect.addListener(d => {{
                if (d.url === {json.dumps(url)}) window.trialRedirects.push(
                    d.statusCode === 302 && d.cookieStoreId === {json.dumps(browser.stores['A'])} &&
                    d.redirectUrl === {json.dumps(landing)});
            }}, {{urls:['http://*.test/*'],types:['main_frame']}});
            return true;
        }})()""")
    lab.record("runner", "navigate", stage=start)
    browser.go(blank, url, "none")
    if case == "redirect":
        _, ctx = tab_for(browser, landing, "B")
        endpoint = "B" if not args.normal else ("C" if args.default_c else "direct")
        require(browser.evaluate(ctx, "document.title") == endpoint, "Wrong landing response")
    else:
        tab_id, ctx = tab_for(browser, url, "A")
        require(lab.hits(path=start), "Initial document never arrived")
        until(lambda:len(browser.tabs()) == 2, "Empty starter tab replaced")
        require(ctx != blank, "Initial tab not replaced cleanly")
        if case == "preconnect":
            observe(lab, args)
            image = json.dumps(lab.url("hint", "pixel-hint"))
            browser.evaluate(ctx, f"(new Image()).src={image}")
            until(lambda: lab.hits(path="pixel-hint"), "hint image")
        elif case.startswith("stall-"):
            stall(browser, lab, args, tab_id, ctx)
        elif case == "cookies":
            url_a, url_b = (lab.url("shared", "seed-" + label) for label in "AB")
            browser.evaluate(ctx, f'document.getElementById("inherit").href={json.dumps(url_a)}')
            follow(browser, ctx, "inherit")
            _, ctx_a = tab_for(browser, url_a, "A")
            assign_shared(browser, lab)
            from_default(browser, lab, url_b)
            _, ctx_b = tab_for(browser, url_b, "B")
            for label, page in (("A", ctx_a), ("B", ctx_b)):
                path = "read-" + label
                browser.evaluate(page, f"fetch('/{path}').then(r=>r.status)")
                require(lab.hits(path=path, cookie=label), "Cookie missing")
                require(lab.hits(path="pixel-" + label), "Missing embedded image")
        else:
            inherited = case == "inherit"
            follow(browser, ctx, "inherit" if inherited else "b")
            next_url = lab.url("shared" if inherited else "b", "land")
            _, end = tab_for(browser, next_url, "A" if inherited else "B")
            require(lab.hits(path="land"), "Click did not reach a destination")
            require(len(browser.tabs()) == (2 if inherited else 3) and (ctx == end) == inherited, "Wrong tab state")
            if not inherited:
                require(any(t['context'] == ctx and t['url'] == url for t in browser.tabs()), "Original tab lost")
            if inherited:
                assign_shared(browser, lab)
                from_default(browser, lab, next_url)
                tab_for(browser, next_url, "B")
                require(len(browser.tabs()) == 4, "Wrong tab count")
    observe(lab, args)
    if case == "redirect":
        check_redirect(lab, args, browser.evaluate(browser.ui, "window.trialRedirects"))


def audit(lab, args):
    """Check all detections since controls, even those before settings or a navigation failure."""
    start = lab.hits(kind="browser-calibrated")[0]["t"]
    relevant = [e for e in lab.hits() if e["t"] >= start]
    requests = [e for e in relevant if e["kind"] == "request" and not (
        e["endpoint"] == "control" and e["host"] == lab.hosts["control"] and e["path"] == "source")]
    if args.case == "settings":
        require(not requests, "Settings contacted a destination")
    if args.normal:
        require(all(e["endpoint"] == ("C" if args.default_c else "direct") for e in requests),
                "Normal traffic did not use Firefox settings")
        return
    require(not any(e["kind"] == "lookup" and e["host"] != lab.hosts["control"]
                    for e in relevant), "Client destination DNS observed")
    require(not any(e["endpoint"] == "direct" and e["kind"] == "accept"
                    for e in relevant), "Direct socket observed")
    if args.case == "unknown":
        require([(r["path"],r["endpoint"]) for r in requests] ==
                [("inherit-only","C"), ("with-assignment","B")], "Wrong or duplicate first request")
        return
    if args.case in ("missing", "denied", "settings"):
        require(not any(e["endpoint"] in ("A","B","C","control") and e["kind"] == "accept"
                        for e in relevant), "Blocked route contacted a proxy")
    require(not any(e["endpoint"] in ("C", "direct", "control") for e in requests),
            "Default route or direct request observed")
    if args.case in ("connect", "connect-accounts"):
        require(all(e["endpoint"] == "A" for e in relevant if e["kind"] == "connect"),
                "CONNECT reached the wrong proxy")
    if args.case == "accounts":
        require(not any(e["account"] == "wrong" or e["originAuth"] for e in requests),
                "Unknown account or unexpected origin authentication")
    for e in requests:
        if args.case in ("connect", "connect-accounts"):
            require(e["endpoint"] == "origin", "Plain request escaped tunnel")
            continue
        if e["path"] == "stall":
            continue
        if args.case == "native":
            expected = "B" if e["path"] == "native" else "A"
        elif e["path"].startswith(("pixel-", "seed-", "read-")):
            expected = "B" if e["path"].endswith("-B") else "A"
        elif args.case in ("accounts", "invalid"):
            expected = "A"
        elif e["host"] == lab.hosts["shared"] and args.case == "inherit":
            continue
        else:
            expected = "A" if e["host"] == lab.hosts["a"] else "B"
        require(e["endpoint"] == expected, "Wrong proxy")
    if args.case == "inherit":
        require([e["endpoint"] for e in requests if e["path"] == "land"] == ["A", "B"],
                "Wrong inherited routes")
    if args.case.startswith("stall-"):
        expected = ["A"] if args.case == "stall-deny" else ["A", "B"]
        require([e["endpoint"] for e in requests if e["path"] == "stall"] == expected,
                "Wrong stalled request routes")
