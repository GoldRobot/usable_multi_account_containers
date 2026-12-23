import {DEFAULT, hostOf, normalizeHost} from './routing.js';

// proxy.onRequest has no cancel response. Pair an inert endpoint (no
// destination DNS, no default fallback) with blocking onBeforeRequest.
export const quarantine = () => [{type:'socks', host:'127.0.0.1', port:1,
  proxyDNS:true, connectionIsolationKey:'umac-denied'}, null];

export function network(s, id) {
  if (id === DEFAULT) return {profile:null};
  const c = s.containers.find(c=>c.id===id && !c.missing);
  if (!c) return {blocked:'Container unavailable. Check identity mappings.'};
  if (c.profileId === null) return {profile:null};
  const p = s.profiles.find(p=>p.id===c.profileId);
  if (!p) return {blocked:'Missing proxy. Repair the container’s network settings.'};
  if (p.auth !== 'none' && (!p.username || (p.auth==='password' && !p.password)))
    return {blocked:'Enter credentials for this proxy profile.'};
  if (!p.proxyDNS) return {blocked:'Proxy-side DNS is required.'};
  if (['http','https'].includes(p.type) && p.auth==='password' &&
      (p.username.includes(':') || /[^\x20-\x7e]/.test(p.username+p.password)))
    return {blocked:'Basic authentication requires printable ASCII here, with no colon in the username.'};
  return {profile:p};
}

export function proxyFor(p, epoch) {
  if (!p) return undefined; // Only an explicit normal route reaches this branch.
  const socks = p.type==='socks4' || p.type==='socks5';
  if (!p.proxyDNS || (!socks && (!['http','https'].includes(p.type)))) return quarantine();
  const info = {type:p.type==='socks5'?'socks':p.type,host:p.host.replace(/^\[|\]$/g,''),port:p.port,
    connectionIsolationKey:epoch+'-'+p.id};
  if (p.type==='https' && p.auth==='password')
    info.proxyAuthorizationHeader='Basic '+btoa(p.username+':'+p.password);
  if (socks) {
    info.proxyDNS = true;
    if (p.auth!=='none') info.username = p.username;
    if (p.auth==='password') info.password = p.password;
  }
  return [info,null];
}

export function nativeConflict(associations,url) {
  if (associations === null) return 'Cannot verify Firefox site associations. Check container permissions.';
  const host = hostOf(url);
  return associations.some(a=>{
    const site=normalizeHost(a.site);
    return host===site || (a.includeSubdomains && host.endsWith('.'+site));
  }) ? 'Firefox also assigns this site. Review the site in Firefox container settings before proceeding.' : null;
}

export function assess(s,input,decision,associations) {
  const conflict = nativeConflict(associations,input.url);
  const blocked = id => conflict || network(s,id).blocked || null;
  return {...decision,
    allowed:decision.allowed.filter(id=>!blocked(id)),
    routes:decision.routes.map(r=>({...r,blocked:r.blocked || blocked(r.target)}))};
}
