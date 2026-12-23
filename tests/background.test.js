import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {empty} from '../src/settings.js';

function event() {
  const handlers=[];
  return {addListener:fn=>handlers.push(fn),fire:(...args)=>handlers.map(fn=>fn(...args))[0]};
}
const resolved=async()=>{};
async function setup({broken=false}={}) {
  const assignments=[{id:'p',host:'login.example.org',target:'P',mode:'exact',enabled:true}];
  const initial={...empty(),assignments,containers:['W','P'].map(id=>({
    id,name:id,color:'green',icon:'circle',limit:id==='W',profileId:null
  }))};
  const source={id:1,cookieStoreId:'P',url:'https://login.example.org/path#page',
    incognito:false,status:'complete',windowId:1,index:0,active:true};
  const actions=[], badge=new Map();
  const tabs=new Map([[1,source]]);
  let index=1;
  let stored=initial;
  const api={
    contextualIdentities:{query:async()=>initial.containers.map(c=>({...c,cookieStoreId:c.id})),
      querySiteAssociations:async()=>[]},
    permissions:{contains:async()=>true,onRemoved:event(),onAdded:event()},
    storage:{local:{get:async()=>({settings:stored}),set:async({settings})=>{stored=settings;}}},
    runtime:{id:'test',getURL:path=>'moz-extension://local/'+path,onMessage:event()},
    browserAction:{setTitle:resolved,setBadgeText:async({tabId,text})=>badge.set(tabId,text)},
    menus:{onShown:event(),onClicked:event(),create:resolved,update:resolved,refresh:resolved},
    proxy:broken?undefined:{onRequest:event()},
    webRequest:Object.fromEntries(['onBeforeRequest','onBeforeSendHeaders','onAuthRequired','onBeforeRedirect',
      'onErrorOccurred','onCompleted','onResponseStarted'].map(name=>[name,event()])),
    tabs:{
      onRemoved:event(),onCreated:event(),onUpdated:event(),query:async()=>[...tabs.values()],get:async id=>tabs.get(id),
      create:async options=>{
        actions.push('create');
        const t={...options,id:++index};
        tabs.set(t.id,t);
        return t;
      },
      update:async (id,options)=>{
        actions.push('update');
        Object.assign(tabs.get(id),options);
        return tabs.get(id);
      },
      remove:async id=>{actions.push('remove '+id); tabs.delete(id); api.tabs.onRemoved.fire(id);}
    }
  };
  const ctx={browser:api};
  vm.runInNewContext(readFileSync(new URL('../src/guard.js',import.meta.url),'utf8'),ctx);
  const eventData={url:source.url,requestId:'live',type:'main_frame',tabId:1,cookieStoreId:'P',method:'GET'};
  assert.ok(api.webRequest.onBeforeRequest.fire(eventData).cancel);
  globalThis.browser=api;
  globalThis.guard=ctx.guard;
  await import('../src/background.js?session='+crypto.randomUUID());
  const message=(op,payload={},sender={})=>api.runtime.onMessage.fire({op,tabId:1,...payload},
    {id:'test',url:api.runtime.getURL('ui/popup.html'),...sender});
  await message('state');
  function start(d=eventData) {
    const proxy=api.proxy.onRequest.fire(d);
    return api.webRequest.onBeforeRequest.fire({...d,proxyInfo:proxy?.[0]});
  }
  return {api,eventData,message,start,tabs,actions,badge,read:()=>stored};
}
const broad={kind:'assign',host:'example.org',mode:'domain',target:'W'};
test('A missing proxy API leaves blocking webRequest listeners registered and settings unavailable',async()=>{
  const {api,message,eventData}=await setup({broken:true});
  assert.ok(api.webRequest.onBeforeRequest.fire(eventData).cancel);
  assert.match((await message('state')).warnings[0],/stopped/);
});
test('Private windows never move, track or select a proxy, and cannot message the popup',async()=>{
  const {api,start,eventData,actions,message}=await setup();
  const d={...eventData,incognito:true,cookieStoreId:'firefox-private'};
  assert.equal(api.proxy.onRequest.fire(d),undefined);
  assert.equal(start(d),undefined);
  assert.equal(guard.nav.get(1),null);
  assert.equal(message('current',{},{tab:{incognito:true}}),undefined);
  await api.menus.onClicked.fire({menuItemId:'once',linkUrl:eventData.url},{incognito:true,id:1});
  assert.deepEqual(actions,[]);
});
test('A failed blank tab leaves the source, records the saved assignment and provides guarded undo',async()=>{
  const {api,message,start,read,tabs}=await setup();
  start();
  const {token}=await message('current');
  api.tabs.create=async()=>{throw Error('creation refused');};
  const result=await message('execute',{token,command:broad});
  assert.match(result.error,/Assignment saved/);
  assert.equal(read().assignments.length,2);
  assert.ok(tabs.has(1) && tabs.size===1);
  assert.ok((await message('current')).canUndo);
  await message('undo');
  assert.equal(read().assignments.length,1);
  assert.ok((await message('undo')).error);
});
test('A broader losing rule retries a stalled tab in the exact winner and never reloads a completed winner',async()=>{
  for (const complete of [false,true]) {
    const {api,start,eventData,message,read,actions,tabs}=await setup();
    start();
    if (complete) api.webRequest.onCompleted.fire(eventData);
    const {token}=await message('current');
    const result=await message('execute',{token,command:broad});
    assert.match(result.message,/Assignment saved/);
    assert.deepEqual(read().assignments.map(r=>r.target),['P','W']);
    assert.deepEqual(actions,complete?[]:['create','update']);
    if (!complete) {
      const d={...eventData,tabId:2,requestId:'retry'};
      start(d);
      api.webRequest.onResponseStarted.fire(d);
      api.tabs.onUpdated.fire(2,{url:d.url},tabs.get(2));
      await message('state');
      assert.ok(!tabs.has(1));
    }
    const tab=[...tabs.values()][0];
    assert.equal(tab.cookieStoreId,'P');
    assert.equal(tab.url,eventData.url);
  }
});
for (const keep of [true,false]) test('A refused tab update respects keep empty = '+keep,async()=>{
  const {api,message,start,read,tabs,actions}=await setup();
  const {revision,settings}=await message('state');
  if (!keep) await message('save',{revision,settings:{...settings,keepEmptyDestinationTabs:false}});
  start();
  const {token}=await message('current');
  const reopen=target=>message('execute',{token,command:{kind:'once',target}});
  assert.ok((await reopen('W')).error);
  assert.deepEqual(actions,[]);
  api.tabs.update=async()=>{throw Error('update refused');};
  assert.ok((await reopen('P')).error);
  assert.deepEqual(actions,keep?['create']:['create','remove 2']);
  assert.ok(tabs.has(1));
  assert.equal(tabs.has(2),keep);
  assert.equal(read().assignments.length,1);
});
test('Link and tab menus revalidate, expose named targets only and leave the link source intact',async()=>{
  const {api,message,start,tabs,read}=await setup();
  start();
  for (const link of [false,true]) {
    const info={menuItemId:'once',linkUrl:link?'https://login.example.org/new':undefined};
    await api.menus.onShown.fire(info,tabs.get(1));
    await api.menus.onClicked.fire(info,tabs.get(1));
    const view=[...tabs.values()].at(-1);
    const menu=view.url.split('#')[1];
    const sender={tab:view};
    const current=await message('current',{menu},sender);
    assert.deepEqual(current.allowed,['P']);
    assert.equal(current.url,info.linkUrl||tabs.get(1).url);
    if (link) {
      const result=await message('execute',{menu,token:current.token,command:{kind:'once',target:'P'}},sender);
      assert.ok(result.message);
      assert.ok(tabs.has(1));
      assert.equal([...tabs.values()].at(-1).url,info.linkUrl);
    }
    await api.tabs.remove(view.id);
    assert.ok((await message('current',{menu},sender)).error);
  }
  assert.equal(read().assignments.length,1);
});
