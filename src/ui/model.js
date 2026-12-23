// Display logic only. Decisions, including previews, come from the background.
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

export function routeDetails(s, r) {
  const text = [r.reason];
  if (r.native) text.push("Firefox · " + r.native.site + " → " + nameOf(s, r.target));
  if (r.rule) text.push((r.native || r.inherited ? "Saved local rule · " : "") +
    modeName(r.rule.mode) + " · " + r.rule.host + " → " + nameOf(s, r.rule.target));
  if (r.inheritance) text.push((r.inherited ? "Inheritance · " : "Inheritance skipped · ") +
    modeName(r.inheritance.mode) + " · " + r.inheritance.host);
  if (!r.native && !r.rule && !r.inheritance) text.push("No matching rule");
  return text;
}

export function searchRules(s, list, filters) {
  return s[list].filter(row =>
    (!filters.mode || filters.mode === row.mode) &&
    (!filters.status || filters.status === (row.enabled ? "on" : "off")) &&
    (!filters.target || filters.target === row.target) &&
    [row.host, row.target && nameOf(s, row.target)].some(t =>
      t?.toLowerCase().includes(filters.search.trim().toLowerCase())));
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
