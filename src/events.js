import {DEFAULT, decide, firefoxAssignment, hostOf} from './routing.js';
import {Navigation} from './navigation.js';
import {network, assess, proxyFor, quarantine} from './network.js';

export function web(url) {
  try { hostOf(url); return url; } catch { return null; }
}
const startPage = url => url==='about:newtab' || url==='about:home';
const same = (a,b) => a?.split('#')[0] === b?.split('#')[0];

export function controller(model, effects) {
  const nav = new Navigation();
  const requests = new Map(), committed = new Map(), openers = new Map(), armed = new Map();
  const test = (input, s=model.settings, decision=decide(s,input,model.associations ?? [])) =>
    assess(s,decision,model.associations);
  function arm(id,input,target) {
    nav.arm(id,input,target);
    armed.set(id,model.revision);
  }
  function inspect(d) {
    if (model.paused || !model.settings) return {deny:true};
    const s = model.settings, actual = d.cookieStoreId;
    if (d.type==='speculative' || d.tabId < 0 || !actual) {
      // Speculation and unattributed background work cannot initiate a prompt.
      return {deny: d.type==='speculative' || !actual || actual!==DEFAULT ||
        s.assignments.some(r=>r.enabled) || s.containers.some(c=>c.profileId) ||
        (model.associations?.length && !!firefoxAssignment(model.associations,hostOf(d.url)))};
    }
    const existing = requests.get(d.requestId);
    if (existing && existing.url===d.url && existing.tabId===d.tabId) {
      if (existing.revision!==model.revision || existing.actual!==actual ||
          existing.method!==d.method || existing.type!==d.type) return {deny:true};
      return existing;
    }
    const binding = {requestId:d.requestId,tabId:d.tabId,actual,revision:model.revision,
      epoch:model.epoch,url:d.url,type:d.type,method:d.method};
    if (d.type!=='main_frame') {
      const conn = network(s,actual);
      const entry = {...binding,deny:!!conn.blocked,profile:conn.profile,error:conn.blocked};
      requests.set(d.requestId,entry);
      return entry;
    }
    const {tabId:id,requestId,url,method} = d;
    const last = nav.get(id);
    const forced = nav.consume(id,url,method);
    const armedAt = armed.get(id);
    armed.delete(id);
    const hadOpener = openers.has(id);
    const opener = openers.get(id);
    openers.delete(id);
    // A preloaded Firefox start page can appear only in tabs.onCreated.
    // Its store is evidence for one navigation, never for a generic blank tab.
    const previous = committed.get(id);
    if (previous?.start) committed.delete(id);
    let input;
    if (forced) input = forced.input;
    else if (last?.pending && last.requestId===requestId) {
      input = last.redirected && same(last.input.url,url) ? last.input :
        {url,sourceId:last.target,sourceUrl:last.input.url,action:'page'};
    } else if (previous?.id===actual && !hadOpener && method==='GET' &&
               !d.originUrl && !d.documentUrl) {
      // Firefox reports 'typed' only after the network decision. Use the
      // address-bar policy for source-free GETs in a known tab.
      input = {url,sourceId:actual,sourceUrl:null,action:'typed'};
    } else {
      const origin = web(d.originUrl) || web(d.documentUrl);
      const source = opener || (previous?.start ? null : previous);
      input = {url, sourceId:source?.id ?? (origin || actual!==DEFAULT ? actual : null), sourceUrl:origin || source?.url || null,
        action:origin || opener || method!=='GET' ? 'page' : 'unknown'};
    }
    const decision = test(input);
    const chosen = forced ? decision.routes.find(r=>r.target===forced.target) :
      decision.confirm ? null : decision.routes[0];
    const reason = armedAt!==undefined && (!forced || armedAt!==model.revision) ?
      'The requested route changed. Review the destination again.' :
      forced && !chosen ? 'The chosen route is no longer permitted.' :
      decision.routes.every(r=>r.blocked) ? decision.routes[0].blocked : chosen?.blocked;
    const target = chosen?.target ?? actual;
    const record = nav.begin(id,requestId,input,target,method);
    const deny = !!reason || !chosen || actual!==target;
    const entry = {...binding,record,decision,deny,
      error:reason,profile:deny?null:network(s,target).profile};
    requests.set(requestId,entry);
    return entry;
  }
  function proxy(d) {
    const x = inspect(d);
    x.proxySeen=true;
    return x.deny ? quarantine() : proxyFor(x.profile,model.epoch);
  }
  function before(d) {
    const x = inspect(d);
    if (!x.deny) {
      if (x.profile && (!x.proxySeen || !matches(x,d))) return cancel(d);
      return {};
    }
    if (x.error && d.tabId>=0) effects.notify(d.tabId,x.error);
    if (x.record && !x.handled && !x.error) {
      x.handled = x.record.method==='GET';
      if (!x.handled) effects.notify(d.tabId,'Cannot transfer this form. Resubmit in the intended container.');
      else effects.route(x);
    }
    return {cancel:true};
  }
  function cancel(d) {
    effects.notify(d.tabId,'Proxy identity could not be verified. Close the tab and check the profile.');
    return {cancel:true};
  }
  function matches(x,d) {
    const p=d.proxyInfo;
    const expected=proxyFor(x.profile,x.epoch)[0];
    return p && p.host===expected.host && p.port===expected.port && p.type===expected.type &&
      p.connectionIsolationKey===expected.connectionIsolationKey &&
      (!expected.proxyDNS || p.proxyDNS===true);
  }
  function headers(d) {
    const x=requests.get(d.requestId);
    const current=network(model.settings,d.cookieStoreId);
    if (model.paused || current.blocked || (x && x.revision!==model.revision)) return cancel(d);
    if (!current.profile) return {};
    if (!x || x.deny || !x.proxySeen || x.tabId!==d.tabId || x.actual!==d.cookieStoreId ||
        !same(x.url,d.url) || x.profile?.id!==current.profile.id || !matches(x,d)) return cancel(d);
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
    const current=network(model.settings,d.cookieStoreId);
    if (!current.profile && !current.blocked && !x?.profile && !model.paused) return {};
    const p=current.profile;
    const verified=x && !x.deny && !model.paused && x.revision===model.revision &&
      x.tabId===d.tabId && x.actual===d.cookieStoreId && same(x.url,d.url) &&
      p && p.id===x.profile?.id && d.challenger?.host===p.host.replace(/^\[|\]$/g,'') &&
      d.challenger?.port===p.port && d.scheme?.toLowerCase()==='basic';
    effects.notify(d.tabId, verified ? 'Proxy refused the login. Check the Basic credentials. No retry.' :
      'Unexpected proxy challenge. Verify the endpoint and authentication mode.');
    return {cancel:true};
  }
  function end(d,ok) {
    if (d.incognito) return;
    const old = requests.get(d.requestId);
    if (!old || !same(old.url,d.url)) return;
    requests.delete(d.requestId);
    if (!old.record || old.handled) return; // Choice/replacement owns this token until resolved.
    const current = nav.finish(d.tabId,d.requestId,ok,old.record.token);
    if (current && !ok && !old.error && old.profile && d.error!=='NS_BINDING_ABORTED')
      effects.notify(d.tabId,'Request failed. Check proxy reachability, authentication and DNS. No alternate route was requested.');
  }
  function redirect(d) {
    if (d.incognito || d.type!=='main_frame') return;
    const old=requests.get(d.requestId);
    if (!old || old.deny || !old.record || !nav.get(d.tabId,old.record.token)) return;
    requests.delete(d.requestId);
    if (!web(d.redirectUrl)) return nav.clear(d.tabId);
    const record = nav.redirect(d.tabId,d.requestId,d.redirectUrl);
    if (record) record.redirected=true;
  }
  function created(tab) {
    if (tab.incognito) return;
    if (tab.openerTabId!=null) {
      const opener=committed.get(tab.openerTabId);
      openers.set(tab.id,opener?.url ? opener : null);
    } else if (startPage(tab.url)) {
      commit(tab.id,tab.cookieStoreId,tab.url);
    }
  }
  function commit(id,store,url) {
    if (store==='firefox-private') return;
    if (web(url)) committed.set(id,{id:store,url});
    else if (startPage(url)) committed.set(id,{id:store,start:true});
    else committed.delete(id);
  }
  function close(id) {
    nav.clear(id);
    armed.delete(id);
    committed.delete(id);
    openers.delete(id);
    for (const [k,v] of requests) if (v.tabId===id) requests.delete(k);
  }
  return {nav,test,arm,proxy,before,headers,auth,end,redirect,created,commit,close};
}
