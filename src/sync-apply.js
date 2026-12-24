import {placeholder,reconcile,validate} from './settings.js';
import {DEFAULT} from './routing.js';
import {equal,fold} from './shared.js';

export function findMatches(settings,remote,choices={}) {
  const mapping={},unresolved=[],create=[];
  const live=settings.containers.filter(c=>!c.missing);
  for (const c of remote.containers) {
    const matches=live.filter(x=>x.name===c.name);
    const choice=choices[c.id];
    if (choice==='create') create.push(c.id);
    else if (choice && live.some(x=>x.id===choice)) mapping[c.id]=choice;
    else if (!matches.length) create.push(c.id);
    else if (matches.length===1 && remote.containers.filter(x=>x.name===c.name).length===1)
      mapping[c.id]=matches[0].id;
    else unresolved.push(c.id);
  }
  if (new Set(Object.values(mapping)).size!==Object.keys(mapping).length)
    throw Error('Each shared container needs a different local match.');
  return {mapping,unresolved,create};
}

export async function checkAppearance(api,body) {
  const ids=api.contextualIdentities;
  for (const [key,method] of [['color','getSupportedColors'],['icon','getSupportedIcons']]) {
    if (!ids[method]) continue;
    const supported=await ids[method]();
    if (body.containers.some(c=>!supported.some(row=>row[key]===c[key])))
      throw Error('This Firefox installation does not support a shared container appearance.');
  }
}

// Compute the local settings without ever taking proxy configuration from a peer.
function materialize(previous,meta,body,renames) {
  const profiles=structuredClone(previous.profiles);
  const named=n=>profiles.find(p=>fold(p.name)===fold(n));
  for (const {from,to} of renames) {
    const p=named(from);
    if (!p) continue;
    if (named(to) && named(to)!==p) throw Error('Resolve the profile name collision first.');
    p.name=to;
  }
  for (const name of body.profiles) if (!named(name)) profiles.push(placeholder(name));
  const containers=previous.containers.map(c=>({...c}));
  const lookup=id=>containers.find(c=>c.id===id);
  for (const c of body.containers) {
    const id=meta.mapping[c.id];
    if (!id) throw Error('Unresolved container.');
    const current=lookup(id);
    let p=c.profileName && named(c.profileName);
    if (c.profileName && !p) {
      p=placeholder(c.profileName);
      profiles.push(p);
    }
    const row={id,name:c.name,color:c.color,icon:c.icon,limit:c.limit,profileId:p?.id??null};
    if (current) Object.assign(current,row);
    else containers.push(row);
  }
  const assignments=body.assignments.map(r=>{
    if (r.target===DEFAULT) return r;
    const target=meta.mapping[r.target]??('removed-'+r.target);
    if (!lookup(target)) {
      containers.push({id:target,name:'Removed',color:'blue',icon:'circle',profileId:null,missing:true,limit:true});
      meta.mapping[r.target]=target;
    }
    return {...r,target};
  });
  const target=meta.mapping[body.assignmentDefault];
  const assignmentDefault=target && !lookup(target)?.missing ? target : undefined;
  return validate({version:1,profiles,containers,assignments,assignmentDefault,inheritance:body.inheritance,
    keepOriginalTab:body.keepOriginalTab,keepEmptyDestinationTabs:body.keepEmptyDestinationTabs});
}

const appearance=({name,color,icon})=>({name,color,icon});

async function retire(api,id,guard) {
  const query=()=>api.tabs.query({});
  const matches=t=>t.cookieStoreId===id && !t.incognito;
  const tabs=await query();
  const linked=tabs.filter(matches);
  if (linked.length && !tabs.some(t=>!t.incognito && !matches(t)))
    await api.tabs.create({url:'about:blank',cookieStoreId:DEFAULT,active:false});
  // Check again after async operations. Never close a tab from another identity.
  if (!await guard()) throw Error('Deletion deferred.');
  const current=(await query()).filter(matches).map(t=>t.id);
  if (current.length) await api.tabs.remove(current);
  if ((await query()).some(matches) || !await guard()) throw Error('Container tabs remain open.');
  await api.contextualIdentities.remove(id);
}

// Keep a durable intent before any Firefox change. Creation checkpoints let
// retries use the same local identity, even after a later operation failed.
export async function applyJob(api,previous,meta,checkpoint,guard) {
  const ids=api.contextualIdentities;
  const {body,renames,remove}=meta.job;
  const live=await ids.query({});
  for (const c of body.containers) {
    const id=meta.mapping[c.id];
    const current=live.find(x=>x.cookieStoreId===id);
    if (!id) {
      if (!await guard()) throw Error('Sync paused.');
      const created=await ids.create(appearance(c));
      meta.mapping[c.id]=created.cookieStoreId;
      try {await checkpoint();}
      catch (error) {
        delete meta.mapping[c.id];
        throw error;
      }
    } else if (current && !equal(appearance(current),appearance(c))) {
      if (!await guard()) throw Error('Sync paused.');
      await ids.update(id,appearance(c));
    }
  }
  const next=materialize(previous,meta,body,renames);
  for (const key of remove) {
    const id=meta.mapping[key];
    if (!id || !live.some(c=>c.cookieStoreId===id)) continue;
    if (Object.values(meta.mapping).filter(value=>value===id).length!==1)
      throw Error('Ambiguous mapping.');
    await retire(api,id,async()=>meta.mapping[key]===id && await guard());
  }
  const settings=reconcile(next,await ids.query({}));
  meta.names=Object.fromEntries(settings.profiles.map(p=>[p.id,p.name]));
  return settings;
}
