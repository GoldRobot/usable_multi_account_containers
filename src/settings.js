import {DEFAULT, normalizeHost, validateRules} from './routing.js';

function check(ok, text = 'Invalid settings. Check the file format and field types.') {
  if (!ok) throw new Error(text);
}
function fields(obj, names) {
  check(obj && typeof obj === 'object' && !Array.isArray(obj) &&
    Object.keys(obj).every(k => names.split(' ').includes(k)), 'Unexpected field or invalid object.');
}
function label(s) {
  check(typeof s === 'string' && s.trim() && s.length <= 256 && !/[\x00-\x1f\x7f]/.test(s),
    'Enter a display name without control characters.');
  return s.trim();
}
function id(s) {
  check(typeof s === 'string' && /^[a-z0-9][a-z0-9._-]{0,127}$/i.test(s)
    && s !== 'firefox-private' && s !== DEFAULT && !(s in Object.prototype), 'Invalid identifier.');
  return s;
}
function unique(list) {
  check(Array.isArray(list));
  const keys = new Set(list.map(x => id(x?.id)));
  check(keys.size === list.length, 'Duplicate ID.');
  return keys;
}
export function placeholder(name, key=crypto.randomUUID()) {
  return {id:id(key),name:label(name),type:'socks5',host:'0.0.0.0',port:0,
    auth:'none',proxyDNS:true,unconfigured:true};
}

export function profile(p, importing = false) {
  if (p?.unconfigured===true) {
    const stub=placeholder(p.name,p.id);
    check(Object.keys(p).length===Object.keys(stub).length &&
      Object.entries(stub).every(([k,v])=>p[k]===v),'Invalid unconfigured proxy.');
    return stub;
  }
  fields(p, 'id name type host port auth proxyDNS' + (importing ? '' : ' username password'));
  const {type, port, auth, proxyDNS, username, password} = p;
  check(['http', 'https', 'socks4', 'socks5'].includes(type) && proxyDNS === true,
    'Choose a supported proxy with proxy-side DNS.');
  check(Number.isInteger(port) && port > 0 && port <= 65535, 'Enter a valid proxy port.');
  check(auth === 'none' || auth === (type === 'socks4' ? 'user' : 'password'),
    'SOCKS4a supports a user ID only. Other protocols require both fields for authentication.');
  const result = {id:id(p.id), name:label(p.name), host:normalizeHost(p.host), type, port, auth, proxyDNS};
  if (username !== undefined || password !== undefined) {
    const valid = s => typeof s === 'string' && s && !/[\x00-\x1f\x7f]/.test(s) &&
      new TextEncoder().encode(s).length <= 255;
    check(auth !== 'none' && valid(username) && (auth === 'user' ? password === undefined : valid(password)),
      'Invalid proxy credentials. Check the mode, both fields and the 255-byte limit.');
    result.username = username;
    if (auth === 'password') result.password = password;
  }
  return result;
}
const tabDefaults = {keepOriginalTab:true, keepEmptyDestinationTabs:true};
export const empty = () => ({version:1, ...tabDefaults, containers:[], profiles:[], assignments:[], inheritance:[]});

export function validate(data, importing = false) {
  fields(data, 'version assignmentDefault keepOriginalTab keepEmptyDestinationTabs containers profiles assignments inheritance');
  // Upgrades and older backups may lack either preference.
  const {keepOriginalTab, keepEmptyDestinationTabs} = {...tabDefaults, ...data};
  check(typeof keepOriginalTab === 'boolean' && typeof keepEmptyDestinationTabs === 'boolean');
  check(data.version === 1, 'Expected version 1 settings.');
  const ids = unique(data.containers);
  unique(data.profiles);
  const profiles = data.profiles.map(p => profile(p, importing));
  check(new Set(profiles.map(p=>p.name.toLowerCase())).size === profiles.length, 'Duplicate profile name.');
  const containers = data.containers.map(c => {
    fields(c, 'id name color icon profileId limit missing');
    check(typeof c.limit === 'boolean' && (c.missing === undefined || typeof c.missing === 'boolean'));
    if (c.profileId !== null) id(c.profileId); // Dangling references stay blocked.
    return {...c, name:label(c.name), color:label(c.color), icon:label(c.icon)};
  });
  for (const list of ['assignments','inheritance']) {
    unique(data[list]);
    for (const r of data[list]) fields(r,'id host mode enabled' + (list==='assignments'?' target':''));
  }
  const assignments = validateRules(data.assignments);
  for (const r of assignments) check(r.target === DEFAULT || ids.has(r.target),
    'An assignment lacks a container mapping.');
  const result={version:1, keepOriginalTab, keepEmptyDestinationTabs, containers, profiles, assignments,
    inheritance:validateRules(data.inheritance,false)};
  if (data.assignmentDefault!=null) {
    check(containers.some(c=>!c.missing && c.id===data.assignmentDefault),
      'Choose an available named container for new rules.');
    result.assignmentDefault=data.assignmentDefault;
  }
  return result;
}

export function reconcile(settings, identities) {
  const prior = new Map(settings.containers.map(c => [c.id, c]));
  const containers = identities.map(({cookieStoreId:id,name,color,icon}) => {
    const old = prior.get(id);
    prior.delete(id);
    return {id,name,color,icon,limit:old?.limit ?? false,profileId:old?.profileId ?? null};
  });
  for (const c of prior.values()) if (settings.assignments.some(r=>r.target===c.id) || c.profileId || c.limit)
    containers.push({...c,missing:true});
  // A deleted identity may remain as a blocked rule target, never as a suggestion.
  const assignmentDefault=containers.find(c=>!c.missing && c.id===settings.assignmentDefault)?.id;
  return validate({...settings,containers,assignmentDefault});
}

export function backup(settings) {
  const {profiles,...rest} = validate(settings);
  // Construct the transport format by inclusion. Never look up credentials at restore.
  return {...rest, profiles:profiles.map(({id,name,type,host,port,auth,proxyDNS,unconfigured}) =>
    unconfigured ? placeholder(name,id) : {id,name,type,host,port,auth,proxyDNS})};
}

export function preview(old, data) {
  const clean = validate(data,true);
  const changes = ['Replace all rules and profiles. Unmapped Firefox identities and site data remain.'];
  changes.push('Keep original tab when switching containers · '+(clean.keepOriginalTab?'on':'off'));
  changes.push('Keep empty destination tabs open · '+(clean.keepEmptyDestinationTabs?'on':'off'));
  const preferred=clean.containers.find(c=>c.id===clean.assignmentDefault);
  changes.push('New rule default · '+(preferred ? preferred.name+' · use its chosen mapping' : 'None'));
  for (const key of ['assignments','inheritance','profiles']) {
    changes.push(key+' · '+old[key].length+' → '+clean[key].length);
    for (const row of clean[key]) {
      const match = old[key].find(r=>key==='profiles' ? r.id===row.id || r.name===row.name :
        r.host===row.host && r.mode===row.mode);
      if (match) changes.push('Replace '+(row.name || row.mode+' '+row.host));
    }
  }
  for (const p of clean.profiles) if (p.auth !== 'none') changes.push(p.name+' requires fresh credentials.');
  for (const c of clean.containers) if (c.profileId && !clean.profiles.some(p=>p.id===c.profileId))
    changes.push(c.name+' has a missing profile and will be blocked.');
  return {backup:clean,changes};
}

export async function restore(old, data, mapping, identities, commit) {
  const clean = validate(data,true);
  check(mapping && typeof mapping==='object' && !Array.isArray(mapping));
  const used = new Set();
  for (const c of clean.containers) {
    check(Object.hasOwn(mapping,c.id),'Choose a mapping for every imported container.');
    const dest = mapping[c.id];
    if (dest === 'create') continue;
    check(old.containers.some(x=>x.id===dest && !x.missing) && !used.has(dest),
      'Use different, existing containers for each mapping.');
    used.add(dest);
  }
  check(Object.keys(mapping).length === clean.containers.length);
  const created = [];
  try {
    const map = new Map();
    const mapped = [];
    for (const c of clean.containers) {
      let dest = mapping[c.id];
      if (dest === 'create') {
        const {name,color,icon} = c;
        dest = (await identities.create({name,color,icon})).cookieStoreId;
        created.push(dest);
      }
      map.set(c.id,dest);
      mapped.push({...c,id:dest,missing:false});
    }
    const kept = old.containers.filter(c=>!c.missing && !used.has(c.id));
    // Keep an unmapped container's security policy. Do not bind it to a
    // different imported proxy which happens to have the same identifier.
    const retain = old.profiles.filter(p=>kept.some(c=>c.profileId===p.id));
    const collisions = kept.some(c=>c.profileId && clean.profiles.some(p=>p.id===c.profileId)) ||
      mapped.some(c=>c.profileId && retain.some(p=>p.id===c.profileId));
    check(!collisions && !retain.some(p=>clean.profiles.some(q=>q.name.toLowerCase()===p.name.toLowerCase())),
      'A retained container uses a conflicting profile. Explicitly map that container or resolve the profile first.');
    const assignments = clean.assignments.map(r=>({...r,target:r.target===DEFAULT?DEFAULT:map.get(r.target)}));
    const assignmentDefault=map.get(clean.assignmentDefault);
    const next = reconcile({...clean, assignmentDefault, assignments, containers:[...kept,...mapped],
      profiles:[...retain,...clean.profiles]},await identities.query({}));
    check(mapped.every(c=>next.containers.some(x=>x.id===c.id && !x.missing)), 'Container disappeared. Review mappings.');
    await commit(next);
  } catch (error) {
    const results = await Promise.allSettled(created.map(cid=>identities.remove(cid)));
    if (results.some(r=>r.status==='rejected')) throw Error('Restore failed. Check for newly created empty identities.');
    throw error;
  }
}
