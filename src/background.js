import {menus} from './menus.js';
import {controller,web} from './events.js';
import {canReopen} from './navigation.js';
import {empty,reconcile,validate,backup,preview,restore} from './settings.js';
import {network} from './network.js';
import {nameOf} from './ui/model.js';
import {transfers} from './transfers.js';
import {sharing} from './sync.js';
import {equal} from './shared.js';
import {firefoxImport} from './firefox-import.js';
import {assignmentDraft,cleanupPlan,firefoxReview,wwwPlan} from './domain-rules.js';

const b=browser, identities=b.contextualIdentities;
const model={settings:null,revision:0,associations:null,paused:true};
const notices=new Map(), undo=new Map(), locks=new Set();
const filter={urls:['<all_urls>']};
let fatal='', tail=Promise.resolve();
function queue(fn) {
  const operation=tail.then(fn);
  tail=operation.catch(()=>{});
  return operation;
}
function notify(tabId,message,network=false) {
  if (tabId<0) return;
  if (message) notices.set(tabId,{message,network});
  else notices.delete(tabId);
  showNotice(tabId,message);
}
function showNotice(tabId,message) {
  b.browserAction.setBadgeText({tabId,text:message?'!':''}).catch(()=>{});
  b.browserAction.setTitle({tabId,title:message || 'Usable Multi-Account Containers'}).catch(()=>{});
}
function route({tabId,record,decision,revision}) {
  // Cancel the original channel first. Starting a new tab must not be
  // awaited inside Firefox's blocking network callback.
  queue(async()=>{
    if (!engine.nav.get(tabId,record.token) || model.revision!==revision) return;
    await replace(record,record.input,decision.routes[0].target,{automatic:true});
  }).catch(()=>notify(tabId,'Routing stopped. Check container and network settings, then retry.'));
}
function recovered(id) {
  if (notices.get(id)?.network) notify(id,'');
}
const engine=controller(model,{route,notify,recovered,visit:record=>moves.visit(record)});
const {nav}=engine;
const moves=transfers({tabs:b.tabs,nav,queue,notice:id=>notices.get(id),
  notify:(id,warning)=>notify(id,warning.message,warning.network)});
Object.assign(guard,engine,{fault:id=>notify(id,'Routing stopped. Review settings and permissions.')});

function activate(settings) {
  model.settings=settings;
  model.epoch=crypto.randomUUID();
  model.revision++;
}
const shared=sharing(b,model,queue,activate);
const importer=firefoxImport({model,identities,engine,shared,save,sync});
async function save(settings,{verify=()=>true,readBack=false}={}) {
  shared.writable();
  const next=validate(settings);
  if (!verify()) throw Error('The destination changed. Review it again.');
  model.paused=true;
  try {
    await b.storage.local.set({settings:next});
    if (readBack) {
      const stored=await b.storage.local.get('settings').catch(()=>null);
      if (!equal(stored?.settings,next)) {
        if (equal(stored?.settings,model.settings))
          throw Error('The change was not saved. Check local storage and try again.');
        fatal='Routing stopped. Could not verify the saved settings. Restart the extension and review the rules.';
        throw Error(fatal);
      }
    }
    if (!verify()) {
      await b.storage.local.set({settings:model.settings});
      throw Error('Destination changed while saving. No rule applied.');
    }
    activate(next);
    await shared.changed();
  } finally { model.paused=!!fatal; }
}
async function sync(initial=false,removed) {
  try {
    const [list,assoc,stored,granted]=await Promise.all([identities.query({}),
      identities.querySiteAssociations({}), initial?b.storage.local.get('settings'):null,
      b.permissions.contains({permissions:['proxy','webRequest','webRequestBlocking'],origins:['<all_urls>']})]);
    if (!granted || guard.failed) throw Error();
    const previous=initial?validate(stored.settings===undefined?empty():stored.settings):model.settings;
    const settings=reconcile(previous,list);
    if (previous.assignmentDefault && !settings.assignmentDefault)
      await b.storage.local.set({settings});
    if (initial || JSON.stringify(settings)!==JSON.stringify(model.settings) ||
        JSON.stringify(assoc)!==JSON.stringify(model.associations)) activate(settings);
    model.associations=assoc;
    fatal='';
    if (initial) await shared.receive({startup:true});
    else await shared.changed(removed);
    model.paused=!!shared.summary().pendingDeletions.length;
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
  const sync=shared.summary();
  if (sync.warning) warnings.push(sync.warning);
  return {settings,revision:model.revision,associations:model.associations || [],warnings,sync};
}
// A history or fragment change can replace the displayed URL without a
// webRequest. Invalidate the command even if the user later returns to it.
function checkExisting(id,tab) {
  const record=nav.get(id);
  if (record?.fromTab && (tab.status!=='complete' || record.input.url!==tab.url ||
      record.target!==tab.cookieStoreId)) nav.clear(id);
}
async function normalTab(id) {
  const tab=await b.tabs.get(id);
  if (tab.incognito || tab.cookieStoreId==='firefox-private') throw Error('Private tabs are excluded.');
  checkExisting(id,tab);
  return tab;
}

async function replace(record,input,target,{link=false,retry=false,automatic=false}={}) {
  const {tabId:id,token}=record;
  const {keepOriginalTab,keepEmptyDestinationTabs}=model.settings;
  const valid=()=>link || nav.get(id,token);
  if (locks.has(id) || !valid()) throw Error('Navigation changed. Review the current destination.');
  locks.add(id);
  let tab;
  try {
    const old=await normalTab(id);
    if (!valid()) throw Error();
    tab=await b.tabs.create({url:'about:blank',cookieStoreId:target,windowId:old.windowId,
      active:false,index:old.index+1,pinned:link?false:old.pinned});
    if (!valid() || tab.incognito || tab.cookieStoreId!==target || tab.windowId!==old.windowId) throw Error();
    // Retrying a live, stalled channel must still retire that connection
    // when the new document opens. An automatic move was already canceled.
    const {parent,early}=moves.start(tab,old,record,input,{
      keepOriginalTab:keepOriginalTab && !retry,keepEmptyDestinationTabs,link,automatic
    });
    engine.arm(tab.id,input,target);
    await b.tabs.update(tab.id,{url:input.url});
    if (!valid()) throw Error();
    if (!link) {
      const item=undo.get(id);
      if (item) undo.set(tab.id,item);
      // Another redirect switched containers before this tab displayed
      // anything. The last tab now owns the original source.
      if (early) {
        // Navigation is already underway. An activation or removal failure
        // must never roll back a live destination.
        await moves.handoff(tab,old,record).catch(()=>notify(id,'Original tab preserved.'));
      }
      else if (parent && old.url==='about:blank' && !old.active) await b.tabs.remove(id);
    }
    return tab.id;
  } catch {
    if (tab && moves.forget(tab.id) && !keepEmptyDestinationTabs) {
      const failed=await b.tabs.get(tab.id).catch(()=>null);
      if (failed && failed.url==='about:blank' && !failed.active && !failed.pinned &&
          failed.windowId===tab.windowId) await b.tabs.remove(tab.id).catch(()=>{});
    }
    throw Error('Could not reopen safely. Original tab preserved.');
  } finally { locks.delete(id); }
}
function canRetry(tab,record) {
  const failure=record?.failure;
  if (!failure || failure.retrying || record.method!=='GET' || model.paused ||
      failure.revision!==model.revision || record.target!==tab.cookieStoreId) return false;
  const [route]=engine.test(record.input).routes;
  return !route.blocked && route.target===record.target && route.profileId===failure.profileId;
}
async function retry({tabId,token,revision}) {
  const tab=await normalTab(tabId);
  const record=nav.get(tabId,token);
  if (token==null || revision!==model.revision || !canRetry(tab,record))
    throw Error('This request or its route changed. Review the tab before trying again.');
  // Use only the observed GET. The event handler checks the route and
  // revision again as Firefox actually opens the network channel.
  record.failure.retrying=true;
  try {
    engine.arm(tabId,record.input,record.target);
    await b.tabs.update(tabId,{url:record.input.url});
    return {message:'Retry started.'};
  } catch {
    if (nav.get(tabId,token)) {
      engine.disarm(tabId);
      record.failure.retrying=false;
    }
    throw Error('Firefox could not start the retry. Check the tab and try again.');
  }
}
async function current(tabId) {
  const tab=await normalTab(tabId);
  let record=nav.get(tabId);
  if (!record && tab.status==='complete' && web(tab.url) && !notices.has(tabId)) {
    record=nav.begin(tabId,'existing-'+tabId,{url:tab.url,sourceId:tab.cookieStoreId},tab.cookieStoreId,'UNKNOWN');
    record.pending=false;
    record.fromTab=true;
  }
  const input=record?.input;
  const retryable=canRetry(tab,record);
  const blocked=record?.failure
    ? retryable ? 'Retry in this tab using the same container and network route.'
      : record.failure.retrying ? 'Retrying…' : 'The route changed. Review the settings before trying again.'
    : record && !canReopen(record) ? 'Cannot replay this request safely. Navigate in the intended container.' : null;
  // The address bar can contain unsubmitted text or show a different URL
  // from the displayed document. Tab state is a display hint only.
  const unconfirmed=record ? undefined : tab.status==='loading' ? 'loading' :
    ['about:blank','about:newtab','about:home'].includes(tab.url) ? 'empty' : 'unavailable';
  return {settings:backup(model.settings),revision:model.revision,token:record?.token,currentId:tab.cookieStoreId,
    unconfirmed,freshGet:!!record?.fromTab,
    readOnly:shared.locked(),syncWarning:shared.summary().warning,
    pending:!!record?.pending,url:input?.url,notice:notices.get(tabId)?.message,canUndo:undo.get(tabId)?.revision===model.revision,
    blocked,canRetry:retryable,
    allowed:input?engine.test({...input,manual:undefined}).allowed:[]};
}
function plan({tabId,token,command},tracker=nav) {
  if (command.kind==='assign') {
    shared.writable();
    if (command.revision!==undefined && command.revision!==model.revision)
      throw Error('Settings changed. Review the assignment again.');
  }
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
    await save(p.settings,{verify:()=>tracker.get(id,token)});
    undo.set(id,{revision:model.revision,before});
  }
  const result=p.decision.routes[0];
  const message=prefix+nameOf(model.settings,result.target)+' · '+result.reason;
  try {
    if (!tracker.get(id,token)) throw Error('The destination changed.');
    if (result.blocked) throw Error(result.blocked);
    const dest=p.retry?await replace(record,p.input,result.target,
      {link:tracker!==nav,retry:record.pending}):id;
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
let cleanup;
async function domainCommand(m) {
  shared.writable();
  const pending=cleanup;
  cleanup=null;
  const s=model.settings;
  if (model.paused || (m.op==='cleanupApply' ?
      !pending || pending.token!==m.token || pending.revision!==model.revision :
      m.revision!==model.revision)) throw Error('Settings changed. Refresh and review again.');
  if (m.op==='addAssignment') {
    const {host}=assignmentDraft(s,m.rule.host,m.rule.mode);
    await save({...s,assignments:[...s.assignments,{...m.rule,host}]},{readBack:true});
    return state();
  }
  if (m.op==='cleanupApply') {
    const {next}=pending.plan(s,pending.visible,pending.selected);
    await save(next,{readBack:true});
    return state();
  }
  const {visible,selected,revision,sites=[],kind='redundant'}=m;
  if (kind!=='www' && kind!=='redundant') throw Error('Unknown review.');
  const plan=kind==='www'?wwwPlan:cleanupPlan;
  const {items,next}=plan(s,visible,selected);
  if (!selected.length) {
    const firefox=kind==='redundant' && sites.length ? firefoxReview(s,model.associations,sites) : [];
    return {items,firefox};
  }
  const ids=new Set(selected);
  for (const item of items) {
    if (!ids.has(item.id)) continue;
    // A rename changes coverage at the parent. A removal affects the child.
    const host=item.action==='rename'?item.parent:item.host;
    const input={url:'https://'+host+'/',sourceId:'firefox-default'};
    item.before=engine.offline(input).routes[0];
    item.after=engine.offline(input,model.associations,next).routes[0];
  }
  const token=crypto.randomUUID();
  cleanup={token,revision,visible,selected,plan};
  return {items,token};
}

async function liveContainer({id,revision}) {
  if (revision!==undefined && revision!==model.revision)
    throw Error('Settings changed. Review the container again.');
  const row=model.settings.containers.find(c=>c.id===id && !c.missing);
  // Firefox may have removed or renamed this identity before delivering its event.
  const live=row && (await identities.query({})).find(c=>c.cookieStoreId===id);
  if (!live || live.name.trim()!==row.name || live.color!==row.color || live.icon!==row.icon)
    throw Error('The container changed or is no longer available. Review the list again.');
  return row;
}

async function dispatch(m,sender) {
  if (m.op==='state') return state();
  if (fatal || !model.settings) throw Error(fatal || 'Settings unavailable.');
  if (m.op?.startsWith('sync')) return await shared.command(m)??state();
  if (['addAssignment','cleanupPreview','cleanupApply'].includes(m.op)) {
    if (sender.url.split(/[?#]/)[0]!==b.runtime.getURL('ui/options.html'))
      throw Error('Review assignments in Settings.');
    return domainCommand(m);
  }
  if (m.op==='nativePreview' || m.op==='nativeApply') {
    if (sender.url.split(/[?#]/)[0]!==b.runtime.getURL('ui/options.html'))
      throw Error('Review Firefox assignments in Settings.');
    if (m.op==='nativePreview') return importer.preview(m);
    const report=await importer.apply(m);
    return {...state(),report};
  }
  if (['identity','save','restore','undo'].includes(m.op)) shared.writable();
  if (['identity','save','restore'].includes(m.op) && m.revision!==model.revision)
    throw Error('Settings changed. Reload and review before saving.');
  switch (m.op) {
    case 'setLimit': {
      shared.writable();
      if (sender.url!==b.runtime.getURL('ui/popup.html') || typeof m.limit!=='boolean' ||
          m.revision===undefined)
        throw Error('Settings changed. Review the container again.');
      await normalTab(m.tabId);
      const row=await liveContainer(m);
      // The popup has only a redacted snapshot. Patch the full local model by identity.
      if (row.limit!==m.limit) {
        const containers=model.settings.containers.map(c=>c===row?{...c,limit:m.limit}:c);
        await save({...model.settings,containers},{readBack:true});
      }
      return {revision:model.revision,message:'Container limit saved.'};
    }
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
    case 'exportRecovery': {
      const {syncRecovery}=await b.storage.local.get('syncRecovery');
      if (!syncRecovery) throw Error('There is no pre-sync copy.');
      return {backup:backup(syncRecovery.settings)};
    }
    case 'preview': return preview(model.settings,m.backup);
    case 'restore':
      await restore(model.settings,m.backup,m.mapping,identities,save);
      return state();
    case 'test': return Array.isArray(m.inputs) ? engine.batch(m.inputs,m.revision) : engine.offline(m.input);
    case 'current': return current(m.tabId);
    case 'retry': return retry(m);
    case 'plan':
      await normalTab(m.tabId);
      return plan(m).decision;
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
      await liveContainer(m);
      await b.tabs.create({cookieStoreId:m.id});
      return {message:'Opened a container tab.'};
    default: throw Error('Unknown command.');
  }
}
queue(async()=>{
  await sync(true);
  for (const tab of await b.tabs.query({})) engine.remember(tab);
});
const fromMenu=menus(b,{normalTab,current,engine,notify,plan,execute});
b.runtime.onMessage.addListener((m,sender)=>{
  if (sender.id!==b.runtime.id || sender.tab?.incognito || !sender.url?.startsWith(b.runtime.getURL(''))) return;
  return queue(()=>m.menu?fromMenu(m,sender):dispatch(m,sender)).catch(error=>({error:error instanceof Error && error.name==='Error'?
    error.message:'Action failed. Check settings and permissions.'}));
});
for (const ev of [identities.onCreated,identities.onUpdated,identities.onRemoved,identities.onSiteAssociationChanged,
  b.permissions.onRemoved,b.permissions.onAdded]) ev?.addListener(info=>{
    model.paused=true;
    const removed=ev===identities.onRemoved ? info?.contextualIdentity?.cookieStoreId : undefined;
    queue(()=>sync(!model.settings,removed));
  });
b.tabs.onCreated.addListener(tab=>{engine.created(tab);moves.created(tab);});
b.tabs.onUpdated.addListener((id,change,tab)=>{
  checkExisting(id,tab);
  const record=nav.get(id);
  if (record?.failure && !record.failure.retrying) {
    if (change.url && change.url.split('#')[0]!==record.input.url.split('#')[0] &&
        !change.url.startsWith('about:neterror?') && !change.url.startsWith('about:certerror?')) {
      nav.clear(id);
      recovered(id);
    } else if (change.url || change.status==='complete') {
      // Firefox resets per-tab action properties when it displays an
      // error page, sometimes after onErrorOccurred has set the badge.
      const notice=notices.get(id);
      if (notice?.network) showNotice(id,notice.message);
    }
  }
  moves.updated(id,change,tab);
},{properties:['url','status','pinned']});
b.tabs.onActivated.addListener(moves.activated);
b.tabs.onMoved.addListener(moves.changed);
b.tabs.onDetached?.addListener(moves.changed);
b.tabs.onRemoved.addListener(id=>{
  moves.forget(id);
  engine.close(id);
  undo.delete(id);
  notices.delete(id);
});
b.webRequest.onBeforeRedirect.addListener(engine.redirect,filter);
b.webRequest.onResponseStarted.addListener(moves.response,{...filter,types:['main_frame']});
b.webRequest.onCompleted.addListener(d=>engine.end(d,true),filter);
b.webRequest.onErrorOccurred.addListener(d=>engine.end(d,false),filter);
