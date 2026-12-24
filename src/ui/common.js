import {modes, nameOf, profileOf, routeDetails} from "./model.js";
import {defaultRuleMode,hostOf} from "../routing.js";

export const $ = selector => document.querySelector(selector);
export function el(tag, attrs, ...children) {
  const node = document.createElement(tag);
  for (const [k,v] of Object.entries(attrs ?? {})) {
    if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
    else if (k === "class") node.className = v;
    else if (k.startsWith("aria-") || k.startsWith("data-")) node.setAttribute(k, v);
    else if (v !== undefined) node[k] = v;
  }
  node.append(...children.flat().filter(c => c != null));
  return node;
}
export const div = (cls,...content) => el("div", {class:cls}, ...content);
export const row = (...content) => div("row", ...content);
export const strong = text => el("strong", {}, text);
export const note = text => el("p", {class:"note"}, text);
export const button = (label, onclick, cls="", attrs={}) =>
  el("button", {type:"button", class:cls, onclick, ...attrs}, label);
export const field = (label, control) => el("label", {}, label, control);
export const input = (name, value="", attrs={}) =>
  el("input", {type:"text", name, value, required:true, autocomplete:"off", spellcheck:false, ...attrs});
export const check = (name, label, checked=false, attrs={}) =>
  el("label", {class:"check"}, el("input",{type:"checkbox",name,checked,...attrs}), label);
export const select = (name, options, value, attrs={}) => {
  const node = el("select", {name,...attrs}, options.map(([key, text]) => el("option", {value:key}, text)));
  if (value !== undefined) node.value = value;
  return node;
};

export function ruleMode(host, saved, assignment=true) {
  function initial() {
    const raw=host.value.trim();
    if (assignment && /^https?:\/\//i.test(raw)) {
      try { return defaultRuleMode(hostOf(raw)); }
      catch { return "domain"; }
    }
    return defaultRuleMode(raw);
  }
  const mode = select("mode",modes,saved ?? initial(),{"aria-label":"Match type"});
  if (saved === undefined) {
    // Follow the hostname only until the user chooses the scope explicitly.
    const update = () => { mode.value = initial(); };
    host.addEventListener("input",update);
    mode.addEventListener("input",()=>host.removeEventListener("input",update),{once:true});
  }
  return mode;
}

export async function call(op, payload={}) {
  let response;
  try { response = await browser.runtime.sendMessage({op, ...payload}); }
  catch { throw new Error("Background unavailable. Reopen this page and try again."); }
  if (!response) throw new Error("No response from the extension. Check its permissions.");
  if (response.error) throw new Error(response.error);
  return response;
}
export function status(text="", warning=false, node=$("#status")) {
  node.hidden = !text;
  node.className = warning ? "warning" : "notice";
  node.textContent = text;
}

export function result(s, decision, full=true) {
  const {routes, allowed} = decision;
  return div("stack",
    routes.map(r => div("route",
      strong(nameOf(s,r.target)),
      div("detail","Network · " + profileOf(s, r.profileId)),
      ...routeDetails(s,r,decision.matches).map(text => div("note",text)),
      r.blocked ? div("blocked", "Blocked · " + r.blocked) : null)),
    full ? note("Reopen once allowed in " + (allowed.map(id => nameOf(s,id)).join(", ") || "no named containers") + ".") : null);
}
