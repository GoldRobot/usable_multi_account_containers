// Display logic only. Decisions, including previews, come from the background.
import {normalizeHost} from "../routing.js";
export const DEFAULT = "firefox-default";
export const modes = [["exact", "Exact host"], ["domain", "Domain and subdomains"]];
export const modeName = id => modes.find(([v]) => v === id)?.[1];
export const active = s => s.containers.filter(c => !c.missing);
export const named = s => active(s).map(c => [c.id, c.name]);
export const targets = s => [...named(s), [DEFAULT, "No Container"]];
export const nameOf = (s, id) => {
  if (id === DEFAULT) return "No Container";
  const c = s.containers.find(row => row.id === id);
  return c && !c.missing ? c.name : "Missing container" + (c ? " · " + c.name : "");
};
export const profileOf = (s, id) => id == null ? "Firefox settings (may be direct)" :
  s.profiles.find(p => p.id === id)?.name ?? "Missing proxy · blocked";
export const users = (s, id) => s.containers.filter(c => c.profileId === id).map(c => nameOf(s, c.id));
export const credentialNeeded = p => p.auth !== "none" && (!p.username || (p.auth === "password" && !p.password));

export const firefoxScope = a => modeName(a.includeSubdomains ? "domain" : "exact");
export function destination(s, id) {
  const name = nameOf(s,id);
  return s.containers.some(c => c.id !== id && c.name === name) ? name + " (" + id + ")" : name;
}

// Color and explanation both come from the offline tester's saved matches.
// In particular, the active Firefox route cannot make its own row green.
export function comparison(s, matches, route) {
  const {firefox, assignments, inheritance} = matches;
  const lines = [];
  function describe(rule, assignment) {
    const active = assignment ? !matches.manual && !route.native && !route.inherited && route.rule?.id === rule.id &&
      route.target === rule.target : route.inherited && route.inheritance?.id === rule.id;
    const state = !rule.enabled ? "Disabled" : active ? "Enabled · in use" : "Enabled · inactive";
    let text = (assignment ? "UMAC assignment" : "UMAC inheritance") +
      " · " + rule.host + " · " + modeName(rule.mode);
    if (assignment) {
      text += " → " + destination(s,rule.target);
      if (firefox && firefox.cookieStoreId !== rule.target) text += " · Different container";
    }
    lines.push(text + " · " + state);
  }
  assignments.forEach(rule=>describe(rule,true));
  inheritance.forEach(rule=>describe(rule,false));
  return {present:lines.length>0, lines};
}

export function routeDetails(s, r, matches) {
  const text = [r.reason];
  if (matches) {
    const a=matches.firefox;
    if (a) text.push("Firefox · " + a.site + " · " + firefoxScope(a) + " → " +
      destination(s,a.cookieStoreId) + (r.native ? " · in use" : " · inactive"));
    const {present,lines}=comparison(s,matches,r);
    return [...text,...(present ? lines : ["No UMAC match"])];
  }
  if (r.native) text.push("Firefox · " + r.native.site + " → " + nameOf(s, r.target));
  if (r.rule) text.push((r.native || r.inherited ? "Saved local rule · " : "") +
    modeName(r.rule.mode) + " · " + r.rule.host + " → " + nameOf(s, r.rule.target));
  if (r.inheritance) text.push((r.inherited ? "Inheritance · " : "Inheritance skipped · ") +
    modeName(r.inheritance.mode) + " · " + r.inheritance.host);
  if (!r.native && !r.rule && !r.inheritance) text.push("No matching rule");
  return text;
}

function filterRows(s, rows, filters) {
  const search=filters.search.trim().toLowerCase();
  return rows.filter(row =>
    (!filters.mode || filters.mode === row.mode) &&
    (!filters.status || filters.status === (row.enabled ? "on" : "off")) &&
    (!filters.target || filters.target === row.target) &&
    [row.host, row.target && nameOf(s, row.target)].some(t =>
      t?.toLowerCase().includes(search)));
}

export function searchRules(s, list, filters) {
  return filterRows(s,s[list],filters);
}

export function assignmentRows({settings,associations}, filters, source) {
  const rows=source==="firefox" ? [] : [...settings.assignments];
  if (source!=="umac") for (const entry of associations) {
    let host;
    try { host=normalizeHost(entry.site); } catch { /* Keep invalid rows visible with an explanation. */ }
    rows.push({entry,host:host ?? entry.site,invalid:!host,target:entry.cookieStoreId,
      enabled:true,mode:entry.includeSubdomains?"domain":"exact"});
  }
  return filterRows(settings,rows,filters).sort((a,b)=>
    a.host.localeCompare(b.host) || Number(!!b.entry)-Number(!!a.entry) ||
    Number(a.mode==="domain")-Number(b.mode==="domain"));
}

export function patchRules(rows, ids, patch) {
  if (!patch) return rows.filter(r => !ids.has(r.id));
  return rows.map(r => ids.has(r.id) ? {...r, ...patch} : r);
}

export function profileFromFields(old, fields, id) {
  const {name, type, host, port, auth, username, password} = fields;
  if (old?.unconfigured && host.trim()==="0.0.0.0") throw Error("Enter the local proxy address.");
  const result = {id, name: name.trim(), type, host: host.trim(), port: Number(port), auth, proxyDNS: true};
  if (auth === "none") return result;
  const same = old && old.id === id && ["host", "type", "port", "auth"]
    .every(key => result[key] === old[key]);
  if (same && !username && !password) return {...old, ...result};
  if (!username || (auth === "password" && !password)) {
    throw new Error("Provide fresh credentials for this profile, or choose no authentication.");
  }
  result.username = username;
  if (auth === "password") result.password = password;
  return result;
}
