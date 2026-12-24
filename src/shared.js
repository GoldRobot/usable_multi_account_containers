import {DEFAULT,validateRules} from './routing.js';

export const fold=s=>s.trim().toLowerCase();
export const prefs=['keepOriginalTab','keepEmptyDestinationTabs'];
const uuid=s=>typeof s==='string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(s);
const name=s=>typeof s==='string' && s.trim()===s && s.length>0 && s.length<=256 && !/[\x00-\x1f\x7f]/.test(s);
export function equal(a,b) {
  if (a===b) return true;
  if (!a || !b || typeof a!=='object' || typeof b!=='object' || Array.isArray(a)!==Array.isArray(b))
    return false;
  const keys=Object.keys(a);
  return keys.length===Object.keys(b).length && keys.every(k=>Object.hasOwn(b,k) && equal(a[k],b[k]));
}
export const blank=()=>({containers:[],profiles:[],assignments:[],inheritance:[],renames:[],deleted:[]});
function check(ok) { if (!ok) throw Error('Invalid shared settings.'); }
function fields(value,list) {
  check(value && typeof value==='object' && !Array.isArray(value) &&
    Object.keys(value).length===list.length && list.every(k=>Object.hasOwn(value,k)));
}
const ruleKey=r=>r.mode+'/'+r.host;
const byId=(rows,id)=>rows.find(r=>r.id===id);

// Strictly separate this transport from the backup format (which includes endpoints).
export function validateSnapshot(body) {
  const keys=[...Object.keys(blank()),...prefs];
  if (Object.hasOwn(body,'assignmentDefault')) keys.push('assignmentDefault');
  fields(body,keys);
  for (const k of Object.keys(blank())) check(Array.isArray(body[k]));
  for (const k of prefs) check(typeof body[k]==='boolean');
  const ids=new Set(body.deleted);
  check(ids.size===body.deleted.length && body.deleted.every(uuid));
  check(body.profiles.every(name));
  const names=new Set(body.profiles.map(fold));
  check(names.size===body.profiles.length);
  for (const rename of body.renames) {
    fields(rename,['from','to']);
    check(name(rename.from) && name(rename.to));
  }
  for (const c of body.containers) {
    fields(c,['id','name','color','icon','limit','profileName']);
    check(uuid(c.id) && !ids.has(c.id) && name(c.name) && name(c.color) && name(c.icon) &&
      typeof c.limit==='boolean' && (c.profileName===null || name(c.profileName)));
    ids.add(c.id);
  }
  if (Object.hasOwn(body,'assignmentDefault') && body.assignmentDefault!==null)
    check(!!byId(body.containers,body.assignmentDefault));
  for (const group of ['assignments','inheritance']) {
    const assign=group==='assignments';
    for (const r of body[group]) {
      fields(r,assign?['id','host','mode','enabled','target']:['id','host','mode','enabled']);
      check(name(r.id) && (!assign || r.target===DEFAULT || ids.has(r.target)));
    }
    body[group]=validateRules(body[group],assign);
  }
  return body;
}

export function project(settings,meta,removed) {
  const snapshot=blank(),last=meta.view??meta.base??blank();
  const reverse=new Map(Object.entries(meta.mapping).map(([key,id])=>[id,key]));
  const deleted=new Set(last.deleted);
  const oldNames=meta.names??{};
  const profileNames=Object.fromEntries(settings.profiles.map(p=>[p.id,p.name]));
  snapshot.renames=last.renames.slice();
  for (const {id,name} of settings.profiles) {
    if (oldNames[id] && oldNames[id]!==name) snapshot.renames.push({from:oldNames[id],to:name});
    snapshot.profiles.push(name);
  }
  for (const id of [...(meta.deferredRemovals??[]),removed])
    if (id && reverse.has(id)) deleted.add(reverse.get(id));
  delete meta.deferredRemovals;
  for (const c of settings.containers) {
    if (c.missing) continue;
    if (meta.unlinked?.includes(c.id) && c.id!==settings.assignmentDefault && !settings.assignments.some(r=>r.target===c.id)) continue;
    let key=reverse.get(c.id);
    if (!key || deleted.has(key)) {
      key=crypto.randomUUID();
      reverse.set(c.id,key);
      meta.mapping[key]=c.id;
      if (meta.unlinked) meta.unlinked=meta.unlinked.filter(id=>id!==c.id);
    }
    const previous=byId(last.containers,key);
    const profileName=c.profileId===null ? null :
      profileNames[c.profileId]??oldNames[c.profileId]??previous?.profileName;
    if (profileName===undefined) throw Error('Repair the missing proxy before sharing this container.');
    snapshot.containers.push({id:key,name:c.name,color:c.color,icon:c.icon,limit:c.limit,profileName});
  }
  // An absent Firefox identity is not evidence of deletion.
  for (const c of last.containers)
    if (!deleted.has(c.id) && !byId(snapshot.containers,c.id)) snapshot.containers.push(c);
  // Firefox may enumerate containers in different orders on the two machines.
  const order=new Map(last.containers.map((c,i)=>[c.id,i]));
  snapshot.containers.sort((a,b)=>(order.get(a.id)??Infinity)-(order.get(b.id)??Infinity));
  snapshot.deleted=[...deleted];
  for (const k of prefs) snapshot[k]=settings[k];
  if (settings.assignmentDefault) {
    snapshot.assignmentDefault=reverse.get(settings.assignmentDefault);
  } else if (Object.hasOwn(last,'assignmentDefault')) {
    // Loss of a local mapping alone cannot clear another computer's choice.
    const key=last.assignmentDefault;
    const available=settings.containers.some(c=>!c.missing && c.id===meta.mapping[key]);
    snapshot.assignmentDefault=key && !deleted.has(key) && !available ? key : null;
  }
  snapshot.assignments=settings.assignments.map(({id,host,mode,enabled,target})=>({
    id,host,mode,enabled,target:target===DEFAULT?DEFAULT:reverse.get(target)
  }));
  snapshot.inheritance=settings.inheritance.map(({id,host,mode,enabled})=>({id,host,mode,enabled}));
  meta.names=profileNames;
  return validateSnapshot(snapshot);
}

function ruleEqual(a,b) {
  return a===b || !!a && !!b && ruleKey(a)===ruleKey(b) && a.enabled===b.enabled && a.target===b.target;
}

export function combine(base,local,remote) {
  const body=structuredClone(local),conflicts=[],renames=[];
  function conflict(group,key,left,right) {
    conflicts.push({id:crypto.randomUUID(),group,key,local:left??null,remote:right??null});
  }
  function choose(group,key,ancestor,left,right,same=equal) {
    if (same(left,right) || same(right,ancestor)) return left;
    if (same(left,ancestor)) return right;
    conflict(group,key,left,right);
    return left;
  }
  for (const key of prefs)
    body[key]=choose('preference',key,base[key],local[key],remote[key]);

  // A rename collision must preserve both actual profiles. Defer the affected
  // associations as well, so they cannot silently pick up the colliding login.
  const held=new Set();
  const moves=[];
  for (const item of remote.renames) {
    if ([...base.renames,...local.renames].some(r=>equal(r,item))) continue;
    const chain=moves.find(r=>fold(r.to)===fold(item.from));
    if (chain) chain.to=item.to;
    else moves.push({...item});
  }
  for (const move of moves) {
    if ([...base.renames,...local.renames].some(r=>equal(r,move))) continue;
    const index=body.profiles.findIndex(n=>fold(n)===fold(move.from));
    const collision=body.profiles.some((n,i)=>i!==index && fold(n)===fold(move.to));
    const competing=local.renames.find(r=>fold(r.from)===fold(move.from) && !base.renames.some(b=>equal(b,r)));
    if (collision || competing || held.has(fold(move.from))) {
      conflict('profile',move.from,competing?.to??move.from,move);
      held.add(fold(move.to));
      continue;
    }
    if (index>=0) body.profiles[index]=move.to;
    body.renames.push(move);
    renames.push(move);
  }
  for (const n of remote.profiles)
    if (!held.has(fold(n)) && !body.profiles.some(p=>fold(p)===fold(n))) body.profiles.push(n);

  const containers=[];
  const keys=new Set([...local.containers,...remote.containers].map(c=>c.id));
  const deleted=new Set(body.deleted);
  for (const id of keys) {
    const old=byId(base.containers,id),a=byId(local.containers,id),b=byId(remote.containers,id);
    if (remote.deleted.includes(id)) {
      if (!a || old && equal(a,old)) deleted.add(id);
      else {
        conflict('container',id,a,null);
        containers.push(a);
      }
    } else if (deleted.has(id)) {
      if (b && !equal(b,old)) conflict('container',id,null,b);
    } else if (!a || !b) {
      containers.push(a??b);
    } else {
      const row={...a};
      for (const key of ['name','color','icon','limit','profileName']) {
        if (key==='profileName' && b[key] && held.has(fold(b[key]))) continue;
        row[key]=choose('containerField',id+'/'+key,old?.[key],a[key],b[key]);
      }
      containers.push(row);
    }
  }
  for (const key of remote.deleted) if (!byId(containers,key)) deleted.add(key);
  body.containers=containers;
  body.deleted=[...deleted];

  // Resolve only after container deletions. A legacy writer has no opinion.
  const live=id=>byId(containers,id)?.id??null;
  if (Object.hasOwn(remote,'assignmentDefault')) {
    body.assignmentDefault=choose('preference','assignmentDefault',live(base.assignmentDefault),
      live(local.assignmentDefault),live(remote.assignmentDefault));
  } else if (Object.hasOwn(local,'assignmentDefault')) {
    body.assignmentDefault=live(local.assignmentDefault);
  }

  for (const group of ['assignments','inheritance']) {
    const remaining=new Set(remote[group]),rows=[];
    for (const a of local[group]) {
      const old=byId(base[group],a.id)??base[group].find(r=>ruleKey(r)===ruleKey(a));
      const b=byId(remote[group],a.id)??remote[group].find(r=>ruleKey(r)===ruleKey(a));
      remaining.delete(b);
      const winner=choose(group,a.id,old,a,b,ruleEqual);
      if (winner) rows.push(winner);
    }
    for (const b of remaining) {
      const old=byId(base[group],b.id)??base[group].find(r=>ruleKey(r)===ruleKey(b));
      const winner=choose(group,b.id,old,undefined,b,ruleEqual);
      if (winner) rows.push(winner);
    }
    body[group]=rows;
  }
  return {body:validateSnapshot(body),conflicts,renames};
}

export function resolveChoice(body,conflict,choice) {
  const {group,key,remote,local}=conflict;
  const renames=[];
  if (choice==='remote') {
    if (group==='preference') body[key]=remote;
    else if (group==='containerField') {
      const [id,field]=key.split('/');
      byId(body.containers,id)[field]=remote;
    } else if (group==='container') {
      body.containers=body.containers.filter(c=>c.id!==key);
      if (remote) {
        body.deleted=body.deleted.filter(k=>k!==key);
        body.containers.push(remote);
      } else {
        body.deleted.push(key);
        if (body.assignmentDefault===key) body.assignmentDefault=null;
      }
    } else if (group==='profile') {
      const from=local,to=remote.to;
      if (body.profiles.some(n=>fold(n)===fold(to) && fold(n)!==fold(from)))
        throw Error('Rename the other local profile first to preserve its credentials.');
      const move={from,to};
      renames.push(move);
      body.renames.push(move);
      body.profiles=body.profiles.map(n=>fold(n)===fold(from)?to:n);
      for (const c of body.containers)
        if (c.profileName && fold(c.profileName)===fold(from)) c.profileName=to;
    } else {
      body[group]=body[group].filter(r=>r.id!==key && (!remote || ruleKey(r)!==ruleKey(remote)));
      if (remote) body[group].push(remote);
    }
  }
  return {body:validateSnapshot(body),renames};
}
