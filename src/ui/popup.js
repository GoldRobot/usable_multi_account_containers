import {$, el, div, row, strong, note, button, field, input, select, ruleMode, call, status, result} from "./common.js";
import {named, nameOf} from "./model.js";
import {hostOf} from "../routing.js";

const content = $("#content");
const menu=location.hash.slice(1);
let tabId, key, busy = false, generation = 0;
async function execute(op, args) {
  if (busy) return;
  busy = true;
  try {
    const {message} = await call(op,{tabId,menu,...args});
    status(message || "Done.");
    if (menu) await browser.tabs.remove((await browser.tabs.getCurrent()).id);
    else if (op === "open") window.close();
  } catch (e) { status(e.message,true); }
  finally { busy = false; key = null; }
}

function reopen(current, host) {
  const {settings, token, allowed} = current;
  const containerChoices = named(settings);
  const once = containerChoices.filter(([id]) => allowed.includes(id));
  const onceTarget = select("target",once,undefined,{"aria-label":"Reopen once in"});
  const one = button("Reopen once",()=>execute("execute",{token,command:{kind:"once",target:onceTarget.value}}),"primary",{id:"once"});
  const assignHost = input("host",host,{"aria-label":"Assignment hostname"});
  const mode = ruleMode(assignHost);
  const target = select("target",[["","Choose a container"],...containerChoices],"",{"aria-label":"Assignment target"});
  const preview = el("div",{"aria-live":"polite",class:"preview"});
  let planned;
  const assign = button("Assign and reopen",()=>{
    if (planned) execute("execute",{token,command:planned});
  },"primary",{id:"assign",disabled:true});

  async function update() {
    planned = null;
    assign.disabled = true;
    const seq = ++generation;
    preview.replaceChildren();
    if (!target.value || !assignHost.value) return;
    const command = {kind:"assign",target:target.value,mode:mode.value,host:assignHost.value.trim()};
    try {
      const decision = await call("plan",{tabId,menu,token,command});
      if (seq !== generation) return;
      preview.replaceChildren(strong("After saving"),result(settings,decision,false));
      planned = command;
      assign.disabled = false;
    } catch (e) {
      if (seq === generation) preview.replaceChildren(div("warning",e.message));
    }
  }
  for (const element of [assignHost,mode,target]) element.oninput = update;
  return div("stack",
    current.kind==="assign" ? null : once.length ? div("row actions",onceTarget,one) : note("No named container currently permits Reopen once."),
    current.kind==="once" || current.readOnly ? null : el("details",{class:"section",open:current.kind==="assign"},el("summary",{},"Assign and reopen"),
      div("stack",field("Hostname",assignHost),mode,target,
        note("A matching rule with the same host and mode will be replaced. Stronger rules stay in place."),
        preview,assign)));
}

function render(current) {
  generation++;
  const {settings, token, url, pending, notice, canUndo, currentId, blocked} = current;
  const nodes = [];
  if (notice) nodes.push(div("warning",notice));
  if (current.syncWarning) nodes.push(div("warning",current.syncWarning));
  if (canUndo && !menu && !current.readOnly) nodes.push(button("Undo assignment",()=>execute("undo",{})));
  if (currentId) nodes.push(div("note",nameOf(settings,currentId)));
  let host;
  try { host = hostOf(url); }
  catch { host = null; }
  if (host && token != null) {
    nodes.push(strong(pending ? "Connecting to " + host : host),div("url",url));
    if (blocked) nodes.push(div("warning",blocked));
    else if (named(settings).length) nodes.push(reopen(current,host));
  } else {
    nodes.push(note(blocked || "No confirmed website destination. Open a site to use the reopen commands."));
  }
  const choices = named(settings);
  if (menu) nodes.push(button("Cancel",async()=>browser.tabs.remove((await browser.tabs.getCurrent()).id)));
  else if (choices.length) {
    const selectId = select("new",choices,undefined,{"aria-label":"Container for a new tab"});
    nodes.push(div("section",div("row actions",selectId,button("New tab",()=>execute("open",{id:selectId.value})))));
  } else nodes.push(note("Create your first container in Settings."));
  content.replaceChildren(div("stack",nodes));
}

// Refresh the displayed destination while the menu is open. The background
// checks the token again before any action, independent of this display timer.
async function monitor() {
  if (!busy) {
    try {
      const current = await call("current",{tabId,menu});
      const {revision,token,url,pending,notice,canUndo,currentId,blocked,allowed} = current;
      const next = JSON.stringify([revision,token,url,pending,notice,canUndo,currentId,blocked,allowed,current.syncWarning,current.readOnly]);
      if (!busy && next !== key) {
        if (key && url) status("The destination or settings changed. Review before reopening.");
        render(current);
        key = next;
      }
    } catch (e) {
      if (!busy) { key = null; content.replaceChildren(div("warning",e.message)); }
    }
  }
  setTimeout(monitor,450);
}

async function start() {
  const [tab] = await browser.tabs.query({active:true,currentWindow:true});
  if (browser.extension?.inIncognitoContext || !tab || tab.incognito) {
    document.body.replaceChildren("Private windows are excluded.");
    return;
  }
  tabId = tab.id;
  if (menu) document.body.className='menu-view';
  $("#options").onclick = () => browser.runtime.openOptionsPage().then(()=>window.close());
  monitor();
}
start().catch(()=>status("This tab is unavailable.",true));
