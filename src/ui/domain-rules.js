import {assignmentDraft} from "../domain-rules.js";
import {el, div, note, strong, call} from "./common.js";
import {destination, profileOf} from "./model.js";

// Keep the input native so editing, selection and screen readers use the original text.
export function assignmentPreview(settings, input, mode) {
  const box=el("div",{id:"assignment-preview","aria-live":"polite","aria-atomic":"true"});
  input.setAttribute("aria-describedby",box.id);
  function paint() {
    box.replaceChildren();
    box.hidden=!input.value.trim();
    input.setCustomValidity("");
    if (box.hidden) return;
    try {
      const {host,stripped}=assignmentDraft(settings,input.value.trim(),mode.value);
      box.className=stripped?"shorter":"note";
      if (stripped) {
        box.append(el("div",{"aria-hidden":"true"},el("s",{},"www."),strong(host)),
          note("Will save "+host+" and all its subdomains."));
      } else {
        box.textContent="Will save "+host+(mode.value==="domain"?" and all its subdomains.":" only.");
      }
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
  const owner=r.native?"Firefox":r.rule?.mode==="exact"?"Exact host":"Domain";
  const network=r.blocked?"Blocked · "+r.blocked:profileOf(settings,r.profileId);
  return owner+" → "+destination(settings,r.target)+" · "+network;
}

// Recompute the final surviving parent when a selection also removes a parent.
// Keep the checkboxes in place during replies so focus and keyboard input survive.
export function cleanupReview(state,visible,items) {
  const {revision,settings}=state;
  const list=div("cleanup-list");
  const controls=div("stack small",
    note("Selected sites will follow their remaining parent, including future edits. Routes below start in No Container."),
    state.sync.enabled?div("warning","Firefox Sync will share these removals."):null,list);
  const rows=new Map();
  let generation=0,token;
  for (const item of items) {
    const box=el("input",{type:"checkbox","data-child":item.host});
    const parent=el("span",{"data-parent":item.parent},item.parent);
    const routes=div("stack small");
    const row=div("cleanup-item",el("label",{class:"check"},box,strong(item.host)),
      div("detail","Covered by ",parent," → ",destination(settings,item.target)),routes);
    rows.set(item.id,{box,parent,routes});
    list.append(row);
  }
  function bind(form) {
    const submit=form.querySelector("[type=submit]");
    const status=form.querySelector("#edit-error");
    submit.disabled=true;
    list.onchange=async()=>{
      const seq=++generation;
      const selected=[...rows].filter(([,r])=>r.box.checked).map(([id])=>id);
      token=null;
      submit.disabled=true;
      submit.textContent="Remove selected ("+selected.length+")";
      status.hidden=true;
      for (const row of rows.values()) row.routes.replaceChildren();
      try {
        const response=await call("cleanupPreview",{revision,visible,selected});
        if (seq!==generation || !form.isConnected) return;
        for (const item of response.items) {
          const {parent,routes}=rows.get(item.id);
          parent.textContent=parent.dataset.parent=item.parent;
          if (!item.before) continue;
          routes.append(note("Before · "+routeText(settings,item.before)),
            note("After · "+routeText(settings,item.after)));
          if (item.before.inheritance && !item.before.native)
            routes.append(note("From a named container, inheritance keeps that container in both cases."));
        }
        token=response.token;
        submit.disabled=!token;
      } catch (e) {
        if (seq!==generation) return;
        status.hidden=false;
        status.textContent=e.message;
      }
    };
  }
  return {controls,bind,take(){
    if (!token) throw Error("Review your selection again.");
    const result=token;
    token=null;
    return result;
  }};
}
