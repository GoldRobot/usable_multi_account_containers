import {canExpand,DEFAULT} from "../routing.js";
import {network} from "../network.js";
import {el,div,row,strong,note,button,call,result,select,field} from "./common.js";
import {comparison,modeName,firefoxScope,destination,profileOf} from "./model.js";

export function removal(settings,entry,p) {
  const name = destination(settings,p.target);
  const controls = [strong(entry.site), note("Firefox · " + firefoxScope(entry) + " → " + name)];
  const route = p.after.routes[0];
  controls.push(div("warning","Remove this Firefox assignment on this computer only. UMAC rules stay saved. A backup cannot restore the Firefox original."));
  if (!p.hasCopy) controls.push(strong("No enabled UMAC copy for this host and container."));
  if (p.narrower) controls.push(strong("Your exact copy does not cover subdomains."));
  controls.push(strong("Opening from No Container before removal"), result(settings,p.before,false),
    strong("Opening from No Container after removal"), result(settings,p.after,false));
  if (route.native) controls.push(note("The Firefox assignment for " + route.native.site + " still takes priority."));
  else if (route.inheritance) controls.push(note("In a named container, inheritance keeps this site in that container."));
  if (entry.includeSubdomains) controls.push(note("Descendants will follow the remaining rules. Check any exceptions separately."));
  return {title:"Remove Firefox rule?",controls,confirm:"Remove rule",cancel:"Cancel"};
}

export function conflicts(settings,items,bulk) {
  const pending=items.filter(p=>p.action==="replace" || p.action==="enable");
  if (!pending.length) return null;
  const replace=p=>p.old.enabled ? "Replace" : "Replace and enable";
  const controls=p=>[
    strong(p.site+" · "+modeName(p.mode)),
    note("Current UMAC assignment → "+destination(settings,p.old.target)+(p.old.enabled?" · Enabled":" · Disabled")),
    note("Copy from Firefox → "+destination(settings,p.target)+" · Enabled")
  ];
  const [first]=pending;
  if (!bulk) return {title:"Replace this UMAC assignment?",controls:controls(first),
    confirm:replace(first),cancel:"Skip",replacements:()=>[first.site]};
  const choices=pending.map(p=>select("choice",[["skip","Skip"],["replace",replace(p)]],"skip",{"data-conflict":p.site}));
  return {title:"Review assignment conflicts",confirm:"Apply choices",cancel:"Cancel",
    controls:[
      note("New assignments to add with these choices · "+items.filter(p=>p.action==="add").length),
      ...pending.map((p,i)=>div("card stack small",controls(p),field("Action for "+p.site,choices[i])))
    ],
    replacements:()=>choices.filter(c=>c.value==="replace").map(c=>c.dataset.conflict)};
}

export function importSummary({report:r}) {
  const counts=[r.added+" added",r.replaced+" replaced",r.unchanged+" unchanged",r.skipped+" skipped"];
  return "Local assignments · "+counts.join(", ")+". "+r.details.join(" ");
}

// Only identical enabled keys disable an action. Color always comes from the Rule Tester.
export function firefoxRows({settings,sync,revision},review,refresh) {
  const checks = [];
  const linked=new Set(Object.values(sync.mapping ?? {}));
  const copied=new Map(settings.assignments.filter(r=>r.enabled).map(r=>[r.mode+":"+r.host,r.target]));
  function render({entry,host,invalid,target},box) {
    const {site}=entry;
    const container=settings.containers.find(c=>c.id===target && !c.missing);
    const label=strong("Checking…");
    const detail=div("stack small");
    const notices=div("stack small");
    const actions=div("stack small");
    const card=el("tr",{"data-firefox-site":site},
      el("td",{},box),
      el("td",{},div("host stack small",strong(site),note("Firefox · "+firefoxScope(entry)),detail)),
      el("td",{},destination(settings,target),notices),
      el("td",{},label),el("td",{},actions));
    const action=(title,mode,cls="")=>{
      const same=copied.get(mode+":"+host)===target;
      const disabled=sync.readOnly || invalid || !container || same || (mode==="domain" && !canExpand(host));
      actions.append(button(title,()=>review([site],mode),cls,{disabled}));
      if (same) actions.append(note(modeName(mode)+" · Already copied"));
    };
    action("Import as subdomain rule","domain");
    action("Import as exact rule","exact");
    action("Remove rule","remove","danger");
    if (invalid) {
      label.textContent="Invalid hostname";
      detail.append(note("This Firefox entry cannot be checked or imported."));
      return card;
    }
    if (!container) notices.append(note("Firefox container unavailable. Refresh after repairing the container."));
    else {
      const {blocked}=network(settings,target);
      notices.append(note("Network · "+profileOf(settings,container.profileId)));
      if (blocked) notices.append(div("blocked","Blocked · "+blocked));
      if (sync.enabled) notices.append(note(linked.has(target) ? "Copies join Firefox Sync." :
        "Copying also links this container to Firefox Sync. Proxy connection details stay local."));
    }
    if (!canExpand(host)) notices.append(note("IP addresses and single-label hosts require an exact rule."));
    else if (!entry.includeSubdomains) notices.append(note("A subdomain copy also covers all subdomains."));
    checks.push({card,label,detail,input:{url:"https://"+host+"/",sourceId:DEFAULT}});
    return card;
  }

  let generation=0;
  async function check(panel) {
    if (!checks.length) return;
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
          if (panel.isConnected) check(panel);
        })));
      }
    }
  }
  return {render,check};
}
