import {DEFAULT,canExpand,normalizeHost} from './routing.js';
import {equal} from './shared.js';

const changed='Firefox or local settings changed. Refresh the list and review again.';

function sameEntries(current,expected) {
  const sites=new Map(current.map(a=>[a.site,a]));
  return current.length===expected.length && sites.size===current.length &&
    expected.every(a=>equal(a,sites.get(a.site)));
}

function storedEntry(entries,site) {
  const host=normalizeHost(site);
  const matching=entries.filter(a=>{
    try { return normalizeHost(a.site)===host; } catch { return false; }
  });
  // A covering parent returned by a route lookup is never a stored child.
  if (matching.length!==1 || matching[0].site!==site) throw Error(changed);
  return matching[0];
}

function plan(settings,entry,mode,sync) {
  const host=normalizeHost(entry.site),target=entry.cookieStoreId;
  if (!['exact','domain','remove'].includes(mode)) throw Error('Choose a valid action.');
  if (mode==='domain' && !canExpand(host))
    throw Error('IP addresses and single-label hosts require Exact mode.');
  if (!settings.containers.some(c=>c.id===target && !c.missing))
    throw Error('The Firefox container is unavailable. Refresh the list.');
  const local=settings.assignments.filter(r=>r.host===host);
  if (mode==='remove') {
    const copies=local.filter(r=>r.target===target && r.enabled);
    return {action:'remove',mode,target,host,hasCopy:!!copies.length,
      narrower:!!entry.includeSubdomains && copies.length>0 && !copies.some(r=>r.mode==='domain')};
  }
  const old=local.find(r=>r.mode===mode);
  const action=!old?'add':!old.enabled?'enable':old.target===target?'same':'replace';
  const willSync=sync.enabled && action!=='same';
  return {action,mode,target,host,old,willSync,
    willLink:willSync && !Object.values(sync.mapping).includes(target)};
}

// Commands run on the background settings queue. An opaque, single-use token
// binds confirmation to the original host, identity, scope and settings revision.
export function firefoxImport({model,identities,engine,shared,save,sync}) {
  let review;
  async function check({revision,site}) {
    shared.writable();
    if (revision!==model.revision || model.paused) throw Error(changed);
    const entry=storedEntry(model.associations,site);
    // The fallback route may depend on a different identity. Check the
    // displayed identities too, then read the native records last.
    const live=new Map((await identities.query({})).map(c=>[c.cookieStoreId,c]));
    const saved=model.settings.containers.filter(c=>!c.missing);
    if (live.size!==saved.length || saved.some(c=>live.get(c.id)?.name!==c.name))
      throw Error(changed);
    const current=await identities.querySiteAssociations({});
    if (model.paused || !sameEntries(current,model.associations)) throw Error(changed);
    return entry;
  }

  async function preview({revision,site,mode}) {
    const entry=await check({revision,site});
    const p=plan(model.settings,entry,mode,shared.summary());
    if (mode==='remove') {
      const remaining=model.associations.filter(a=>a!==entry);
      p.after=engine.offline({url:'https://'+p.host+'/',sourceId:DEFAULT},remaining);
    }
    const token=crypto.randomUUID();
    review={token,revision,site,mode,entry,p};
    return {...p,token};
  }

  async function apply({token,choice}) {
    if (!review || token!==review.token) throw Error(changed);
    const pending=review;
    review=null;
    if (choice==='skip') return;
    const {site,mode,p}=pending;
    const entry=await check(pending);
    if (!equal(entry,pending.entry)) throw Error(changed);
    const expected=mode==='remove'?'remove':['replace','enable'].includes(p.action)?'replace':'confirm';
    if (choice!==expected) throw Error('Choose the action shown in the review.');

    if (mode==='remove') {
      // Firefox only accepts a hostname. No conditional or atomic delete is
      // available. Check the observed result even when the API rejects.
      const remaining=model.associations.filter(a=>a!==entry);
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
    if (p.action==='same') return;
    const s=model.settings;
    const rule={id:p.old?.id ?? crypto.randomUUID(),host:p.host,mode,target:p.target,enabled:true};
    const assignments=p.old?s.assignments.map(r=>r.id===p.old.id?rule:r):[...s.assignments,rule];
    await save({...s,assignments},{readBack:true});
  }
  return {preview,apply};
}
