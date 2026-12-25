import {$, el, div, strong, note, button, field, input, select, ruleMode, call, status, result} from "./common.js";
import {active, named, nameOf} from "./model.js";
import {hostOf} from "../routing.js";
import {assignmentDraft} from "../domain-rules.js";
import {assignmentPreview} from "./domain-rules.js";

const content = $("#content");
const menu=location.hash.slice(1);
let tabId, key, busy = false, generation = 0, refreshId = 0;
let readDraft;
async function execute(op, args) {
  if (busy) return;
  busy = true;
  refreshId++;
  try {
    const {message} = await call(op,{tabId,menu,...args});
    status(message || "Done.");
    if (menu) await browser.tabs.remove((await browser.tabs.getCurrent()).id);
    else if (op === "open") window.close();
  } catch (e) { status(e.message,true); }
  finally { busy = false; key = null; }
}

const limitHelp = "Limit to designated sites. Check to open unmatched sites in No Container. Uncheck to keep them here with this container’s cookies and network settings.";

async function setLimit(current, container, box) {
  if (busy) { box.checked = container.limit; return; }
  busy = true;
  refreshId++;
  const {id} = container;
  const limit = box.checked;
  const focused = document.activeElement === box;
  const draft = readDraft?.();
  for (const control of content.querySelectorAll("#containers input, #containers button")) control.disabled = true;
  let saved;
  try {
    saved = await call("setLimit",{tabId,id,limit,revision:current.revision});
    status("");
  } catch (e) {
    box.checked = container.limit;
    status(e.message,true);
  }
  key = null;
  // Fetch fresh eligibility even on a refusal. Only our own edit may carry a
  // draft across a revision, and it must be planned again for the same request.
  try {
    await refresh({revision:saved?.revision,token:current.token,url:current.url,draft,focus:focused && id});
  } finally { busy = false; }
}

function containerList(current) {
  const stores = active(current.settings);
  if (!stores.length) return note("Create your first container in Settings.");
  const icons = new Map();
  const rows = stores.map(c=>{
    const icon = el("span",{class:"store-icon","aria-hidden":"true"});
    icons.set(c.id,icon);
    const box = el("input",{type:"checkbox",name:"limit",checked:c.limit,disabled:current.readOnly,
      "aria-label":"Limit "+c.name+" to designated sites","aria-describedby":"limit-help",
      onchange:()=>setLimit(current,c,box)});
    const label = el("label",{title:limitHelp},icon,el("span",{class:"store-name",title:c.name+" · "+limitHelp},c.name),box);
    const title = "Open a new tab in "+c.name;
    const open = button("+",()=>execute("open",{id:c.id,revision:current.revision}),"store-open",
      {title,"aria-label":title});
    return el("div",{class:"store-row","data-store":c.id,"aria-current":c.id===current.currentId},label,open);
  });
  // Use only Firefox's own icon URLs and colours, never values from imported data.
  browser.contextualIdentities.query({}).then(list=>{
    for (const c of list) {
      const icon = icons.get(c.cookieStoreId);
      if (!icon) continue;
      icon.style.backgroundColor = c.colorCode;
      icon.style.maskImage = 'url("'+c.iconUrl+'")';
    }
  }).catch(()=>{}); // Names and controls remain usable if artwork is unavailable.
  const header = div("store-head","Container",
    el("span",{class:"limit-heading",tabIndex:0,"aria-describedby":"limit-help"},"Limit"),
    el("span",{},"New tab"));
  return div("store-list",el("div",{id:"containers"},header,rows),
    el("p",{id:"limit-help",class:"note",role:"tooltip"},limitHelp));
}

function reopen(current, host, saved) {
  const {settings, token, allowed} = current;
  const containerChoices = named(settings);
  const once = containerChoices.filter(([id]) => allowed.includes(id));
  const onceTarget = select("target",once,allowed.includes(saved?.once)?saved.once:undefined,{"aria-label":"Reopen once in"});
  const one = button("Reopen once",()=>execute("execute",{token,command:{kind:"once",target:onceTarget.value}}),"primary",{id:"once"});
  const assignHost = input("host",saved?.host??host,{"aria-label":"Assignment hostname"});
  const mode = ruleMode(assignHost,saved?.mode);
  const draft = assignmentPreview(settings,assignHost,mode);
  const target = select("target",[["","Choose a container"],...containerChoices],saved?.target??"",{"aria-label":"Assignment target"});
  const preview = el("div",{"aria-live":"polite",class:"preview"});
  let planned, explicit = saved?.explicit??false, manualMode = !!saved?.mode;
  const assign = button("Assign and reopen",()=>{
    if (planned) execute("execute",{token,command:planned});
  },"primary",{id:"assign",disabled:true});

  async function update() {
    planned = null;
    assign.disabled = true;
    const seq = ++generation;
    preview.replaceChildren();
    const raw = assignHost.value.trim();
    const useDefault = !explicit && !!settings.assignmentDefault;
    if (useDefault) {
      // Never arm an implicit replacement, even for a disabled rule.
      target.value = "";
      if (raw && assignHost.validity.valid) {
        const name = assignmentDraft(settings,raw,mode.value).host;
        if (!settings.assignments.some(r=>r.host===name && r.mode===mode.value))
          target.value = settings.assignmentDefault;
      }
    }
    if (!target.value || !raw || !assignHost.validity.valid) return;
    const command = {kind:"assign",target:target.value,mode:mode.value,host:raw,
      revision:current.revision,useDefault};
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
  assignHost.oninput = update;
  mode.oninput = ()=>{ manualMode = true; update(); };
  target.oninput = ()=>{ explicit = true; update(); };
  const details = current.kind==="once" || current.readOnly ? null :
    el("details",{class:"section",open:saved?.open??(current.kind==="assign")},el("summary",{},"Assign and reopen"),
      div("stack",field("Hostname or HTTP(S) address",assignHost),draft,mode,target,
        note("Stronger rules stay in place. Entering an existing host and mode directly replaces that rule."),
        preview,assign));
  readDraft = ()=>({once:onceTarget.value,host:assignHost.value,mode:manualMode?mode.value:undefined,
    target:target.value,explicit,open:details?.open});
  if (details && (settings.assignmentDefault || saved)) update();
  return div("stack",
    current.kind==="assign" ? null : once.length ? div("row actions",onceTarget,one) : note("No named container currently permits Reopen once."),
    details);
}

function render(current, edit) {
  generation++;
  readDraft = null;
  const scroll = $("#containers")?.scrollTop ?? 0;
  const {settings, token, url, notice, canUndo, currentId, blocked} = current;
  const nodes = [];
  if (notice) nodes.push(div("warning",notice));
  if (current.syncWarning) nodes.push(div("warning",current.syncWarning));
  if (canUndo && !menu && !current.readOnly) nodes.push(button("Undo assignment",()=>execute("undo",{})));
  if (currentId) nodes.push(div("note",menu?"":"Current tab · ",nameOf(settings,currentId)));
  if (!menu) nodes.push(containerList(current));
  let host;
  try { host = hostOf(url); }
  catch { host = null; }
  if (host && token != null) {
    nodes.push(el("strong",{id:"destination","aria-live":"polite"},
      current.pending ? el("span",{id:"connecting"},"Connecting to ") : null,host),div("url",url));
    if (current.freshGet) nodes.push(note("UMAC didn’t see the original request. Reopening uses a fresh GET for this URL without resubmitting a form."));
    if (current.canRetry && !menu) nodes.push(note(blocked),
      button("Retry",()=>execute("retry",{token,revision:current.revision}),"primary",{id:"retry"}));
    else if (blocked) nodes.push(div("warning",blocked));
    else if (named(settings).length) {
      const keep = edit && edit.revision===current.revision && edit.token===token && edit.url===url;
      nodes.push(reopen(current,host,keep?edit.draft:undefined));
    }
  } else if (current.unconfirmed === "loading") {
    nodes.push(strong("Waiting for Firefox…"),
      note("This tab is loading. Reopen controls appear here once UMAC can verify the request."));
  } else if (current.unconfirmed === "empty") {
    nodes.push(strong("No website request to reopen"),
      note("The address bar can show a URL before you submit it or after loading stops."));
  } else {
    nodes.push(note(blocked || "No website to reopen. Open a web page in this tab first."));
  }
  if (menu) nodes.push(button("Cancel",async()=>browser.tabs.remove((await browser.tabs.getCurrent()).id)));
  content.replaceChildren(div("stack",nodes));
  const list = $("#containers");
  if (list) {
    list.scrollTop = scroll;
    if (edit?.focus) list.querySelector('[data-store="'+CSS.escape(edit.focus)+'"] input')?.focus({preventScroll:true});
  }
}

// Refresh the displayed destination while the menu is open. The background
// checks the token again before any action, independent of this display timer.
async function refresh(edit) {
  const id = ++refreshId;
  try {
    const current = await call("current",{tabId,menu});
    if ((busy && !edit) || id!==refreshId) return;
    const {revision,token,url,unconfirmed,notice,canUndo,currentId,blocked,allowed} = current;
    // Completing the same request must not reset the assignment form.
    const next = JSON.stringify([revision,token,url,unconfirmed,notice,canUndo,currentId,blocked,allowed,current.canRetry,current.freshGet,current.syncWarning,current.readOnly]);
    if (next !== key) {
      if (key) status(url && $("#destination") ? "The destination or settings changed. Review before reopening." : "");
      render(current,edit);
      key = next;
    }
    if (!current.pending) $("#connecting")?.remove();
  } catch (e) {
    if ((!busy || edit) && id===refreshId) { key = null; content.replaceChildren(div("warning",e.message)); }
  }
}
async function monitor() {
  if (!busy) await refresh();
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
