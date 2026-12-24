import {canExpand,normalizeHost,DEFAULT} from "../routing.js";
import {network} from "../network.js";
import {el,div,row,strong,note,button,call,result} from "./common.js";
import {comparison,modeName,firefoxScope,destination,profileOf} from "./model.js";

function reviewText(settings,entry,p) {
  const name = destination(settings,p.target);
  const controls = [strong(entry.site), note("Firefox · " + firefoxScope(entry) + " → " + name)];
  if (p.action === "remove") {
    const route = p.after.routes[0];
    controls.push(div("warning","Remove this Firefox assignment on this computer only. UMAC rules stay saved. A backup cannot restore the Firefox original."));
    if (!p.hasCopy) controls.push(strong("No enabled UMAC copy for this host and container."));
    if (p.narrower) controls.push(strong("Your exact copy does not cover subdomains."));
    controls.push(strong("Opening from No Container after removal"), result(settings,p.after,false));
    if (route.native) controls.push(note("The Firefox assignment for " + route.native.site + " still takes priority."));
    else if (route.inheritance) controls.push(note("In a named container, inheritance keeps this site in that container."));
    if (entry.includeSubdomains) controls.push(note("This also removes Firefox coverage for subdomains. Test individual subdomains separately."));
    return {title:"Remove Firefox rule?",controls,confirm:"Remove rule",choice:"remove",cancel:"Cancel"};
  }
  const replace = ["replace","enable"].includes(p.action);
  if (p.old) controls.push(note("Current UMAC assignment · " + modeName(p.old.mode) + " → " +
    destination(settings,p.old.target) + (p.old.enabled ? " · Enabled" : " · Disabled")));
  const profile = settings.containers.find(c=>c.id===p.target).profileId;
  const {blocked} = network(settings,p.target);
  controls.push(strong("UMAC · " + modeName(p.mode) + " → " + name),
    note("Network · " + profileOf(settings,profile)),
    note("Firefox keeps its original assignment and priority. Inheritance rules stay unchanged."));
  if (blocked) controls.push(div("blocked","Blocked · " + blocked));
  if (p.mode === "domain" && !entry.includeSubdomains)
    controls.push(div("warning","This copy also covers subdomains of " + p.host + "."));
  if (p.willSync) controls.push(div("warning","This rule will join Firefox Sync. Delivery depends on Firefox." +
    (p.willLink ? " This also links " + name + " to sync. Its proxy connection details stay local." : "")));
  const confirm = {add:"Import",same:"Done",replace:"Replace",enable:"Replace and enable"}[p.action];
  return {title:replace ? "Replace this UMAC assignment?" : p.action==="same" ? "Already copied" : "Import Firefox rule?",
    controls,confirm,choice:replace ? "replace" : "confirm",cancel:replace ? "Skip" : "Cancel"};
}

export function firefoxList(state,review,refresh) {
  const {settings,revision,associations} = state;
  if (!associations.length) return null;
  const panel = el("section",{class:"stack small","aria-labelledby":"firefox-title"},
    el("h2",{id:"firefox-title",tabIndex:-1},"Firefox assignments · " + associations.length),
    note("Firefox takes priority. Green means a saved UMAC rule matches this hostname, even if disabled or assigned elsewhere. Yellow means no UMAC match."));
  const checks = [];
  for (const entry of associations) {
    const {site,cookieStoreId} = entry;
    const label = strong("Checking…");
    const detail = div("stack small");
    const card = el("article",{class:"card stack small","data-firefox-site":site},
      div("row spread",strong(site),label),
      div("detail","Firefox · " + firefoxScope(entry) + " → " + destination(settings,cookieStoreId)),detail);
    panel.append(card);
    let host;
    try { host=normalizeHost(site); }
    catch {
      label.textContent="Invalid hostname";
      detail.append(note("This Firefox entry cannot be checked or imported."));
      continue;
    }
    const available=settings.containers.some(c=>c.id===cookieStoreId && !c.missing);
    const action=(title,mode,cls="")=>button(title,()=>review(entry,mode,p=>reviewText(settings,entry,p)),cls,
      {disabled:state.sync.readOnly || !available || (mode==="domain" && !canExpand(host))});
    card.append(row(action("Import as subdomain rule","domain"),action("Import as exact rule","exact"),
      action("Remove rule","remove","danger")));
    if (!available) card.append(note("Firefox container unavailable. Refresh the list after repairing the container."));
    if (!canExpand(host)) card.append(note("IP addresses and single-label hosts require an exact rule."));
    checks.push({card,label,detail,input:{url:"https://"+host+"/",sourceId:DEFAULT}});
  }

  let generation=0;
  async function check() {
    const id=++generation;
    for (const {card,label,detail} of checks) {
      delete card.dataset.match;
      label.textContent="Checking…";
      detail.replaceChildren();
    }
    try {
      const response=await call("test",{inputs:checks.map(c=>c.input),revision});
      if (id!==generation || !panel.isConnected) return;
      if (response.revision!==revision || response.results.length!==checks.length)
        throw Error("The list changed. Check again.");
      response.results.forEach(({matches,routes},i)=>{
        const {present,lines}=comparison(settings,matches,routes[0]);
        const {card,label,detail}=checks[i];
        card.dataset.match=present?"yes":"no";
        label.textContent=present?"In UMAC":"No UMAC match";
        detail.replaceChildren(...lines.map(note));
      });
    } catch (e) {
      if (id!==generation || !panel.isConnected) return;
      for (const {card,label,detail} of checks) {
        delete card.dataset.match;
        label.textContent="Unable to check";
        detail.replaceChildren(row(note(e.message),button("Retry",async()=>{
          await refresh();
          if (panel.isConnected) check();
        })));
      }
    }
  }
  if (checks.length) check();
  return panel;
}
