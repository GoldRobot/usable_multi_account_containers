// A network response alone is not a document. In particular, downloads can
// complete in a tab whose displayed URL stays about:blank. Only a matching
// URL change with a successful response can retire a populated source.
const empty = url => ['about:blank','about:newtab','about:home'].includes(url);
const same = (a,b) => a?.split('#')[0] === b?.split('#')[0];

export function transfers({tabs,nav,queue,notice,notify}) {
  const pending=new Map();

  function start(tab,old,record,input,{keepOriginalTab,keepEmptyDestinationTabs,link}) {
    const parent=link ? null : pending.get(old.id);
    const origin=parent?.origin ?? {id:old.id,token:record.token,url:old.url,
      window:old.windowId,active:old.active,link,
      keep:link || (keepOriginalTab && !empty(old.url) && old.cookieStoreId!==tab.cookieStoreId),
      keepEmptyDestinationTabs,
      placeholder:old.url==='about:blank' && old.openerTabId!=null};
    pending.set(tab.id,{origin,url:input.url});
    if (parent) pending.delete(old.id); // Transfer ownership across a redirect chain.
    return parent;
  }

  function release(old) {
    if (!old.link && nav.get(old.id,old.token)?.pending) nav.clear(old.id);
  }

  function forget(id) {
    const p=pending.get(id);
    if (!p) return false;
    pending.delete(id);
    release(p.origin);
    return true;
  }

  function visit({tabId,requestId,input}) {
    const p=pending.get(tabId);
    if (!p) return;
    if (p.requestId===undefined ? !same(input.url,p.url) : requestId!==p.requestId) {
      // The user navigated this tab independently. It is theirs now.
      forget(tabId);
      return;
    }
    p.requestId=requestId;
    p.url=input.url;
    p.response=false;
    p.displayed=false;
  }

  function settle(id,p,committed) {
    queue(async()=>{
      if (pending.get(id)!==p) return;
      const old=p.origin;
      const source=await tabs.get(old.id).catch(()=>null);
      const tab=await tabs.get(id);
      if (pending.get(id)!==p) return;
      if (committed ? !(p.response && p.displayed && same(tab.url,p.url)) :
          (tab.status!=='complete' || tab.url!=='about:blank')) return;
      if (tab.windowId!==old.window || (!committed && tab.active)) return forget(id);
      pending.delete(id);
      const current=()=>source && source.windowId===old.window && source.url===old.url &&
        (old.link || nav.get(old.id,old.token));
      if (!committed) {
        const warning=notice(id);
        if (warning && current()) notify(old.id,warning);
        // A blank result can be a download or a failed navigation. Finish
        // the transfer either way, including removal of a middle-click stub.
        if (!old.keepEmptyDestinationTabs) await tabs.remove(id);
      } else if (current() && (old.link || (old.active && source.active))) {
        await tabs.update(id,{active:true});
      }
      if (!current() || old.link) return release(old);
      if (committed && !old.keep || !committed && old.placeholder && !source.active) {
        await tabs.remove(old.id);
      } else release(old);
    }).catch(()=>forget(id)); // Closing either tab is always allowed.
  }

  function updated(id,change,tab) {
    const p=pending.get(id);
    if (!p) return;
    if (change.url && change.url!=='about:blank') {
      if (!same(change.url,p.url)) return forget(id);
      p.displayed=true;
      if (p.response) settle(id,p,true);
    }
    if (change.status==='complete' && tab.url==='about:blank' && p.requestId!==undefined) {
      // Ignore the initial blank load and give Firefox time to switch
      // processes. Recheck ownership, loading state and URL at cleanup.
      setTimeout(()=>settle(id,p,false),400);
    }
  }

  function response(d) {
    const p=pending.get(d.tabId);
    if (!p || d.type!=='main_frame' || p.requestId!==d.requestId || !same(p.url,d.url)) return;
    p.response=true;
    if (p.displayed) settle(d.tabId,p,true);
  }

  return {start,visit,updated,response,forget};
}
