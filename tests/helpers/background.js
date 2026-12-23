import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {empty} from '../../src/settings.js';

export function event() {
  const handlers=[];
  return {addListener:fn=>handlers.push(fn),fire:(...args)=>handlers.map(fn=>fn(...args))[0]};
}
const resolved=async()=>{};
export async function setup({broken=false,nativeOnly=false,preferences={},configure}={}) {
  const assignments=nativeOnly?[]:[{id:'p',host:'login.example.org',target:'P',mode:'exact',enabled:true}];
  const initial={...empty(),...preferences,assignments,containers:['W','P'].map(id=>({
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
      querySiteAssociations:async()=>nativeOnly?[{site:'login.example.org',cookieStoreId:'P'}]:[]},
    permissions:{contains:async()=>true,onRemoved:event(),onAdded:event()},
    storage:{local:{get:async()=>({settings:stored}),set:async({settings})=>{stored=settings;}}},
    runtime:{id:'test',getURL:path=>'moz-extension://local/'+path,onMessage:event()},
    browserAction:{setTitle:resolved,setBadgeText:async({tabId,text})=>badge.set(tabId,text)},
    menus:{onShown:event(),onClicked:event(),create:resolved,update:resolved,refresh:resolved},
    proxy:broken?undefined:{onRequest:event()},
    webRequest:Object.fromEntries(['onBeforeRequest','onBeforeSendHeaders','onAuthRequired','onBeforeRedirect',
      'onErrorOccurred','onCompleted','onResponseStarted'].map(name=>[name,event()])),
    tabs:{
      onRemoved:event(),onCreated:event(),onUpdated:event(),onActivated:event(),onMoved:event(),
      query:async()=>[...tabs.values()],get:async id=>tabs.get(id),
      create:async options=>{
        actions.push('create');
        const t={...options,id:++index};
        tabs.set(t.id,t);
        return t;
      },
      update:async (id,options)=>{
        actions.push('update');
        if (options.active) for (const t of tabs.values()) t.active=t.id===id;
        Object.assign(tabs.get(id),options);
        if (options.active) api.tabs.onActivated.fire({tabId:id,windowId:tabs.get(id).windowId});
        return tabs.get(id);
      },
      remove:async id=>{actions.push('remove '+id); tabs.delete(id); api.tabs.onRemoved.fire(id);}
    }
  };
  configure?.({api,tabs,actions});
  const ctx={browser:api};
  vm.runInNewContext(readFileSync(new URL('../../src/guard.js',import.meta.url),'utf8'),ctx);
  const eventData={url:source.url,requestId:'live',type:'main_frame',tabId:1,cookieStoreId:'P',method:'GET'};
  assert.ok(api.webRequest.onBeforeRequest.fire(eventData).cancel);
  globalThis.browser=api;
  globalThis.guard=ctx.guard;
  await import('../../src/background.js?session='+crypto.randomUUID());
  const message=(op,payload={},sender={})=>api.runtime.onMessage.fire({op,tabId:1,...payload},
    {id:'test',url:api.runtime.getURL('ui/popup.html'),...sender});
  await message('state');
  function start(d=eventData) {
    const proxy=api.proxy.onRequest.fire(d);
    return api.webRequest.onBeforeRequest.fire({...d,proxyInfo:proxy?.[0]});
  }
  return {api,eventData,message,start,tabs,actions,badge,read:()=>stored};
}
