import {assignmentDraft} from "../domain-rules.js";
import {el, div, note, strong, button, call} from "./common.js";
import {destination, profileOf, modeName, firefoxScope} from "./model.js";

// Keep the input native so editing, selection and screen readers use the original text.
export function assignmentPreview(settings, input, mode, editing=false) {
  const box=el("div",{id:"assignment-preview","aria-live":"polite","aria-atomic":"true"});
  input.setAttribute("aria-describedby",box.id);
  function paint() {
    box.replaceChildren();
    box.hidden=!input.value.trim();
    input.setCustomValidity("");
    if (box.hidden) return;
    try {
      const {host,prefix,suffix}=assignmentDraft(settings,input.value.trim(),mode.value,editing);
      const message="Will save "+host+(mode.value==="domain"?" and all its subdomains.":" only.");
      box.className=prefix?"shorter":"note";
      if (prefix) {
        box.append(el("div",{"aria-hidden":"true",dir:"ltr"},el("s",{},prefix),strong(host),
          suffix?el("s",{},suffix):null),note(message));
      } else box.textContent=message;
    } catch (e) {
      input.setCustomValidity(e.message);
      box.className="blocked";
      box.textContent=e.message;
    }
  }
  input.addEventListener("input",paint);
  mode.addEventListener("input",paint);
  paint();
  return box;
}

function routeText(settings,r) {
  const owner=r.native?"Firefox":r.rule?.mode==="exact"?"Exact host":r.rule?"Domain":"Unassigned";
  const network=r.blocked?"Blocked · "+r.blocked:profileOf(settings,r.profileId);
  return owner+" → "+destination(settings,r.target)+" · "+network;
}

// Native rows never join the UMAC checkbox selection. Each choice opens the
// existing single-site removal confirmation with a fresh before/after comparison.
function firefoxSection(settings,items,review) {
  const section=div("stack small",strong("Firefox · "+items.length),
    note("Review one removal at a time on this computer. Firefox rules take priority over UMAC and inheritance."));
  for (const item of items) {
    const {host,site,target,parent,local}=item;
    section.append(div("cleanup-item",div("row spread",strong(host),
      button("Review removal…",e=>review(site,e.currentTarget),"",{"data-native-review":site,"aria-label":"Review removal of "+host+" from Firefox"})),
    note(firefoxScope(item)+" → "+destination(settings,target)),
    parent?div("detail","Covered by Firefox · ",strong(parent)," and its subdomains"):null,
    local?div("detail","Also covered by UMAC · ",strong(local.host)," · "+modeName(local.mode)):null,
    local && !parent ? note("Same destination at this hostname. Removing Firefox priority can change the route.") : null,
    local && item.includeSubdomains ? note("The UMAC comparison covers this hostname only. Check subdomains separately.") : null));
  }
  return section;
}

function localItem(settings,item,box,parent,routes) {
  const {action,host,target,reason,conflict}=item;
  const name=destination(settings,target);
  const card=div("cleanup-item");
  if (action) card.dataset.action=action;
  if (reason) {
    card.append(strong(host+" → "+name),
      note("Skip · "+reason+(conflict?" · "+destination(settings,conflict):"")));
  } else {
    const rename=action==="rename";
    const title=rename?el("span",{class:"shorter"},el("s",{},"www."),strong(item.parent)):strong(host);
    const label=rename?"Rename to ":action==="remove"?"Remove · covered by ":"Covered by ";
    card.append(el("label",{class:"check"},box,title),
      div("detail",label,parent," → ",name),routes);
  }
  return card;
}

// The same host can be present in both groups. Follow a surviving row by identity,
// preferring the next one and then the preceding one if the end was removed.
export function reviewPosition(list, current) {
  const controls = panel => [...panel.querySelectorAll("[data-umac-review],[data-native-review]")];
  const key = node => node.dataset.umacReview !== undefined ?
    "umac:"+node.dataset.umacReview : "firefox:"+node.dataset.nativeReview;
  const nodes=controls(list);
  const index=nodes.indexOf(current);
  const order=[...nodes.slice(index),...nodes.slice(0,index).reverse()].map(key);
  const offset=current.getBoundingClientRect().top-list.getBoundingClientRect().top;
  return panel=>{
    const remaining=new Map(controls(panel).map(node=>[key(node),node]));
    const next=remaining.get(order.find(id=>remaining.has(id))) ?? remaining.values().next().value;
    if (!next) return;
    const rect=next.getBoundingClientRect();
    const top=Math.max(0,Math.min(offset,panel.clientHeight-rect.height));
    panel.scrollTop+=rect.top-panel.getBoundingClientRect().top-top;
    next.focus({preventScroll:true});
    next.scrollIntoView({block:"nearest"});
  };
}

// Recompute the final surviving parent when a selection also removes a parent.
// Keep the checkboxes in place during replies so focus and keyboard input survive.
export function cleanupReview(state,visible,items,kind,firefox,reviewSite,onError) {
  const {revision,settings}=state;
  const www=kind==="www";
  const list=div("cleanup-list stack small");
  const controls=div("stack small",list);
  const rows=new Map();
  let generation=0,token;
  const all=www?el("input",{type:"checkbox",id:"www-all"}):null;
  if (items.length) {
    list.append(strong("UMAC · "+items.length),
      www?div("warning","Renaming extends coverage to the parent and its other subdomains. This can change their container and proxy."):
        note("Selected sites will follow their remaining parent, including future edits."),
      note("Route previews start in No Container."),
      ...(state.sync.enabled?[div("warning","Firefox Sync will share the selected UMAC changes.")]:[]));
    if (all) list.append(el("label",{class:"check"},all,"Select all eligible rules"));
  }
  for (const item of items) {
    if (item.action==="skip") {
      list.append(localItem(settings,item));
      continue;
    }
    const box=el("input",{type:"checkbox","data-child":item.host});
    if (!www) box.dataset.umacReview=item.id;
    const parent=el("span",{"data-parent":item.parent},item.parent);
    const routes=div("stack small");
    list.append(localItem(settings,item,box,parent,routes));
    rows.set(item.id,{box,parent,routes});
  }
  if (all) all.disabled=!rows.size;
  if (firefox.length) {
    if (rows.size) list.append(note("Clear the UMAC selection to review a Firefox removal."));
    list.append(firefoxSection(settings,firefox,reviewSite));
  }
  function bind(form) {
    const submit=form.querySelector("[type=submit]");
    const status=form.querySelector("#edit-error");
    submit.disabled=true;
    submit.hidden=!rows.size;
    list.onchange=async event=>{
      if (event.target===all) for (const row of rows.values()) row.box.checked=all.checked;
      const seq=++generation;
      const selected=[...rows].filter(([,r])=>r.box.checked).map(([id])=>id);
      if (all) {
        all.checked=selected.length===rows.size;
        all.indeterminate=!!selected.length && !all.checked;
      }
      for (const btn of list.querySelectorAll("[data-native-review]")) btn.disabled=!!selected.length;
      token=null;
      submit.disabled=true;
      submit.textContent=(www?"Apply selected (":"Remove selected (")+selected.length+")";
      status.hidden=true;
      for (const row of rows.values()) row.routes.replaceChildren();
      try {
        const response=await call("cleanupPreview",{revision,kind,visible,selected});
        if (seq!==generation || !form.isConnected || form.inert) return;
        for (const item of response.items) {
          if (item.action==="skip") continue;
          const {parent,routes}=rows.get(item.id);
          parent.textContent=parent.dataset.parent=item.parent;
          if (!item.before) continue;
          if (item.action==="rename") routes.append(strong("At "+item.parent));
          routes.append(note("Before · "+routeText(settings,item.before)),
            note("After · "+routeText(settings,item.after)));
          if (item.before.inheritance && !item.before.native)
            routes.append(note("From a named container, inheritance keeps that container in both cases."));
        }
        token=response.token;
        submit.disabled=!token;
      } catch (e) {
        if (seq!==generation || !form.isConnected || form.inert) return;
        if (onError) return onError(e);
        status.hidden=false;
        status.textContent=e.message;
      }
    };
  }
  return {controls,list,bind,take(){
    if (!token) throw Error("Review your selection again.");
    const result=token;
    token=null;
    return result;
  }};
}
