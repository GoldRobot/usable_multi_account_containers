import {DEFAULT, decide, hostOf, normalizeHost, savedMatches} from './routing.js';
import {Navigation} from './navigation.js';
import {network, assess, proxyFor, quarantine, requestFailure} from './network.js';

export function web(url) {
  try { hostOf(url); return url; } catch { return null; }
}
const same = (a,b) => a?.split('#')[0] === b?.split('#')[0];

export function controller(model, effects) {
  const nav = new Navigation();
  const requests = new Map(), stores = new Map(), openers = new Map(), armed = new Map();
  const test = (input, s=model.settings, decision=decide(s,input,model.associations ?? [])) =>
    assess(s,decision,model.associations);
  // Only explicit tester requests collect every saved match. Navigation takes
  // the existing winner-only path, including the same proxy assessment.
  function offline(input, associations=model.associations) {
    const s=model.settings;
    const decision=decide(s,input,associations ?? []);
    const firefox=decision.routes[0].native ?? null;
    const manual=!firefox && decision.allowed.includes(input.manual);
    return {...assess(s,decision,associations),matches:{firefox,manual,...savedMatches(s,hostOf(input.url))}};
  }
  function batch(inputs,revision) {
    if (revision!==model.revision) throw Error('Settings changed. Check the list again.');
    // The list normally tests each stored hostname exactly once. Index direct
    // hits so a large list does not repeatedly parse every Firefox hostname.
    const direct=new Map();
    for (const entry of model.associations ?? []) {
      let site;
      try { site=normalizeHost(entry.site); } catch { continue; }
      if (!direct.has(site)) direct.set(site,[entry]);
    }
    return {revision,results:inputs.map(input=>offline(input,direct.get(hostOf(input.url))))};
  }
  function arm(id,input,target) {
    nav.arm(id,input,target);
    armed.set(id,model.revision);
  }
  function disarm(id) {
    nav.disarm(id);
    armed.delete(id);
  }
  const channelEpoch = d => d.tabId===-1
    ? 'umac-background-'+model.epoch+'-'+d.cookieStoreId : model.epoch;
  // A tabless channel already has a cookie store. Only its network route
  // can change. Re-evaluate the destination on each default-store hop.
  function channelNetwork(d) {
    const s = model.settings, actual = d.cookieStoreId;
    if (model.paused || !s || !actual || d.type==='speculative') return {blocked:true};
    if (d.tabId!==-1 || actual!==DEFAULT) return network(s,actual);
    if (model.associations===null) return {blocked:true};
    const url = d.url.replace(/^ws(s?):/i,'http$1:');
    if (!web(url)) return {blocked:true};
    const [route] = decide(s,{url,sourceId:DEFAULT},model.associations).routes;
    return route.blocked ? {blocked:route.blocked} : network(s,route.target);
  }
  function inspect(d) {
    if (model.paused || !model.settings) return {deny:true};
    const s = model.settings, actual = d.cookieStoreId;
    if (d.type==='speculative' || !actual) return {deny:true};
    const existing = requests.get(d.requestId);
    if (existing && existing.url===d.url && existing.tabId===d.tabId) {
      if (existing.revision!==model.revision || existing.actual!==actual ||
          existing.method!==d.method || existing.type!==d.type) return {deny:true};
      return existing;
    }
    const binding = {requestId:d.requestId,tabId:d.tabId,actual,revision:model.revision,
      url:d.url,type:d.type,method:d.method};
    if (d.tabId===-1 || d.type!=='main_frame') {
      const conn = channelNetwork(d);
      const entry = {...binding,deny:!!conn.blocked,profile:conn.profile,error:conn.blocked};
      requests.set(d.requestId,entry);
      return entry;
    }
    const {tabId:id,requestId,url,method='UNKNOWN'} = d;
    const last = nav.get(id);
    const forced = nav.consume(id,url,method);
    const armedAt = armed.get(id);
    armed.delete(id);
    const opener = openers.get(id);
    openers.delete(id);
    // An opener applies only to the initial request. Each redirect uses
    // the previous hop's effective container, including before a tab loads.
    let input;
    if (forced) input = forced.input;
    else if (last?.pending && last.requestId===requestId) {
      input = last.redirected && same(last.input.url,url) ? last.input :
        {url,sourceId:last.target};
    } else {
      input = {url,sourceId:opener ?? actual};
    }
    const decision = test(input);
    const [chosen] = decision.routes;
    const reason = armedAt!==undefined && (!forced || armedAt!==model.revision) ?
      'The requested route changed. Review the destination again.' :
      forced && forced.target!==chosen.target ? 'The chosen route is no longer permitted.' : chosen.blocked;
    const target = chosen.target;
    const record = nav.begin(id,requestId,input,target,method);
    effects.visit?.(record);
    const deny = !!reason || actual!==target;
    const entry = {...binding,record,decision,deny,
      error:reason,profile:deny?null:network(s,target).profile};
    requests.set(requestId,entry);
    return entry;
  }
  function proxy(d) {
    // Firefox may expose only the proxy event for browser-owned requests
    // (including XPI downloads). Never retain those URLs awaiting completion.
    if (d.tabId===-1) {
      const conn = channelNetwork(d);
      return conn.blocked ? quarantine() : proxyFor(conn.profile,channelEpoch(d));
    }
    const x = inspect(d);
    return x.deny ? quarantine() : proxyFor(x.profile,model.epoch);
  }
  function before(d) {
    const x = inspect(d);
    if (!x.deny) {
      // Firefox reports the selected route. Check it independently of when
      // the proxy callback ran, including after a worker hands back a page.
      if (x.profile && !matches(x.profile,d)) return cancel(d);
      if (d.tabId===-1 && !x.profile && d.proxyInfo?.connectionIsolationKey?.startsWith('umac-'))
        return cancel(d);
      return {};
    }
    if (x.error && d.tabId>=0) effects.notify(d.tabId,x.error,true);
    if (x.record && !x.handled && !x.error) {
      x.handled = x.record.method==='GET';
      if (!x.handled) effects.notify(d.tabId,'Cannot transfer this form. Resubmit in the intended container.');
      else effects.route(x);
    }
    return {cancel:true};
  }
  function cancel(d) {
    const x=requests.get(d.requestId);
    if (x) x.refused=true;
    effects.notify(d.tabId,'Proxy identity could not be verified. Close the tab and check the profile.',true);
    return {cancel:true};
  }
  function matches(profile,d) {
    const p=d.proxyInfo;
    const expected=proxyFor(profile,channelEpoch(d))[0];
    return p && p.host===expected.host && p.port===expected.port && p.type===expected.type &&
      p.connectionIsolationKey===expected.connectionIsolationKey &&
      (!expected.proxyDNS || p.proxyDNS===true);
  }
  function headers(d) {
    const x=requests.get(d.requestId);
    const current=channelNetwork(d);
    if (current.blocked || (x && (x.deny || x.revision!==model.revision ||
        x.actual!==d.cookieStoreId || x.tabId!==d.tabId || x.type!==d.type ||
        x.method!==d.method || !same(x.url,d.url)))) return cancel(d);
    if (!current.profile) return {};
    if (x?.profile?.id!==current.profile.id || !matches(current.profile,d)) return cancel(d);
    const p=current.profile;
    if (!Array.isArray(d.requestHeaders)) return cancel(d);
    const isAuth=h=>h.name.toLowerCase()==='proxy-authorization';
    const cached=d.requestHeaders.filter(isAuth);
    if (!['http','https'].includes(p.type) || p.auth==='none')
      return cached.length ? cancel(d) : {};
    // Firefox caches 407 responses by endpoint, independent of container.
    // Never enter that cache. Bind Basic to this exact verified proxy channel.
    if (!/^https?:/.test(d.url)) return cancel(d);
    const expected='Basic '+btoa(p.username+':'+p.password);
    if (p.type==='https') {
      // The TLS proxy path uses Firefox's proxy-specific field. Its value
      // can be shadowed by Firefox's own proxy authentication cache.
      if (cached.length!==1 || cached[0].value!==expected) return cancel(d);
      return {};
    }
    const requestHeaders=d.requestHeaders.filter(h=>!isAuth(h));
    requestHeaders.push({name:'Proxy-Authorization',value:expected});
    return {requestHeaders};
  }
  function auth(d) {
    if (!d.isProxy) return {};
    const x=requests.get(d.requestId);
    const current=channelNetwork(d);
    if (!current.profile && !current.blocked && !x?.profile && !model.paused) return {};
    const p=current.profile;
    const verified=x && !x.deny && !model.paused && x.revision===model.revision &&
      x.tabId===d.tabId && x.actual===d.cookieStoreId && same(x.url,d.url) &&
      p && p.id===x.profile?.id && d.challenger?.host===p.host.replace(/^\[|\]$/g,'') &&
      d.challenger?.port===p.port && d.scheme?.toLowerCase()==='basic';
    if (x) x.refused=true;
    effects.notify(d.tabId, verified ? 'Proxy refused the login. Check the Basic credentials. No retry.' :
      'Unexpected proxy challenge. Verify the endpoint and authentication mode.',true);
    return {cancel:true};
  }
  function end(d,ok) {
    if (d.incognito) return;
    const old = requests.get(d.requestId);
    if (!old || old.tabId!==d.tabId || !same(old.url,d.url)) return;
    requests.delete(d.requestId);
    if (!old.record || old.handled) return; // The replacement owns this token until resolved.
    const failed=!ok && !old.deny && !old.refused && d.error!=='NS_BINDING_ABORTED';
    const failure=failed ? {profileId:old.profile?.id ?? null,revision:old.revision} : null;
    if (!nav.finish(d.tabId,d.requestId,ok,old.record.token,failure)) return;
    if (failed) effects.notify(d.tabId,requestFailure(d.error),true);
    if (ok && !old.deny && !old.refused) effects.recovered?.(d.tabId);
  }
  function redirect(d) {
    if (d.incognito || d.type!=='main_frame') return;
    const old=requests.get(d.requestId);
    // Firefox can ask for the next hop's proxy before reporting this
    // redirect. A late event must not discard the new hop's verified proxy.
    if (!old || !same(old.url,d.url) || old.tabId!==d.tabId ||
        old.deny || !old.record || !nav.get(d.tabId,old.record.token)) return;
    // A service worker can return this very request to the network. Retain
    // its source, one-time choice and revision. Both route checks still run.
    if (d.statusCode===0 && old.url===d.url && d.redirectUrl===d.url) return;
    requests.delete(d.requestId);
    if (!web(d.redirectUrl)) return nav.clear(d.tabId);
    const record = nav.redirect(d.tabId,d.requestId,d.redirectUrl);
    if (record) record.redirected=true;
  }
  function remember(tab) {
    if (!tab.incognito && tab.cookieStoreId && tab.cookieStoreId!=='firefox-private')
      stores.set(tab.id,tab.cookieStoreId);
  }
  function created(tab) {
    if (tab.incognito) return;
    remember(tab);
    const opener = stores.get(tab.openerTabId);
    if (opener) openers.set(tab.id,opener);
  }
  function close(id) {
    nav.clear(id);
    armed.delete(id);
    stores.delete(id);
    openers.delete(id);
    for (const [k,v] of requests) if (v.tabId===id) requests.delete(k);
  }
  return {nav,test,offline,batch,arm,disarm,proxy,before,headers,auth,end,redirect,created,remember,close};
}
