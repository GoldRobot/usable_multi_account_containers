import {network} from "../network.js";
import {syncPanel} from "./sync.js";
import {firefoxList} from "./firefox-import.js";
import {$, el, div, row, strong, note, button, field, input, check, select, ruleMode, call, status, result} from "./common.js";
import {DEFAULT, modes, modeName, named, targets, nameOf, profileOf, users,
        credentialNeeded, searchRules, patchRules, profileFromFields} from "./model.js";

$("#extension-version").textContent = "Version " + browser.runtime.getManifest().version;

let state, settings, busy = false;
let list = "assignments";
const pages = {rules, containers, profiles, tester, backup, sync:()=>syncPanel(state,change)};
const content = $("#content"), dialog = $("#editor");
const submit = (label, cls="primary") => el("button",{type:"submit",class:cls},label);
const choices = values => values.map(v => [v, v[0].toUpperCase()+v.slice(1)]);
const heading = (title, intro, action) =>
  div("heading", div("row spread",el("h1",{},title),action), note(intro));
const saved = "Saved locally.";
const proxyWarning = "Close or reload existing tabs. Open connections may still use the previous network route.";
const blankFilters = () => ({search:"", mode:"", status:"", target:""});
let filters = blankFilters();

function render() {
  const page = Object.hasOwn(pages, location.hash.slice(1)) ? location.hash.slice(1) : "rules";
  for (const link of document.querySelectorAll("nav a")) {
    if (link.hash === "#" + page) link.setAttribute("aria-current","page");
    else link.removeAttribute("aria-current");
  }
  content.replaceChildren(pages[page]());
  if (state.sync?.readOnly && !["sync","tester"].includes(page)) {
    for (const node of content.querySelectorAll("input,select,button")) {
      if (!["export-settings","export-recovery"].includes(node.id)) node.disabled=true;
    }
  }
  document.body.dataset.revision = state.revision;
}

function apply(next) {
  state = next;
  settings = state.settings;
  const warnings = [...new Set(state.warnings ?? [])].map(text => div("warning",text));
  $("#warnings").replaceChildren(...warnings);
  render();
}

async function refresh() {
  if (busy || dialog.open || browser.extension?.inIncognitoContext) return;
  const snapshot = state;
  try {
    const next = await call("state");
    if (state !== snapshot || busy || dialog.open) return;
    if (!state || next.revision !== state.revision ||
        JSON.stringify([next.warnings,next.associations,next.sync]) !== JSON.stringify([state.warnings,state.associations,state.sync])) {
      apply(next);
      status();
    }
  } catch (e) { status(e.message,true); }
}

async function change(op, payload, message=saved) {
  if (busy) return;
  busy = true;
  try {
    const next = await call(op,{revision:state.revision, ...payload});
    if (dialog.open) dialog.close();
    apply(next);
    status(message);
  } catch (e) {
    status(e.message, true, dialog.open ? $("#edit-error") : $("#status"));
  } finally { busy = false; }
}

const save = (patch, message) => change("save",{settings:{...settings,...patch}},message);

function edit(id, title, controls, label, action, cls="primary", cancelLabel="Cancel") {
  const cancel = button(cancelLabel, () => { if (!busy) dialog.close(); });
  const ok = submit(label,cls);
  const error = el("div",{id:"edit-error",role:"alert",hidden:true});
  const form = el("form",{id,autocomplete:"off",class:"stack"},
    el("h2",{id:"editor-title"},title),controls,error,div("row end",cancel,ok));
  form.onsubmit = async event => {
    event.preventDefault();
    if (busy || ok.disabled) return;
    ok.disabled = true;
    try { await action(Object.fromEntries(new FormData(form)),form); }
    catch (e) { status(e.message,true,error); }
    finally { ok.disabled = false; }
  };
  dialog.replaceChildren(form);
  dialog.showModal();
}
dialog.oncancel = e => { if (busy) e.preventDefault(); };
dialog.onclose = () => { if (!dialog.open) dialog.replaceChildren(); };

async function reviewFirefox(entry,mode,describe) {
  if (busy || dialog.open) return;
  const snapshot=state;
  try {
    const p=await call("nativePreview",{site:entry.site,revision:snapshot.revision,mode});
    const skip=()=>call("nativeApply",{token:p.token,choice:"skip"}).catch(()=>{});
    if (busy || dialog.open || state!==snapshot || list!=="assignments" ||
        (location.hash && location.hash!=="#rules")) return skip();
    const {title,controls,confirm,choice,cancel}=describe(p);
    const message = mode==="remove" ? "Firefox rule removed on this computer." :
      p.action==="same" ? "Already copied. No changes made." : "Assignment saved locally. Firefox kept its original rule.";
    let submitted=false;
    edit("firefox-review",title,controls,confirm,async()=>{
      if (submitted) throw Error("Close this dialog and review the current rule again.");
      submitted=true;
      await change("nativeApply",{token:p.token,choice},message);
    },mode==="remove"?"danger-fill":"primary",cancel);
    dialog.addEventListener("close",async()=>{
      if (!submitted) await skip();
      await refresh();
    },{once:true});
  } catch (e) {
    await refresh();
    status(e.message,true);
  }
}

function tabPreference(name,id,label,description) {
  return div("stack small",
    check(name,label,settings[name],{
      id,"aria-describedby":id+"-description",onchange:async e=>{
        const box=e.target;
        box.disabled=true;
        await save({[name]:box.checked});
        box.checked=settings[name];
        box.disabled=false;
      }
    }),
    el("p",{class:"note",id:id+"-description"},description));
}

function rules() {
  const assigning = list === "assignments";
  const switchList = (id,label) => button(label+" · "+settings[id].length, () => {
    list = id;
    filters = blankFilters();
    render();
  },id === list ? "selected" : "",{"aria-pressed":String(id === list)});

  const search = input("search",filters.search,{type:"search",placeholder:"Search host or container",required:false,"aria-label":"Search rules"});
  const filter = (key,label,options) => select(key,[["",label], ...options],filters[key],{"aria-label":label});
  const toolbar = div("filters",search,filter("mode","All match types",modes),
    filter("status","All states",[["on","Enabled"],["off","Disabled"]]),
    assigning ? filter("target","All containers",targets(settings)) : null);
  const table = div("table");
  const count = strong("");
  const selection = new Set();
  const modify = button("Edit selected",() => editMany(selection));
  const remove = button("Delete selected",() => deleteRules(selection),"danger");
  const bulk = div("row bulk",count,modify,remove);
  const update = () => {
    count.textContent = selection.size + " selected";
    remove.disabled = modify.disabled = !selection.size;
  };

  function show() {
    selection.clear();
    update();
    const rows = searchRules(settings,list,filters);
    if (!rows.length) {
      table.replaceChildren(div("empty",strong(settings[list].length ? "No rules match these filters" : "No rules yet"),
        note(settings[list].length ? "Change your search or filters." : "Add a hostname here without opening the site.")));
      return;
    }
    const all = el("input",{type:"checkbox","aria-label":"Select all visible rules"});
    const body = el("tbody");
    all.onchange = () => {
      selection.clear();
      if (all.checked) rows.forEach(r => selection.add(r.id));
      for (const box of body.querySelectorAll("input")) box.checked = all.checked;
      update();
    };
    for (const r of rows) {
      const box = el("input",{type:"checkbox","aria-label":"Select "+r.host});
      box.onchange = () => {
        if (box.checked) selection.add(r.id);
        else selection.delete(r.id);
        all.indeterminate = selection.size > 0 && selection.size < rows.length;
        all.checked = selection.size === rows.length;
        update();
      };
      const blocked = assigning && network(settings, r.target).blocked;
      const toggle = button(r.enabled ? "Enabled" : "Disabled", () =>
        save({[list]:patchRules(settings[list],new Set([r.id]),{enabled:!r.enabled})}),
        r.enabled ? "pill" : "pill muted",{"aria-pressed":String(r.enabled),title:"Toggle "+r.host});
      const cells = [box,div("host",strong(r.host),div("note",modeName(r.mode)))];
      if (assigning) cells.push(div(blocked ? "blocked" : "", nameOf(settings,r.target),blocked ? " · blocked" : ""));
      cells.push(toggle,row(button("Edit",()=>editRule(r)),button("Delete",()=>deleteRules(new Set([r.id])),"danger")));
      body.append(el("tr",{},cells.map(node => el("td",{},node))));
    }
    const headers = [all,"Hostname",...(assigning ? ["Destination"] : []),"State","Actions"];
    table.replaceChildren(el("table",{},el("thead",{},el("tr",{},headers.map(h=>el("th",{scope:"col"},h)))),body));
  }
  toolbar.oninput = e => {
    filters[e.target.name] = e.target.value;
    show();
  };
  show();
  return div("stack",
    heading("Site rules","Firefox assignments win, followed by inheritance, local assignments and No Container. Within each list, exact hosts win over matching domains.",
      button("Add rule",()=>editRule(),"primary",{id:"new-rule"})),
    tabPreference("keepOriginalTab","keep-original-tab","Keep original tab when switching containers",
      "Keep the page and its Back history. Turn off to close it once the new page opens. Downloads keep the original page either way."),
    tabPreference("keepEmptyDestinationTabs","keep-empty-destination-tabs","Keep empty destination tabs open",
      "Keep a blank destination after a download or blocked installation. Turn off to close unused background tabs. The active tab always stays open."),
    row(switchList("assignments","Assignments"),switchList("inheritance","Inheritance"),
      assigning && state.associations.length ? button("Firefox assignments · "+state.associations.length,
        ()=>$("#firefox-title").focus()) : null),
    note(assigning ? "Choose a named container or an explicit No Container exception." :
      "Keep the named source container for matching destinations, including links, redirects and typed addresses. Without a named source, the local assignment or No Container applies."),
    toolbar,bulk,table,assigning ? firefoxList(state,reviewFirefox,refresh) : null);
}

function editRule(old) {
  const assigning = list === "assignments";
  const choices = targets(settings);
  if (old && assigning && !choices.some(([id]) => id === old.target)) {
    choices.push([old.target,nameOf(settings,old.target)]);
  }
  const enabled = check("enabled","Enabled",old?.enabled ?? true);
  const host = input("host",old?.host,{placeholder:"example.com"});
  edit("rule-editor",(old ? "Edit " : "Add ") + (assigning ? "assignment" : "inheritance rule"),[
    field("Hostname",host),
    note("Enter a host only. Use exact matching for IP addresses and single-label hosts."),
    field("Match",ruleMode(host,old?.mode)),
    ...(assigning ? [field("Open in",select("target",[["","Choose a container"],...choices],old?.target,{required:true}))] : []),
    enabled
  ],"Save rule", fields => {
    const rule = {id:old?.id ?? crypto.randomUUID(),host:fields.host.trim(),mode:fields.mode,enabled:!!fields.enabled};
    if (assigning) rule.target = fields.target;
    return save({[list]:old ? settings[list].map(r=>r.id===old.id ? rule : r) : [...settings[list],rule]});
  });
}

function editMany(ids) {
  const keep = options => [["","Keep current"], ...options];
  const controls = [
    field("State",select("status",keep([["on","Enable"],["off","Disable"]]))),
    field("Match",select("mode",keep(modes)))];
  if (list === "assignments") controls.push(field("Open in",select("target",keep(targets(settings)))));
  edit("bulk-editor","Edit " + ids.size + " rules",controls,"Apply changes",fields => {
    const patch = {};
    if (fields.status) patch.enabled = fields.status === "on";
    if (fields.mode) patch.mode = fields.mode;
    if (fields.target) patch.target = fields.target;
    return save({[list]:patchRules(settings[list],ids,patch)});
  });
}

function deleteRules(ids) {
  const names = settings[list].filter(r=>ids.has(r.id)).map(r=>r.host).join(", ");
  edit("delete-rules","Delete " + ids.size + (ids.size === 1 ? " rule?" : " rules?"),
    [strong(names),note("These hosts may use another rule, a different proxy or Firefox’s normal network settings, including direct access. This cannot be undone.")],
    "Delete",()=>save({[list]:patchRules(settings[list],ids,null)}),"danger-fill");
}

function containers() {
  const panel = div("stack",heading("Containers","Firefox keeps each container’s cookies and site data separate. Editing its appearance keeps that data.",
    button("Create container",()=>identity(),"primary",{id:"new-container"})));
  for (const c of settings.containers) {
    const title = row(el("span",{class:"dot","data-color":c.color}),strong(nameOf(settings,c.id)));
    const details = div("stack small",title,note(profileOf(settings,c.profileId) + " · " + (c.limit ? "Limited" : "Unlimited")));
    const problem = network(settings,c.id).blocked;
    if (problem) details.append(div("blocked","Blocked · " + problem));
    const actions = c.missing ? div("blocked","Reassign affected rules in Site rules.") :
      row(button("Appearance",()=>identity(c)),button("Routing",()=>container(c),"",{"data-edit":""}),
          button("New tab",()=>open(c.id),"selected"));
    panel.append(el("section",{class:"card row spread","data-container":c.id},details,actions));
  }
  panel.append(note("No Container always uses Firefox’s network settings. An assignment can still direct a new navigation elsewhere."));
  return panel;
}

async function open(id) {
  try { await call("open",{id}); }
  catch(e) { status(e.message,true); }
}

async function identity(c) {
  const fallbackColors = ["blue","turquoise","green","yellow","orange","red","pink","purple"];
  const fallbackIcons = ["fingerprint","briefcase","dollar","cart","circle","gift","tree","chill","vacation","food","fruit","pet","fence"];
  const api = browser.contextualIdentities;
  const colors = await api.getSupportedColors?.().then(rows=>rows.map(r=>r.color)).catch(()=>null) ?? fallbackColors;
  const icons = await api.getSupportedIcons?.().then(rows=>rows.map(r=>r.icon)).catch(()=>null) ?? fallbackIcons;
  if (dialog.open) return;
  edit("identity-editor", c ? "Edit Firefox container" : "Create Firefox container",[
    field("Name",input("name",c?.name)),field("Tab color",select("color",choices(colors),c?.color)),
    field("Icon",select("icon",choices(icons),c?.icon)),
    note("Firefox stores the name, color and icon. Use Routing to configure its limit and network.")
  ],c ? "Save appearance" : "Create container", fields =>
    change("identity",{id:c?.id ?? null,...fields,name:fields.name.trim()}));
}

function container(c) {
  const options = [["","Firefox settings (may be direct)"],...settings.profiles.map(p=>[p.id,p.name])];
  if (c.profileId && !settings.profiles.some(p=>p.id === c.profileId)) options.push([c.profileId,"Missing profile · blocked"]);
  edit("container-editor","Routing for " + c.name,[
    check("limit","Limit to designated sites",c.limit),
    note("When limited, Reopen once is available only when site rules already select this container. Automatic routing is the same for limited and unlimited containers."),
    field("Network",select("profileId",options,c.profileId ?? "")),
    note("The selected profile handles this container’s page resources, regardless of site rules."),
    div("warning",proxyWarning)
  ],"Save routing",fields => {
    const profileId = fields.profileId || null;
    return save({containers:settings.containers.map(item => item.id === c.id ?
      {...item,limit:!!fields.limit,profileId} : item)},profileId === c.profileId ? saved : proxyWarning);
  });
}

function profiles() {
  const panel = div("stack",heading("Proxy profiles",
    "Reuse a single profile to share an account. Clone it for a separate account, even at the same endpoint.",
    button("Add profile",()=>profile(),"primary",{id:"new-profile"})));
  panel.append(div("warning","Proxy credentials are stored locally without extra encryption. Anyone who can read the extension’s stored data may be able to read them."));
  panel.append(note("Downloads without a tab keep their named container’s network settings. With No Container, assignments select the proxy and cookies stay in the default store."));
  if (!settings.profiles.length) panel.append(div("empty",strong("No profiles yet"),note("Add a proxy here, then select it under Containers → Routing.")));
  for (const p of settings.profiles) {
    const links = users(settings,p.id);
    const problem = network({...settings,containers:[{id:"check",profileId:p.id}]},"check").blocked;
    panel.append(el("section",{class:"card stack","data-profile":p.id},
      div("row spread",strong(p.name),row(
        button("Edit",()=>profile(p)),button("Clone",()=>profile(p,true)),button("Delete",()=>deleteProfile(p),"danger"))),
      div("detail",p.type.toUpperCase()+" · "+p.host+":"+p.port+" · "+(p.auth === "none" ? "No authentication" : p.auth === "user" ? "User ID" : "Username and password")),
      problem ? div("blocked","Blocked · " + problem) : null,
      note(links.length ? "Used by " + links.join(", ") : "No containers use this profile.")));
  }
  return panel;
}

function profile(p,clone=false) {
  const old = clone ? null : p;
  const links = old ? users(settings,old.id) : [];
  const type = select("type",[["http","HTTP"],["https","HTTPS"],["socks4","SOCKS4a"],["socks5","SOCKS5"]],p?.type);
  const auth = select("auth",[]);
  const info = note("");
  const credentials = div("stack");
  const controls = [];
  if (links.length) controls.push(div("warning","Changes affect " + links.join(", ") + ". " + proxyWarning));
  controls.push(field("Profile name",input("name",clone ? p.name+" copy" : p?.name)),
    div("grid",field("Protocol",type),field("Port",input("port",p?.port,{type:"number",min:1,max:65535}))),
    field("Proxy host",input("host",p?.host,{placeholder:"proxy.example.com"})),
    note("Destination DNS must run on the proxy. Use a host or IP address without credentials or a port."),
    field("Authentication",auth), info, credentials,
    note("Credentials stay in this Firefox profile without extra encryption. They are excluded from export."));
  const refreshAuth = () => {
    credentials.replaceChildren();
    info.textContent = type.value === "socks4" ? "SOCKS4a requires remote DNS and only supports a user ID, without a password." :
      type.value === "http" ? "HTTP sends proxy traffic without TLS to the proxy." :
      type.value === "socks5" ? "SOCKS5 does not encrypt credentials in transit." : "HTTPS requires a trusted proxy certificate.";
    if (auth.value === "none") return;
    if (type.value === "http" || type.value === "https") {
      credentials.append(div("warning","Basic credentials are sent immediately to this proxy. HTTP sends them in clear text. Use printable ASCII and no colon in the username. Account isolation is experimental. Use test credentials only."));
    }
    const keep = old && auth.value === old.auth && type.value === old.type;
    if (keep && !credentialNeeded(old)) {
      credentials.append(note("Leave all credential fields empty to keep this profile’s saved login. Enter fresh credentials when changing the endpoint."));
    }
    credentials.append(field(auth.value === "user" ? "User ID" : "Username",
      input("username","",{required:!keep,type:"password",autocomplete:"new-password"})));
    if (auth.value === "password") credentials.append(field("Password",input("password","",{required:!keep,type:"password",autocomplete:"new-password"})));
  };
  const refreshProtocol = () => {
    auth.replaceChildren(el("option",{value:"none"},"None"),type.value === "socks4" ?
      el("option",{value:"user"},"User ID") : el("option",{value:"password"},"Username and password"));
    if (p && type.value === p.type) auth.value = p.auth;
    refreshAuth();
  };
  type.onchange = refreshProtocol;
  auth.onchange = refreshAuth;
  refreshProtocol();
  edit("profile-editor",clone ? "Clone profile" : p ? "Edit profile" : "Add proxy profile",controls,"Save profile", fields => {
    const item = profileFromFields(old,fields,old?.id ?? crypto.randomUUID());
    if (settings.profiles.some(x=>x.id !== item.id && x.name.toLowerCase() === item.name.toLowerCase())) {
      throw new Error("Choose a unique profile name.");
    }
    const profiles = old ? settings.profiles.map(x=>x.id === old.id ? item : x) : [...settings.profiles,item];
    return save({profiles}, links.length ? proxyWarning : saved);
  });
}

function deleteProfile(p) {
  const links = users(settings,p.id);
  edit("delete-profile","Delete " + p.name + "?",[
    div("warning",links.length ? "The following containers will be blocked until you repair their routing. " + links.join(", ") : "No containers use this profile."),
    note("Any credentials stored in this profile will be deleted. " + proxyWarning)
  ],"Delete profile",()=>save({profiles:settings.profiles.filter(item=>item.id !== p.id)}),"danger-fill");
}

function tester() {
  const source = select("sourceId", [["","Unknown source"],...targets(settings)],DEFAULT);
  const output = el("section",{id:"results","aria-live":"polite"});
  const form = el("form",{id:"tester",class:"card stack",autocomplete:"off"},
    field("Destination URL",input("url","",{placeholder:"https://shop.example.org"})),
    div("grid",field("Source container",source),
      field("Reopen once",select("manual",[["","Automatic route"],...named(settings)]))),
    row(submit("Test route")));
  let generation = 0;
  form.oninput = () => { generation++; output.replaceChildren(); };
  form.onsubmit = async e => {
    e.preventDefault();
    const id = ++generation;
    const input = Object.fromEntries(new FormData(form));
    input.sourceId ||= null;
    if (!input.manual) delete input.manual;
    try {
      const decision = await call("test",{input});
      if (id === generation) output.replaceChildren(result(settings,decision));
    } catch (e) { if (id === generation) output.replaceChildren(div("warning",e.message)); }
  };
  return div("stack",heading("Rule tester","Check a route offline. The extension makes no network requests or DNS lookups for this test."),form,output);
}

async function download(recovery=false) {
  try {
    const {backup} = await call(recovery?"exportRecovery":"export");
    const file = new Blob([JSON.stringify(backup,null,2)],{type:"application/json"});
    const url = URL.createObjectURL(file);
    el("a",{href:url,download:recovery?"before-sync.json":"container-settings.json"}).click();
    setTimeout(()=>URL.revokeObjectURL(url),60000);
  } catch(e) { status(e.message,true); }
}

function backup() {
  const area = div("stack");
  const file = el("input",{type:"file",accept:".json,application/json"});
  file.onchange = async () => {
    area.replaceChildren();
    const selected = file.files[0];
    if (!selected) return;
    try {
      let raw;
      try { raw = JSON.parse(await selected.text()); }
      catch { throw new Error("Choose a readable JSON backup."); }
      const {backup,changes} = await call("preview",{backup:raw});
      if (selected !== file.files[0]) return;
      const mappings = backup.containers.map(c => [
        c.id, select("mapping",[["","Choose a destination"],["create","Create a Firefox container"],...named(settings)],"",{required:true})]);
      const form = el("form",{class:"card stack",id:"restore"},
        el("h2",{},"Review changes"),
        el("ul",{},changes.map(change=>el("li",{},change))),
        el("details",{},el("summary",{},"Inspect incoming settings"),el("pre",{},JSON.stringify(backup,null,2))),
        note("Explicitly map every imported container. Names or local IDs can coincide across Firefox profiles."),
        ...mappings.map(([,control],i)=>field(backup.containers[i].name + " · " + backup.containers[i].id,control)),
        div("warning","Restoring replaces this extension’s rules and profiles. Authenticated profiles will stay blocked until you enter fresh credentials. " + proxyWarning),
        check("confirm","I reviewed these changes and want to replace the current settings.",false,{required:true}),
        row(submit("Restore settings","danger-fill")));
      form.onsubmit = e => {
        e.preventDefault();
        const mapping = Object.fromEntries(mappings.map(([id,control])=>[id,control.value]));
        const existing = Object.values(mapping).filter(id=>id !== "create");
        if (new Set(existing).size !== existing.length) {
          status("Map each container to a different Firefox container.",true);
          return;
        }
        change("restore",{backup,mapping},"Restore complete. Enter any required credentials. " + proxyWarning);
      };
      area.replaceChildren(form);
    } catch (e) { if (selected === file.files[0]) area.replaceChildren(div("warning",e.message)); }
  };
  return div("stack",heading("Backup & restore","Transfer settings manually. Restoring a backup never enables Firefox Sync."),
    div("card stack",el("h2",{},"Export settings"),
      note("JSON includes rules, routing, proxy endpoints and authentication requirements. Proxy usernames and passwords are omitted."),
      row(button("Export JSON",()=>download(),"primary",{id:"export-settings"}),
        state.sync?.recovery?button("Export pre-sync copy",()=>download(true),"",{id:"export-recovery"}):null)),
    div("card stack",el("h2",{},"Restore a backup"),note("Preview changes and choose container mappings before importing."),
      field("Choose JSON file",file)),area);
}

if (browser.extension?.inIncognitoContext) {
  document.body.replaceChildren("Private windows are excluded.");
} else {
  window.addEventListener("hashchange",()=>{
    if (dialog.open) dialog.close();
    if (state) { status(); render(); }
  });
  window.addEventListener("focus",refresh);
  browser.contextualIdentities.onSiteAssociationChanged?.addListener(()=>setTimeout(refresh,100));
  browser.storage.onChanged.addListener((changes,area)=>{
    if (area==="sync" || (area==="local" && (changes.settings || changes.syncState))) setTimeout(refresh,100);
  });
  refresh();
}
