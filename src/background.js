import {menus} from './menus.js';
import {DEFAULT, hostOf} from './routing.js';
import {controller,web} from './events.js';
import {empty,reconcile,validate,backup,preview,restore} from './settings.js';
import {network} from './network.js';
import {nameOf,profileOf} from './ui/model.js';

const b=browser, identities=b.contextualIdentities;
const model={settings:null,revision:0,associations:null,paused:true};
const notices=new Map(), undo=new Map(), locks=new Set(), choices=new Map();
const filter={urls:['<all_urls>']};
let fatal='', tail=Promise.resolve();
function queue(fn) {
  const operation=tail.then(fn);
  tail=operation.catch(()=>{});
  return operation;
}
function notify(tabId,message) {
  if (tabId<0) return;
  if (message) notices.set(tabId,message);
  else notices.delete(tabId);
  b.browserAction.setBadgeText({tabId,text:message?'!':''}).catch(()=>{});
  b.browserAction.setTitle({tabId,title:message || 'Usable Multi-Account Containers'}).catch(()=>{});
}
function route({tabId,record,decision,revision}) {
  // Cancel the original channel first. Starting a new tab must not be
  // awaited inside Firefox's blocking network callback.
  queue(async()=>{
    if (!engine.nav.get(tabId,record.token) || model.revision!==revision) return;
    if (decision.confirm) await prompt(record);
    else await replace(record,record.input,decision.routes[0].target);
  }).catch(()=>notify(tabId,'Routing stopped. Check container and network settings, then retry.'));
}
const engine=controller(model,{route,notify});
const {nav}=engine;
Object.assign(guard,engine,{fault:id=>notify(id,'Routing stopped. Review settings and permissions.')});

function activate(settings) {
  model.settings=settings;
  model.epoch=crypto.randomUUID();
  model.revision++;
}
async function save(settings,verify=()=>true) {
  const next=validate(settings);
  if (!verify()) throw Error('The destination changed. Review it again.');
  model.paused=true;
  try {
    await b.storage.local.set({settings:next});
    if (!verify()) {
      await b.storage.local.set({settings:model.settings});
      throw Error('Destination changed while saving. No rule applied.');
    }
    activate(next);
  } finally { model.paused=!!fatal; }
}
async function sync(initial=false) {
  try {
    const [list,assoc,stored,granted]=await Promise.all([identities.query({}),
      identities.querySiteAssociations({}), initial?b.storage.local.get('settings'):null,
      b.permissions.contains({permissions:['proxy','webRequest','webRequestBlocking'],origins:['<all_urls>']})]);
    if (!granted || guard.failed) throw Error();
    const settings=reconcile(initial?validate(stored.settings===undefined?empty():stored.settings):model.settings,list);
    if (initial || JSON.stringify(settings)!==JSON.stringify(model.settings) ||
        JSON.stringify(assoc)!==JSON.stringify(model.associations)) activate(settings);
    model.associations=assoc;
    model.paused=false;
    fatal='';
  } catch {
    fatal='Routing stopped. Check Firefox version, permissions, native associations and local settings.';
    model.paused=true;
    b.browserAction.setBadgeText({text:'!'});
  }
}
function state() {
  const warnings=[];
  if (fatal) warnings.push(fatal);
  const settings=model.settings || empty();
  for (const c of settings.containers) {
    const issue=network(settings,c.id).blocked;
    if (issue) warnings.push(c.name+' · '+issue);
  }
  if (settings.containers.some(c=>c.profileId))
    warnings.push('Experimental. Startup, speculation and existing sockets may bypass protection. Close existing tabs after route changes. Use an isolated test profile.');
  return {settings,revision:model.revision,associations:model.associations || [],warnings};
}
async function normalTab(id) {
  const tab=await b.tabs.get(id);
  if (tab.incognito || tab.cookieStoreId==='firefox-private') throw Error('Private tabs are excluded.');
  return tab;
}

async function replace(record,input,target,link=false) {
  const {tabId:id,token}=record;
  const valid=()=>link || nav.get(id,token);
  if (locks.has(id) || !valid()) throw Error('Navigation changed. Review the current destination.');
  locks.add(id);
  let tab;
  try {
    const old=await normalTab(id);
    if (!valid()) throw Error();
    tab=await b.tabs.create({url:'about:blank',cookieStoreId:target,windowId:old.windowId,
      active:false,index:old.index+1,pinned:link?false:old.pinned});
    if (!valid() || tab.incognito || tab.cookieStoreId!==target) throw Error();
    engine.arm(tab.id,input,target);
    await b.tabs.update(tab.id,{url:input.url,active:link || old.active});
    if (!valid()) throw Error();
    if (!link) {
      const item=undo.get(id);
      if (item) undo.set(tab.id,item);
      await b.tabs.remove(id);
    }
    return tab.id;
  } catch {
    if (tab) await b.tabs.remove(tab.id).catch(()=>{});
    throw Error('Could not reopen safely. Original tab preserved.');
  } finally { locks.delete(id); }
}
async function prompt(record) {
  const key=crypto.randomUUID();
  const old=await normalTab(record.tabId);
  if (!nav.get(record.tabId,record.token)) return;
  choices.set(key,{record,revision:model.revision});
  try {
    const tab=await b.tabs.create({windowId:old.windowId,url:b.runtime.getURL('choice.html#'+key),active:true});
    const item=choices.get(key);
    if (item) item.promptId=tab.id;
  } catch { choices.delete(key); throw Error('Unable to open the route confirmation.'); }
}
function choice(key) {
  const item=choices.get(key);
  if (!item || model.revision!==item.revision || !nav.get(item.record.tabId,item.record.token))
    throw Error('Navigation changed. Close this tab and retry.');
  return item.record;
}
async function current(tabId) {
  const tab=await normalTab(tabId);
  let record=nav.get(tabId);
  if (!record && tab.status==='complete' && web(tab.url) && !notices.has(tabId)) {
    record=nav.begin(tabId,'existing-'+tabId,{url:tab.url,sourceId:tab.cookieStoreId,
      sourceUrl:null,action:'unknown'},tab.cookieStoreId,'UNKNOWN');
    record.pending=false;
  }
  const input=record?.input;
  return {settings:backup(model.settings),revision:model.revision,token:record?.token,currentId:tab.cookieStoreId,
    pending:!!record?.pending,url:input?.url,notice:notices.get(tabId),canUndo:undo.get(tabId)?.revision===model.revision,
    blocked:record && record.method!=='GET'?'Cannot replay this request safely. Navigate in the intended container.':null,
    allowed:input?engine.test({...input,manual:undefined}).allowed:[]};
}
function plan({tabId,token,command},tracker=nav) {
  const p=tracker.plan(model.settings,tabId,token,command,model.associations ?? []);
  p.decision=engine.test(p.input,p.settings,p.decision);
  if (command.kind==='once' && (!p.decision.allowed.includes(command.target) || p.decision.routes[0].blocked))
    throw Error('That container is unavailable. The original tab has been preserved.');
  return p;
}
async function execute(m,tracker=nav) {
  const {tabId:id,token,command}=m;
  await normalTab(id);
  const record=tracker.get(id,token);
  const p=plan(m,tracker), assigned=command.kind==='assign';
  const prefix=assigned?'Assignment saved. ':'';
  if (assigned) {
    const before=model.settings.assignments;
    await save(p.settings,()=>tracker.get(id,token));
    undo.set(id,{revision:model.revision,before});
  }
  const result=p.decision.routes[0];
  const message=prefix+nameOf(model.settings,result.target)+' · '+result.reason;
  try {
    if (!tracker.get(id,token)) throw Error('The destination changed.');
    if (p.decision.confirm) {
      await prompt({...record,input:p.input});
      return {message:prefix+'Confirm the route in the new tab.'};
    }
    if (result.blocked) throw Error(result.blocked);
    const dest=p.retry?await replace(record,p.input,result.target,tracker!==nav):id;
    if (assigned) {
      if (tracker!==nav && undo.has(id)) undo.set(dest,undo.get(id));
      notify(dest,message);
    }
    return {message};
  } catch (e) {
    if (assigned) notify(id,prefix+'Reopening stopped. Undo is available in the toolbar.');
    throw Error(prefix+e.message+(assigned?' Use Undo in the toolbar.':''));
  }
}
async function dispatch(m) {
  if (m.op==='state') return state();
  if (fatal || !model.settings) throw Error(fatal || 'Settings unavailable.');
  if (['identity','save','restore'].includes(m.op) && m.revision!==model.revision)
    throw Error('Settings changed. Reload and review before saving.');
  switch (m.op) {
    case 'save': {
      const next=validate(m.settings);
      const live=model.settings.containers.filter(c=>!c.missing);
      if (next.containers.length!==model.settings.containers.length ||
          live.some(c=>!next.containers.some(n=>n.id===c.id && !n.missing)))
        throw Error('Firefox identities changed. Refresh first.');
      await save(reconcile(next,await identities.query({})));
      return state();
    }
    case 'identity': {
      const details={name:m.name,color:m.color,icon:m.icon};
      if (m.id) await identities.update(m.id,details);
      else await identities.create(details);
      await sync();
      return state();
    }
    case 'export': return {backup:backup(model.settings)};
    case 'preview': return preview(model.settings,m.backup);
    case 'restore':
      await restore(model.settings,m.backup,m.mapping,identities,save);
      return state();
    case 'test': return engine.test(m.input);
    case 'current': return current(m.tabId);
    case 'plan': return plan(m).decision;
    case 'execute': return execute(m);
    case 'undo': {
      await normalTab(m.tabId);
      const item=undo.get(m.tabId);
      if (item?.revision!==model.revision) throw Error('Settings changed. Undo is unavailable.');
      await save({...model.settings,assignments:item.before});
      undo.delete(m.tabId);
      notify(m.tabId,'');
      return {message:'Assignment undone. Existing tabs kept.'};
    }
    case 'open':
      if (!model.settings.containers.some(c=>c.id===m.id && !c.missing)) throw Error('Choose a named container.');
      await b.tabs.create({cookieStoreId:m.id});
      return {message:'Opened a container tab.'};
    case 'choices': {
      const {input}=choice(m.key);
      const {routes}=engine.test(input);
      return {url:input.url,routes:routes.map(r=>({...r,name:nameOf(model.settings,r.target),
        network:profileOf(model.settings,r.profileId)}))};
    }
    case 'choose': {
      const record=choice(m.key);
      const {input}=record;
      choices.delete(m.key);
      if (!m.target) nav.clear(record.tabId);
      else {
        const route=engine.test(input).routes.find(r=>r.target===m.target);
        if (!route || route.blocked) throw Error('Route unavailable. No request sent.');
        await replace(record,input,m.target);
      }
      return {message:'Decision applied.'};
    }
    default: throw Error('Unknown command.');
  }
}
queue(async()=>{
  await sync(true);
  for (const tab of await b.tabs.query({})) if (!tab.incognito) engine.commit(tab.id,tab.cookieStoreId,tab.url);
});
const fromMenu=menus(b,{normalTab,current,engine,notify,plan,execute});
b.runtime.onMessage.addListener((m,sender)=>{
  if (sender.id!==b.runtime.id || sender.tab?.incognito || !sender.url?.startsWith(b.runtime.getURL(''))) return;
  return queue(()=>m.menu?fromMenu(m,sender):dispatch(m)).catch(error=>({error:error instanceof Error && error.name==='Error'?
    error.message:'Action failed. Check settings and permissions.'}));
});
for (const ev of [identities.onCreated,identities.onUpdated,identities.onRemoved,identities.onSiteAssociationChanged,
  b.permissions.onRemoved,b.permissions.onAdded]) ev?.addListener(()=>{
    model.paused=true;
    queue(()=>sync(!model.settings));
  });
b.tabs.onCreated.addListener(engine.created);
b.tabs.onRemoved.addListener(id=>{
  engine.close(id);
  undo.delete(id);
  notices.delete(id);
  for (const [k,v] of choices) {
    if (v.promptId===id && nav.get(v.record.tabId,v.record.token)) nav.clear(v.record.tabId);
    if (v.promptId===id || v.record.tabId===id) choices.delete(k);
  }
});
b.webNavigation.onCommitted.addListener(d=>{
  if (d.frameId!==0) return;
  normalTab(d.tabId).then(t=>engine.commit(t.id,t.cookieStoreId,d.url)).catch(()=>{});
});
b.webRequest.onBeforeRedirect.addListener(engine.redirect,filter);
b.webRequest.onCompleted.addListener(d=>engine.end(d,true),filter);
b.webRequest.onErrorOccurred.addListener(d=>engine.end(d,false),filter);
