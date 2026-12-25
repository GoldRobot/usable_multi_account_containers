// A network response alone is not a document. In particular, downloads can
// complete in a tab whose displayed URL stays about:blank. Only a matching
// URL change with a successful response can retire a populated source.
const empty = url => ['about:blank','about:newtab','about:home'].includes(url);
const same = (a,b) => a?.split('#')[0] === b?.split('#')[0];

export function transfers({tabs,nav,queue,notice,notify}) {
  const pending=new Map();
  // Only fresh about:blank tabs can be Firefox's middle-click placeholders.
  // No opener is required for toolbar bookmarks. Expiry only removes eligibility.
  const fresh=new Map();
  function watch({id,windowId,cookieStoreId,active},token) {
    const entry={window:windowId,store:cookieStoreId,token,startedActive:!token && active===true};
    fresh.set(id,entry);
    setTimeout(()=>{if (fresh.get(id)===entry) fresh.delete(id);},1500);
  }

  function created(tab) {
    if (!tab.incognito && !tab.pinned && tab.url==='about:blank' && tab.cookieStoreId) watch(tab);
  }

  function changed(id) {
    const entry=fresh.get(id);
    if (entry) entry.changed=true;
    // User interaction with a destination also ends automatic cleanup.
    if (pending.has(id)) forget(id);
  }

  function activated({tabId:id,windowId,previousTabId}) {
    // Firefox can deliver the first activation after the GET. Once focus
    // has left the new tab, a return is always a user selection.
    for (const [other,item] of fresh) {
      if (other!==id && item.startedActive &&
          (other===previousTabId || windowId==null || item.window===windowId)) item.selected=true;
    }
    const entry=fresh.get(id);
    if (entry && !entry.selected && (!entry.token ||
        (entry.startedActive && windowId!=null && entry.window===windowId))) {
      entry.selected=true;
      return;
    }
    const p=pending.get(id);
    if (p?.activating) p.activating=false;
    else changed(id);
  }

  function start(tab,old,record,input,{keepOriginalTab,keepEmptyDestinationTabs,link,automatic}) {
    fresh.delete(tab.id);
    const parent=link ? null : pending.get(old.id);
    // After an early handoff a redirect may itself need another container.
    // The provisional destination takes the place of the original blank.
    const onward=automatic && parent?.origin.retired && old.url==='about:blank' && !old.pinned;
    if (onward) watch(old,record.token);
    const early=automatic && fresh.get(old.id)?.token===record.token;
    const origin=parent && !onward ? parent.origin : {id:old.id,token:record.token,url:old.url,
      window:old.windowId,active:old.active,link,
      keep:link || (keepOriginalTab && !empty(old.url) && old.cookieStoreId!==tab.cookieStoreId),
      keepEmptyDestinationTabs,
      retired:!!early,
      placeholder:old.url==='about:blank' && old.openerTabId!=null};
    pending.set(tab.id,{origin,url:input.url});
    if (parent) pending.delete(old.id); // Transfer ownership across a redirect chain.
    return {parent,early};
  }

  // Called only after Firefox accepts the destination URL. The ordinary
  // response handlers must never reclaim a placeholder after this attempt.
  async function handoff(tab,old,record) {
    const p=pending.get(tab.id);
    if (!p) return;
    function valid() {
      const entry=fresh.get(old.id);
      return p===pending.get(tab.id) && nav.get(old.id,record.token) &&
        entry?.token===record.token && !entry.changed &&
        entry.window===old.windowId && entry.store===old.cookieStoreId;
    }
    async function owned(sourceActive,destActive) {
      const [source,dest]=await Promise.all([tabs.get(old.id),tabs.get(tab.id)]);
      return valid() && source.url==='about:blank' &&
        !source.pinned && source.windowId===old.windowId && source.active===sourceActive &&
        source.cookieStoreId===old.cookieStoreId && dest.windowId===old.windowId &&
        dest.cookieStoreId===tab.cookieStoreId && !dest.pinned &&
        (dest.url==='about:blank' || same(dest.url,p.url)) && dest.active===destActive;
    }
    if (!await owned(old.active,false)) return;
    if (old.active) {
      p.activating=true;
      await tabs.update(tab.id,{active:true});
      if (!await owned(false,true)) return;
    }
    if (valid()) await tabs.remove(old.id);
  }

  function release(old) {
    if (!old.link && nav.get(old.id,old.token)?.pending) nav.clear(old.id);
  }

  function forget(id) {
    fresh.delete(id);
    const p=pending.get(id);
    if (!p) return false;
    pending.delete(id);
    release(p.origin);
    return true;
  }

  function visit({tabId,requestId,input,token,method,target}) {
    const p=pending.get(tabId);
    const entry=fresh.get(tabId);
    if (entry) {
      if (p || entry.token || method!=='GET' || target===entry.store) fresh.delete(tabId);
      else entry.token=token;
    }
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
      const source=old.retired ? null : await tabs.get(old.id).catch(()=>null);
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
    if (change.pinned!==undefined) changed(id);
    if (change.url && change.url!=='about:blank' && fresh.has(id)) {
      // Firefox can create an empty tab before showing its actual New Tab page.
      if (fresh.get(id).token) changed(id);
      else fresh.delete(id);
    }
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

  return {created,changed,activated,start,handoff,visit,updated,response,forget};
}
