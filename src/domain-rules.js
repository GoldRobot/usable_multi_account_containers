import suffixData from './suffixes.js';
import {DEFAULT,canExpand,normalizeHost} from './routing.js';

// Only called when a new domain assignment starts with www. No DNS or web access.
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

// Always pass the original field value here. Repeated www labels lose only one.
export function assignmentDraft(s,raw,mode) {
  const name=normalizeHost(raw);
  if (mode!=='domain' || !name.startsWith('www.')) return {host:name};
  const host=name.slice(4);
  if (!usableParent(host))
    throw Error('Cannot safely remove www. The result is a suffix or has no verified domain. Use Exact host.');
  const old=s.assignments.find(r=>r.mode==='domain' && r.host===host);
  if (old) {
    const target=old.target===DEFAULT?'No Container':s.containers.find(c=>c.id===old.target)?.name || 'Missing container';
    throw Error(host+' already has a domain rule ('+(old.enabled?'enabled':'disabled')+' → '+target+'). Review the existing rule in Settings.');
  }
  return {host,stripped:true};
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
  const invalid=()=>{throw Error('Rules changed. Refresh and review the selection again.');};
  if (![visible,selected].every(ids=>Array.isArray(ids) && ids.length===new Set(ids).size)) invalid();
  const shown=new Set(visible), remove=new Set(selected);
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
