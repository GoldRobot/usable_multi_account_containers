"""Use the actual settings UI in a disposable Firefox test profile over BiDi.

python tests/ui_smoke.py --firefox /path/to/firefox --addon /path/to/package.xpi
Requires the same dependencies as tests/browser/product.py.
"""
import argparse
import json
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent / "browser"))
from firefox import session
from lab import Lab, require, until


def smoke(b, lab):
    def js(code):
        return b.evaluate(b.ui, f"(()=>{{const $=s=>document.querySelector(s);{code}}})()")

    def wait(expr):
        until(lambda: js("return !!(" + expr + ")"), expr, 6)

    def click(selector):
        wait(f"$({json.dumps(selector)})")
        js(f"$({json.dumps(selector)}).click()")

    def fill(name, value, root="dialog"):
        sel = json.dumps(root + " [name=" + name + "]")
        js(f"const node=$({sel});node.value={json.dumps(value)};"
           "node.dispatchEvent(new Event('input',{bubbles:true}));"
           "node.dispatchEvent(new Event('change',{bubbles:true}));")

    def submit(expect_error=False):
        click("dialog [type=submit]")
        if expect_error:
            wait("!$('#edit-error').hidden")
            return
        wait("!$('dialog').open")

    wait("$('#new-rule')")
    require(js("return $('#keep-empty-destination-tabs').checked"), "Expected empty destinations kept by default")
    click("#keep-empty-destination-tabs")
    until(lambda: b.message(op="state")["settings"]["keepEmptyDestinationTabs"] is False, "destination preference save")
    b.call("browsingContext.reload", context=b.ui, wait="complete")
    wait("$('#keep-empty-destination-tabs') && !$('#keep-empty-destination-tabs').checked")
    require(js("return $('#keep-original-tab').checked"), "Expected the default-on checkbox")
    click("#keep-original-tab")
    until(lambda: b.message(op="state")["settings"]["keepOriginalTab"] is False, "checkbox save")
    b.call("browsingContext.reload", context=b.ui, wait="complete")
    wait("$('#keep-original-tab') && !$('#keep-original-tab').checked")
    require(js("return !$('#keep-empty-destination-tabs').checked"), "Original tab preference reset the other setting")
    print("PASS  Both tab preferences default on and save independently")
    click('a[href="#containers"]')
    click("#new-container")
    wait("$('#identity-editor')")
    fill("name", "UI case")
    submit()
    wait("$('[data-container]')")
    ids = js("return Array.from(document.querySelectorAll('[data-container]'),"
             "el=>[el.dataset.container,el.querySelector('strong').textContent])")
    test_id = next(i for i, name in ids if name == "UI case")
    other_id = next(i for i, name in ids if name != "UI case")
    card = f'[data-container="{test_id}"]'
    click(card + ' [data-default]')
    wait(f"$('{card} [data-default][aria-pressed=true]')")
    click(card + ' [data-appearance]')
    wait("$('#identity-editor')")
    fill("name", "UI test")
    submit()
    wait("document.body.innerText.includes('UI test')")
    wait(f"$('{card} [data-default][aria-pressed=true]')?.title.includes('UI test')")
    require(b.message(op="state")["settings"].get("assignmentDefault") == test_id,
            "Renaming a starred container lost its identity")
    click(card + ' [data-default]')
    wait(f"$('{card} [data-default][aria-pressed=false]')")
    require(not b.message(op="state")["settings"].get("assignmentDefault"), "Star did not clear")
    print("PASS  Create and rename a native container while preserving the default, then clear it")

    click('a[href="#rules"]')
    for host, target, duplicate in [
        ("EXAMPLE.org.", other_id, False), ("example.org", "firefox-default", True)
    ]:
        click("#new-rule")
        fill("host", host)
        fill("target", target)
        wait("$('dialog [name=mode]').value==='domain'")
        submit(duplicate)
        if duplicate:
            wait("$('#edit-error').textContent.includes('Duplicate')")
            js("$('dialog').close()")
    wait("$('.host strong').textContent === 'example.org'")
    click("thead input")
    wait("$('#edit-umac').textContent==='Edit UMAC (1)'")
    click("#edit-umac")
    fill("status", "off")
    submit()
    wait("$('.pill').textContent==='Disabled'")
    click(".pill")
    wait("$('.pill').textContent==='Enabled'")
    print("PASS  Normalization, duplicate rejection, bulk editing and toggling")

    click('a[href="#profiles"]')
    click("#new-profile")
    fill("name", "Proxy UI test")
    fill("host", "127.0.0.1")
    fill("port", lab.port("A"))
    fill("type", "socks5")
    fill("auth", "password")
    js("for (const n of document.querySelectorAll('dialog [type=password]')) n.value=crypto.randomUUID()")
    submit()
    click('a[href="#containers"]')
    click(f'[data-container="{test_id}"] [data-edit]')
    profile_id = js("return $('[name=profileId]').options[1].value")
    fill("profileId", profile_id)
    submit()
    wait(f"""$('[data-container="{test_id}"]').textContent.includes('Proxy UI test')""")
    wait(f"""!$('[data-container="{other_id}"]').textContent.includes('Proxy UI test')""")
    print("PASS  Store a proxy profile and select it independently")

    start = len(lab.events)
    for step, limited in enumerate((False, True, False)):
        if step:
            click('a[href="#containers"]')
            click(card + ' [data-edit]')
            require(js("return $('dialog [name=limit]').checked") != limited, "Limit was not saved")
            click("dialog [name=limit]")
            submit()
        click('a[href="#tester"]')
        wait("$('#tester')")
        fill("url", lab.url("a", "offline"), "#tester")
        fill("sourceId", test_id, "#tester")
        click("#tester [type=submit]")
        wait("document.querySelectorAll('#results .route').length===1")
        expected = 'No Container' if limited else 'UI test'
        wait(f"$('#results .route strong').textContent==={json.dumps(expected)}")
        require(('Proxy UI test' in js("return $('#results .route .detail').textContent")) == (not limited),
                "Unmatched route has the wrong network profile")
    print("PASS  Limit to designated sites changes the unmatched route and network profile")
    fill("url", "https://example.org/", "#tester")
    fill("sourceId", "", "#tester")
    click("#tester [type=submit]")
    wait("document.querySelectorAll('#results .route').length===1")
    wait("$('#results').textContent.includes('Following the local assignment')")
    require(not lab.events[start:], "Unexpected lab traffic during tester interaction")
    print("PASS  Rule tester selects one route even without a source")

    click('a[href="#backup"]')
    wait("$('[type=file]')")
    # Keep the actual local data inside Firefox and exercise the import preview UI.
    sanitized = b.evaluate(b.ui, """(async()=>{
      const {backup}=await browser.runtime.sendMessage({op:'export'});
      if (backup.profiles.some(p=>'username' in p || 'password' in p)) return false;
      const data=new DataTransfer();
      data.items.add(new File([JSON.stringify(backup)],'restore.json',{type:'application/json'}));
      const input=document.querySelector('[type=file]');
      input.files=data.files;
      input.dispatchEvent(new Event('change'));
      return true;
    })()""")
    require(sanitized, "Backup included credential fields")
    wait("$('#restore')")
    wait("[...document.querySelectorAll('[name=mapping]')].every(n=>n.value==='')")
    js("for(const n of document.querySelectorAll('[name=mapping]'))"
       "n.value=n.parentNode.firstChild.data.split(' · ').at(-1);"
       "$('[name=confirm]').checked=true; $('#restore').requestSubmit()")
    wait("$('#status').textContent.includes('Restore complete')")
    require(b.message(op="state")["settings"]["keepEmptyDestinationTabs"] is False, "Destination choice lost on restore")
    click('a[href="#profiles"]')
    wait("$('[data-profile] .blocked')")
    print("PASS  Export redaction, explicit mappings and authenticated profile blocked on restore")

    # Load the packaged popup document in an inactive tab while the monitored
    # page remains active. This exercises the popup controls, not toolbar chrome.
    target_ctx = next(t["context"] for t in b.tabs() if t["context"] != b.ui)
    b.call("browsingContext.activate", context=target_ctx)
    # Establish an explicit initial route instead of guessing the source
    # of a WebDriver navigation from an openerless blank tab.
    state = b.message(op="state")
    state["settings"]["assignments"].append(dict(id="initial", mode="exact",
        host=lab.hosts["a"], enabled=True, target="firefox-default"))
    b.message(op="save", settings=state["settings"], revision=state["revision"])
    b.go(target_ctx, lab.url("a", "popup"))
    b.go(b.ui, b.extension + "ui/popup.html")
    wait("$('#once')")
    wait("!$('[value=firefox-default]')")
    wait(f"""!$('.actions [name=target] [value="{test_id}"]')""")
    click("summary")
    wait("$('details [name=mode]').value==='domain'")
    fill("target", other_id, "details")
    wait("$('.preview .route') && !$('#assign').disabled")
    # Change destination while preview is visible. The old selection must be discarded.
    destination = lab.url("b", "popup")
    b.go(target_ctx, destination)
    wait(f"$('.url').textContent==={json.dumps(destination)}")
    wait("$('#assign').disabled && !$('details').open")
    click("summary")
    wait("$('details [name=mode]').value==='domain'")
    fill("target", other_id, "details")
    wait("$('.preview .route') && !$('#assign').disabled")
    click("#assign")
    until(lambda: any(r["host"] == lab.hosts["b"] and r["target"] == other_id and r["mode"] == "domain"
                      for r in b.message(op="export")["backup"]["assignments"]), "assignment saved")
    until(lambda: all(t["context"] != target_ctx for t in b.tabs()), "old tab removed")
    require(len(b.tabs()) == 2, "Unexpected tab count")
    active = b.evaluate(b.ui, "browser.tabs.query({active:true,currentWindow:true}).then(t=>t[0].cookieStoreId)")
    require(active == other_id, "Unexpected tab identity")
    print("PASS  Popup document excludes default and blocked one-time targets, refreshes previews and assigns")



def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--firefox", required=True, type=Path)
    parser.add_argument("--addon", type=Path, default=Path("src"))
    parser.add_argument("--headed", action="store_true")
    args = parser.parse_args()
    args.addon = args.addon.resolve()
    args.firefox = args.firefox.resolve()
    args.case, args.protocol = "ui", "http"
    args.no_speculation = args.doh = args.default_c = False
    with Lab() as lab, session(lab, args) as browser:
        browser.install(args.addon)
        smoke(browser, lab)


if __name__ == "__main__":
    main()
