// Shared by the request filter, editor and offline tester. No browser APIs or I/O.
import {site} from './site.js';

export const DEFAULT = 'firefox-default';

function invalidHost() {
  throw new Error('Enter a valid hostname or IP address without a port, path or credentials.');
}

function isAddress(host) {
  return host.startsWith('[') || /^\d+\.\d+\.\d+\.\d+$/.test(host);
}

export function normalizeHost(text) {
  if (typeof text !== 'string' || !text || /[\s\x00-\x1f\x7f/@%?#\\*]/u.test(text)) invalidHost();
  let raw = text;
  if (raw.includes(':')) {
    if (!raw.includes('[') && !raw.includes(']')) raw = '[' + raw + ']';
    if (!/^\[[a-fA-F0-9:.]+\]$/.test(raw)) invalidHost();
  }
  let host;
  try {
    // Use Firefox's URL/IDNA implementation, including its IPv6 serialization.
    host = new URL('http://' + raw + '/').hostname.toLowerCase().replace(/\.$/, '');
    // Some URL parsers fast-path ASCII and skip checking malformed A-labels.
    // A Unicode DNS separator exercises the same IDNA path as a Unicode host.
    if (/(^|\.)xn--/.test(host) && new URL('http://' + host + '\u3002/').hostname !== host + '.') invalidHost();
  } catch {
    invalidHost();
  }
  if (host.startsWith('[')) return host;
  if (host.length > 253 || host.split('.').some(label =>
    !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) invalidHost();
  return host;
}

export function hostOf(url) {
  if (typeof url !== 'string' || !/^https?:\/\/[^/\\?#]/i.test(url) || /[\x00-\x1f\x7f]/.test(url)) {
    throw new Error('Enter a full HTTP or HTTPS address.');
  }
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error('Invalid destination address.');
  }
  if (parsed.username || parsed.password) throw new Error('Addresses with credentials are not allowed.');
  return normalizeHost(parsed.hostname);
}

function canExpand(host) {
  return host.includes('.') && !isAddress(host);
}

export function defaultRuleMode(value) {
  // Keep the new-rule default while the field is empty or incomplete.
  try { return canExpand(normalizeHost(value.trim())) ? 'domain' : 'exact'; }
  catch { return 'domain'; }
}

export function validateRules(list, assignments = true) {
  if (!Array.isArray(list)) throw new Error('Expected a list of rules.');
  const ids = new Set();
  const keys = new Set();
  return list.map(row => {
    if (typeof row?.id !== 'string' || !row.id.trim() || ids.has(row.id)) {
      throw new Error('Each rule needs a unique ID.');
    }
    const {id, mode, enabled, target} = row;
    const host = normalizeHost(row.host);
    if (!['exact', 'domain'].includes(mode) || typeof enabled !== 'boolean') {
      throw new Error('Invalid rule mode or enabled flag.');
    }
    if (mode === 'domain' && !canExpand(host)) {
      throw new Error('IP addresses and single-label hosts require Exact mode.');
    }
    const key = mode + '/' + host;
    if (keys.has(key)) throw new Error('Duplicate hostname and match mode in this list.');
    ids.add(id);
    keys.add(key);
    const rule = {id, host, mode, enabled};
    if (assignments) {
      if (typeof target !== 'string' || !target.trim() || target === 'firefox-private') {
        throw new Error('Invalid assignment target.');
      }
      rule.target = target;
    }
    return rule;
  });
}

// Lists are normalized once at the settings boundary. A longer matching suffix
// necessarily has more labels because matches start on a DNS label boundary.
export function winner(list, host) {
  const name = normalizeHost(host);
  let best = null;
  for (const rule of list) {
    if (!rule.enabled) continue;
    if (rule.mode === 'exact' && rule.host === name) return rule;
    if (rule.mode === 'domain' && canExpand(rule.host) && canExpand(name) &&
        (name === rule.host || name.endsWith('.' + rule.host)) &&
        (!best || rule.host.length > best.host.length)) best = rule;
  }
  return best;
}

// The browser's list has its own precedence. A local exact rule cannot
// displace a Firefox parent that explicitly covers the requested subdomain.
export function firefoxAssignment(associations, host) {
  let best = null;
  for (const entry of associations) {
    let site;
    try { site = normalizeHost(entry.site); }
    catch { continue; } // Outside the set of hosts accepted by hostOf.
    if (host === site) return {...entry, site};
    if (entry.includeSubdomains && canExpand(host) && canExpand(site) &&
        host.endsWith('.' + site) && (!best || site.length > best.site.length)) {
      best = {...entry, site};
    }
  }
  return best;
}

function siteKey(host) {
  return canExpand(host) ? (site(host) || host) : host;
}

function network(settings, target) {
  if (target === DEFAULT) return {profileId: null, blocked: null};
  const container = settings.containers.find(row => row.id === target);
  if (!container || container.missing) {
    return {profileId: container?.profileId ?? null, blocked: 'Container missing. Repair its mapping.'};
  }
  const {profileId} = container;
  const blocked = profileId !== null && !settings.profiles.some(row => row.id === profileId && !row.missing)
    ? 'Proxy profile missing. Repair the container’s network settings.' : null;
  return {profileId, blocked};
}

// Compute every ordinary route before applying a manual choice. Diagnostics
// expose only rule and profile IDs, never the proxy's authentication fields.
export function decide(settings, input, associations = []) {
  const {action, sourceId, sourceUrl, manual} = input;
  if (input.incognito || sourceId === 'firefox-private') throw new Error('Private windows are excluded.');
  if (!['page', 'typed', 'external', 'unknown'].includes(action)) throw new Error('Unknown action.');
  const host = hostOf(input.url);
  const native = firefoxAssignment(associations, host);
  const rule = winner(settings.assignments, host);
  const inheritance = winner(settings.inheritance, host);
  const source = (action === 'page' || action === 'unknown') && sourceUrl ? hostOf(sourceUrl) : null;
  const same = source && !native && !rule && !winner(settings.assignments, source) &&
    !firefoxAssignment(associations, source) && siteKey(source) === siteKey(host);
  const named = settings.containers.filter(c => !c.missing && c.id !== DEFAULT && c.id !== 'firefox-private');
  const possible = new Map();

  function add(target, reason, error = null) {
    const existing = possible.get(target);
    if (existing) {
      if (!existing.reason.includes(reason)) existing.reason += ' ' + reason;
      return existing;
    }
    const route = {target, reason, rule, inheritance, ...network(settings, target)};
    if (native) route.native = native;
    if (error) route.blocked = error;
    possible.set(target, route);
    return route;
  }
  const assigned = () => add(rule.target, 'Following the local assignment.');

  if (native) {
    const target = native.cookieStoreId;
    add(target, rule && rule.target !== target
      ? 'Firefox assignment overrides the local assignment.' : 'Firefox assignment takes priority.',
      named.some(c => c.id === target) ? null : 'Firefox container unavailable. Check the site assignment.');
  } else if (action === 'external') {
    if (rule) assigned();
    else add(DEFAULT, 'Independent open has no assignment.');
  } else {
    // Only a page with an unknown opener can have an unseen source. A typed
    // address without a named tab has no container to inherit.
    const sources = sourceId == null && action !== 'typed' && !rule
      ? [DEFAULT, ...named.map(c => c.id)] : [sourceId ?? DEFAULT];
    for (const id of sources) {
      const current = named.find(c => c.id === id);
      const missing = id !== DEFAULT && !current;
      const unavailable = () => add(id, 'The source cannot be verified.', 'Source container missing. Repair its mapping.');
      if (action === 'page' || action === 'unknown') {
        if (rule) assigned();
        else if (missing) unavailable();
        else if (current && inheritance) {
          add(id, 'Page navigation inherits the named source container.').inherited = true;
        } else if (current && same) {
          add(id, 'Both hosts are unassigned and on the same site.');
        } else {
          if (current && !source) add(id, 'The missing source URL could be an unassigned same-site page.');
          add(DEFAULT, 'A page link without a matching retention rule opens in No Container.');
        }
      }
      if (action === 'typed' || action === 'unknown') {
        if (missing && (inheritance || !rule)) unavailable();
        else if (current && inheritance) {
          add(id, 'The address bar inherits the current container.').inherited = true;
        } else if (rule) assigned();
        else add(DEFAULT, 'No address-bar rule applies. Open in No Container.');
      }
    }
  }

  const allowed = named.filter(c =>
    (!native || native.cookieStoreId === c.id) &&
    (!c.limit || (possible.size === 1 && possible.has(c.id))) && !network(settings, c.id).blocked
  ).map(c => c.id);

  if (manual != null && !allowed.includes(manual)) {
    for (const route of possible.values()) route.reason += ' The explicit choice is unavailable.';
  } else if (manual != null && !native) {
    possible.clear();
    add(manual, 'Permitted explicit container choice.');
  }
  return {routes: [...possible.values()], allowed, confirm: possible.size > 1};
}
