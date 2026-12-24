import {DEFAULT,canExpand,normalizeHost} from './routing.js';
import {equal} from './shared.js';

const changed='Firefox or local settings changed. Refresh the list and review again.';
const conflict=p=>p.action==='enable' || p.action==='replace';

function sameEntries(current,expected) {
  const sites=new Map(current.map(a=>[a.site,a]));
  return current.length===expected.length && sites.size===current.length &&
    expected.every(a=>equal(a,sites.get(a.site)));
}

// Index stored entries once per selection. A parent returned by a route lookup
// never authorizes a copy or removal for a child.
function selection(model,sites,mode,sync) {
  if (!Array.isArray(sites) || !sites.length || sites.length!==new Set(sites).size ||
      !['exact','domain','remove'].includes(mode)) throw Error('Choose a valid selection and scope.');
  const stored=new Map(),hosts=new Set(),ambiguous=new Set();
  for (const entry of model.associations) {
    let host;
    try { host=normalizeHost(entry.site); } catch { /* Report invalid entries individually. */ }
    if (hosts.has(host)) ambiguous.add(host);
    hosts.add(host);
    stored.set(entry.site,{host,entry});
  }
  const active=new Set(model.settings.containers.filter(c=>!c.missing).map(c=>c.id));
  const linked=new Set(Object.values(sync.mapping ?? {}));
  const local=new Map(model.settings.assignments.filter(r=>r.mode===mode).map(r=>[r.host,r]));
  return sites.map(site=>{
    if (typeof site!=='string' || !stored.has(site)) throw Error(changed);
    const {host,entry}=stored.get(site);
    const target=entry.cookieStoreId;
    const skip=reason=>({action:'skip',site,reason});
    if (!host) return skip('Invalid hostname.');
    if (ambiguous.has(host)) return skip('Ambiguous Firefox entries.');
    if (!active.has(target)) return skip('Firefox container unavailable.');
    if (mode==='domain' && !canExpand(host)) return skip('Requires exact mode.');
    if (mode==='remove') {
      const copies=model.settings.assignments.filter(r=>r.host===host && r.target===target && r.enabled);
      return {action:'remove',mode,target,host,site,hasCopy:!!copies.length,
        narrower:!!entry.includeSubdomains && copies.length>0 && !copies.some(r=>r.mode==='domain')};
    }
    const old=local.get(host);
    const action=!old?'add':!old.enabled?'enable':old.target===target?'same':'replace';
    const willSync=sync.enabled && action!=='same';
    return {action,mode,target,host,site,old,willSync,willLink:willSync && !linked.has(target)};
  });
}

function edits(settings,items,replace) {
  const allowed=new Set(items.filter(conflict).map(p=>p.site));
  if (!Array.isArray(replace) || new Set(replace).size!==replace.length ||
      replace.some(site=>!allowed.has(site))) throw Error('Choose replacements only for listed conflicts.');
  const chosen=new Set(replace), updates=new Map(), additions=[];
  const report={added:0,replaced:0,unchanged:0,skipped:0,details:[]};
  for (const p of items) {
    if (p.action==='same') { report.unchanged++; continue; }
    if (p.action==='skip' || (conflict(p) && !chosen.has(p.site))) {
      report.skipped++;
      report.details.push(p.site+' · '+(p.reason ?? 'Skipped conflict.'));
      continue;
    }
    const rule={id:p.old?.id ?? crypto.randomUUID(),host:p.host,mode:p.mode,target:p.target,enabled:true};
    if (p.old) updates.set(rule.id,rule);
    else additions.push(rule);
  }
  report.added=additions.length;
  report.replaced=updates.size;
  const assignments=settings.assignments.map(r=>updates.get(r.id) ?? r).concat(additions);
  return {assignments,report};
}

// Only Settings can submit these commands, on the serialized background queue.
// All rows share a single-use token and a revision. Only reviewed sites can change.
export function firefoxImport({model,identities,engine,shared,save,sync}) {
  let review;
  async function check(revision) {
    shared.writable();
    if (revision!==model.revision || model.paused) throw Error(changed);
    const live=new Map((await identities.query({})).map(c=>[c.cookieStoreId,c]));
    const saved=model.settings.containers.filter(c=>!c.missing);
    if (live.size!==saved.length || saved.some(c=>live.get(c.id)?.name!==c.name))
      throw Error(changed);
    const current=await identities.querySiteAssociations({});
    if (model.paused || !sameEntries(current,model.associations)) throw Error(changed);
  }

  async function preview({revision,site,sites,mode}) {
    const batch=sites!==undefined;
    if (batch && (site!==undefined || mode==='remove')) throw Error('Choose one Firefox site for removal.');
    await check(revision);
    const selected=batch?sites:[site];
    const items=selection(model,selected,mode,shared.summary());
    const [p]=items;
    if (!batch && p.action==='skip') throw Error(p.reason);
    const token=crypto.randomUUID();
    review={token,revision,selected,items,batch,mode};
    if (batch) return {token,items};
    if (mode==='remove') {
      const remaining=model.associations.filter(a=>a.site!==site);
      const input={url:'https://'+p.host+'/',sourceId:DEFAULT};
      const before=engine.offline(input);
      const after=engine.offline(input,remaining);
      return {...p,token,before,after};
    }
    return {...p,token};
  }

  async function apply({token,choice,replace=[]}) {
    if (!review || token!==review.token) throw Error(changed);
    const {revision,selected,items,batch,mode}=review;
    review=null;
    if (choice==='skip') return;
    const [p]=items;
    const expected=batch?'import':mode==='remove'?'remove':conflict(p)?'replace':'confirm';
    if (choice!==expected) throw Error('Choose the action shown in the review.');
    await check(revision);
    if (!equal(items,selection(model,selected,mode,shared.summary()))) throw Error(changed);
    if (mode==='remove') {
      // Firefox only accepts a hostname. No conditional or atomic delete is
      // available. Check the observed result even when the API rejects.
      const site=p.site;
      const remaining=model.associations.filter(a=>a.site!==site);
      model.paused=true;
      try {
        await identities.removeSiteAssociation({site});
      } catch {
        throw Error('Firefox could not confirm removal. Check the list before trying again.');
      } finally {
        await sync();
      }
      if (model.paused || !sameEntries(model.associations,remaining))
        throw Error('Could not verify removal in Firefox. Refresh and check this site.');
      return;
    }
    const s=model.settings;
    const {assignments,report}=edits(s,items,batch?replace:conflict(p)?[p.site]:[]);
    if (report.added || report.replaced) await save({...s,assignments},{readBack:true});
    return report;
  }
  return {preview,apply};
}
