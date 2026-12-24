import {DEFAULT} from './routing.js';

// Firefox supplies a platform-specific string. Only diagnostic identifiers
// belong in a badge title, never an exception, URL or proxy credentials.
const errors = {
  NS_ERROR_NET_RESET:'The connection was reset.',
  NS_ERROR_NET_INTERRUPT:'The connection was interrupted.',
  NS_ERROR_NET_TIMEOUT:'The request timed out.',
  NS_ERROR_NET_PARTIAL_TRANSFER:'The connection closed before the response finished.',
  NS_ERROR_UNKNOWN_HOST:'Firefox could not resolve the site name.',
  NS_ERROR_UNKNOWN_PROXY_HOST:'Firefox could not resolve the proxy name.',
  NS_ERROR_PROXY_CONNECTION_REFUSED:'The proxy refused the connection.',
  NS_ERROR_CONNECTION_REFUSED:'The connection was refused.',
  NS_ERROR_OFFLINE:'Firefox is offline.',
  NS_ERROR_NET_INADEQUATE_SECURITY:'The server’s security settings are incompatible with Firefox.',
  NS_ERROR_REDIRECT_LOOP:'Firefox stopped a redirect loop.',
  NS_ERROR_BLOCKED_BY_POLICY:'A browser policy blocked this request.'
};
export function requestFailure(code) {
  if (typeof code!=='string' || !/^(?:[A-Z][A-Z0-9_]{1,95}|0x[0-9a-fA-F]{1,8})$/.test(code))
    return 'The page request failed. Firefox supplied no recognizable error code.';
  const reason=errors[code] ?? (/^(?:SSL_|SEC_|MOZILLA_PKIX_)/.test(code)
    ? 'Firefox reported a secure connection or certificate error.' : 'The page request failed.');
  return reason+' ('+code+')';
}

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
  if (p.unconfigured || !p.port) return {blocked:'Needs configuration. Set up '+p.name+' on this computer.'};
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
  if (p.unconfigured || !p.port || !p.proxyDNS || (!socks && (!['http','https'].includes(p.type)))) return quarantine();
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

export function assess(s,decision,associations) {
  const blocked = id => associations === null
    ? 'Cannot verify Firefox site associations. Check container permissions.'
    : network(s,id).blocked || null;
  return {...decision,
    allowed:decision.allowed.filter(id=>!blocked(id)),
    routes:decision.routes.map(r=>({...r,blocked:r.blocked || blocked(r.target)}))};
}
