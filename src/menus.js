import {Navigation} from './navigation.js';
import {web} from './events.js';

// Use the same live popup document for previews. Only an opaque handle goes
// in the URL. A link owns a separate decision and never mutates its opener.
export function menus(b, api) {
  const handles=new Map();
  for (const [id,title] of [['once','Reopen once…'],['assign','Assign and reopen…']]) {
    b.menus.create({id,title,contexts:['tab','link'],enabled:false});
  }
  b.menus.onShown.addListener(async(info,tab)=>{
    if (!tab || tab.incognito) return;
    try {
      const current=info.linkUrl ? null : await api.current(tab.id);
      const url=web(info.linkUrl || current?.url);
      const available=!!url && !current?.blocked;
      const allowed=current?.allowed ?? (available?api.engine.test({
        sourceId:tab.cookieStoreId,sourceUrl:web(tab.url),action:'page',url
      }).allowed:[]);
      await b.menus.update('once',{enabled:available && !!allowed.length});
      await b.menus.update('assign',{enabled:available});
      await b.menus.refresh();
    } catch { /* Click handling always revalidates the target. */ }
  });
  b.menus.onClicked.addListener(async(info,tab)=>{
    if (!tab || tab.incognito || !['once','assign'].includes(info.menuItemId)) return;
    const key=crypto.randomUUID();
    try {
      const item={tabId:tab.id,kind:info.menuItemId};
      if (info.linkUrl) {
        const input={sourceId:tab.cookieStoreId,sourceUrl:web(tab.url),action:'page',url:info.linkUrl};
        item.nav=new Navigation();
        item.source=tab.url;
        item.record=item.nav.begin(tab.id,key,input,tab.cookieStoreId);
      }
      handles.set(key,item);
      const view=await b.tabs.create({windowId:tab.windowId,url:b.runtime.getURL('ui/popup.html#'+key)});
      item.viewId=view.id;
    } catch {
      handles.delete(key);
      api.notify(tab.id,'This destination is unavailable for reopening.');
    }
  });
  b.tabs.onRemoved.addListener(id=>{
    for (const [key,item] of handles) if (id===item.viewId || id===item.tabId) handles.delete(key);
  });
  return async (message,sender)=>{
    const item=handles.get(message.menu);
    if (!item || (item.viewId && item.viewId!==sender.tab?.id)) throw Error('This menu has expired.');
    const {tabId,record,kind}=item;
    const tab=await api.normalTab(tabId);
    if (record && tab.url!==item.source) throw Error('The source has changed. Open the link menu again.');
    if (message.op==='current') {
      const current=await api.current(tabId);
      if (record) Object.assign(current,{token:record.token,url:record.input.url,pending:false,blocked:null,
        allowed:api.engine.test(record.input).allowed});
      return {...current,kind};
    }
    const m={...message,tabId};
    if (!['plan','execute'].includes(m.op) || m.command?.kind!==kind) throw Error('Invalid menu operation.');
    if (m.op==='plan') return api.plan(m,item.nav).decision;
    handles.delete(message.menu);
    return api.execute(m,item.nav);
  };
}
