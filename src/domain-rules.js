import suffixData from './suffixes.js';
import {DEFAULT,canExpand,hostOf,normalizeHost,winner} from './routing.js';

// Only used to shorten www assignments. No DNS or web access.
// We need to know whether the proposed host itself is a suffix, not its eTLD+1.
let suffixes;
function usableParent(host) {
  if (!canExpand(host)) return false;
  suffixes ??= new Set(suffixData.split('\n'));
  if (suffixes.has('!'+host)) return true;
  const tld=host.slice(host.lastIndexOf('.')+1);
  return (suffixes.has(tld) || suffixes.has('*.'+tld)) &&
    !suffixes.has(host) && !suffixes.has('*'+host.slice(host.indexOf('.')));
}

// Parse addresses only at the assignment input boundary. Keep persisted fields strict.
// Firefox's URL parser owns the hostname. Capture discarded text only for the preview.
export function assignmentInput(raw) {
  if (!/^https?:\/\//i.test(raw)) return {host:normalizeHost(raw)};
  const host=hostOf(raw);
  const parts=/^(https?:\/\/)(?:\[[^\]]+\]|[^\/:@?#]+)(:\d+)?(\/[^?#]*)?(\?[^#]*)?(#.*)?$/i.exec(raw);
  if (!parts || raw.includes('\\')) throw Error('Enter a valid HTTP or HTTPS address without credentials.');
  const [,prefix,port='',path='',query,fragment]=parts;
  const suffix=port+path+(query?'?…':'')+(fragment?'#…':'');
  return {host,prefix,suffix};
}

// Always pass the original field value here. Repeated www labels lose only one.
export function assignmentDraft(s,raw,mode,editing=false) {
  const input=assignmentInput(raw);
  const name=input.host;
  if (mode==='domain' && !canExpand(name))
    throw Error('IP addresses and single-label hosts require Exact host.');
  if (editing || mode!=='domain' || !name.startsWith('www.')) return input;
  const host=name.slice(4);
  if (!usableParent(host))
    throw Error('Cannot safely remove www. The result is a suffix or has no verified domain. Use Exact host.');
  const old=s.assignments.find(r=>r.mode==='domain' && r.host===host);
  if (old) {
    const target=old.target===DEFAULT?'No Container':s.containers.find(c=>c.id===old.target)?.name || 'Missing container';
    throw Error(host+' already has a domain rule ('+(old.enabled?'enabled':'disabled')+' → '+target+'). Review the existing rule in Settings.');
  }
  return {...input,host,prefix:(input.prefix??'')+'www.'};
}

function invalid() {
  throw Error('Rules changed. Refresh and review the selection again.');
}

function unique(ids) {
  if (!Array.isArray(ids) || ids.length!==new Set(ids).size) invalid();
  return new Set(ids);
}

function parentOf(host,domains) {
  for (let dot=host.indexOf('.');dot>=0;dot=host.indexOf('.',dot+1)) {
    const parent=domains.get(host.slice(dot+1));
    if (parent) return parent;
  }
}

// A child remains necessary if its closest broader domain leads elsewhere.
// Exact, Firefox and inheritance matches can hide such exceptions on a single URL.
export function cleanupPlan(s,visible,selected) {
  const shown=unique(visible), remove=unique(selected);
  const all=new Map(), kept=new Map();
  for (const r of s.assignments) {
    if (!r.enabled || r.mode!=='domain') continue;
    all.set(r.host,r);
    if (!remove.has(r.id)) kept.set(r.host,r);
  }
  const items=[];
  let count=0;
  for (const r of all.values()) {
    if (!shown.has(r.id) || parentOf(r.host,all)?.target!==r.target) continue;
    const parent=parentOf(r.host,kept);
    if (parent?.target!==r.target) invalid();
    items.push({id:r.id,host:r.host,target:r.target,parent:parent.host});
    if (remove.has(r.id)) count++;
  }
  if (count!==remove.size) invalid();
  const assignments=s.assignments.filter(r=>!remove.has(r.id));
  return {items,next:{...s,assignments}};
}

// Only a real Firefox parent with subdomain scope can preserve native priority.
// An enabled UMAC winner is useful context for this host, even if its scope differs.
export function firefoxReview(s,associations,sites) {
  const shown=unique(sites);
  const live=new Set(s.containers.filter(c=>!c.missing).map(c=>c.id));
  const names=new Map(), domains=new Map(), ambiguous=new Set();
  for (const entry of associations) {
    let host;
    try { host=normalizeHost(entry.site); } catch { continue; }
    if (names.has(host)) ambiguous.add(host);
    names.set(host,entry);
    if (entry.includeSubdomains && canExpand(host)) domains.set(host,{host,target:entry.cookieStoreId});
  }
  const items=[];
  for (const [host,entry] of names) {
    const {site,cookieStoreId:target}=entry;
    if (!shown.has(site) || ambiguous.has(host) || !live.has(target)) continue;
    const parent=canExpand(host) && parentOf(host,domains);
    const local=winner(s.assignments,host);
    const row={host,site,target,includeSubdomains:!!entry.includeSubdomains};
    if (parent && !ambiguous.has(parent.host) && parent.target===target) row.parent=parent.host;
    if (local?.target===target) row.local=local;
    if (row.parent || row.local) items.push(row);
  }
  return items;
}

// Classify against the original list. Never treat a disabled parent as a free slot.
export function wwwPlan(s,visible,selected) {
  const shown=unique(visible), chosen=unique(selected);
  const domains=new Map(s.assignments.filter(r=>r.mode==='domain').map(r=>[r.host,r]));
  const items=[], edits=new Map();
  for (const {id,host,mode,enabled,target} of s.assignments) {
    if (!shown.has(id) || !host.startsWith('www.')) continue;
    const parent=host.slice(4);
    const old=domains.get(parent);
    const item={id,host,target,parent};
    if (mode!=='domain') item.reason='Exact host';
    else if (!enabled) item.reason='Disabled rule';
    else if (!usableParent(parent)) item.reason='Unsafe or unverified suffix';
    else if (old && !old.enabled) item.reason='Parent rule is disabled';
    else if (old && old.target!==target) {
      item.reason='Parent uses another destination';
      item.conflict=old.target;
    }
    item.action=item.reason?'skip':old?'remove':'rename';
    items.push(item);
    if (chosen.has(id) && !item.reason) edits.set(id,item);
  }
  if (edits.size!==chosen.size) invalid();
  const assignments=[];
  for (const r of s.assignments) {
    const edit=edits.get(r.id);
    if (!edit) assignments.push(r);
    else if (edit.action==='rename') assignments.push({...r,host:edit.parent});
  }
  // With www.www.example.org and www.example.org the surviving parent can itself move.
  const kept=new Map(assignments.filter(r=>r.enabled && r.mode==='domain').map(r=>[r.host,r]));
  for (const item of items) {
    if (item.action!=='remove') continue;
    const survivor=parentOf(item.host,kept);
    if (survivor?.target!==item.target) invalid();
    item.parent=survivor.host;
  }
  return {items,next:{...s,assignments}};
}
