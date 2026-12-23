// Fixtures for the proposed v1 storage boundary. No merge or routing code here.
// P and W are deliberately different from both the UUIDs and the other profile.
import assert from 'node:assert/strict';
import {isDeepStrictEqual} from 'node:util';
import {event,setup} from './background.js';

export const work='11111111-1111-4111-8111-111111111111';
export const personal='22222222-2222-4222-8222-222222222222';
export const rule=(host,target,id='rule')=>({id,host,target,enabled:true,mode:'exact'});
export const office={id:'local-only',name:'Office',type:'socks5',host:'private-proxy.test',
  port:37001,auth:'password',proxyDNS:true,username:'lab-user',password:'lab-only-secret'};
const meta=(id,name)=>({id,name,color:'blue',icon:'circle',limit:false});

export function snapshot() {
  return {containers:[{...meta(work,'Work'),profileName:null},{...meta(personal,'Personal'),profileName:null}],
    assignments:[rule('work.test',work)],inheritance:[],profiles:[],renames:[],deleted:[],
    keepOriginalTab:true,keepEmptyDestinationTabs:false};
}

export function records(body,{author='laptop',seq=2,format=1,seen={pc:1,laptop:1}}={}) {
  return {['sync.'+format+'.'+author+'.'+seq+'.0']:JSON.stringify(body),
    ['sync.head.'+author]:{format,seq,parts:1,seen}};
}

export function readPublished(data,author,previous=1) {
  const head=data['sync.head.'+author];
  assert.ok(head?.seq>previous,'Expected a new outgoing revision for '+author);
  assert.equal(head.format,1);
  const chunks=Array.from({length:head.parts},(_,i)=>data['sync.1.'+author+'.'+head.seq+'.'+i]);
  assert.ok(chunks.length && chunks.every(c=>typeof c==='string'),'Missing part of outgoing revision');
  return JSON.parse(chunks.join(''));
}

export function disk({enabled=true,proxy=false,device='pc',mapping={[work]:'W',[personal]:'P'}}={}) {
  const base=snapshot();
  const settings={version:1,keepOriginalTab:true,keepEmptyDestinationTabs:false,inheritance:[],
    containers:[{...meta(mapping[work],'Work'),profileId:proxy?office.id:null},
      {...meta(mapping[personal],'Personal'),profileId:null}],
    profiles:proxy?[{...office}]:[],assignments:[rule('work.test',mapping[work])]};
  if (proxy) {
    base.profiles.push(office.name);
    base.containers[0].profileName=office.name;
  }
  const local={settings};
  if (enabled) local.syncState={enabled,device,mapping,base,seen:{pc:1,laptop:1}};
  const identities=settings.containers.map(({id,name,color,icon})=>({cookieStoreId:id,name,color,icon}));
  const sync={};
  if (enabled) for (const author of ['pc','laptop']) {
    Object.assign(sync,records(base,{author,seq:1,seen:{}}));
  }
  return {local,sync,identities,associations:[],faults:{},writes:[],removed:[]};
}

// Emulate Firefox storage, including stale, split, repeated and out-of-order deliveries.
// Only the add-on can react to events, update settings or publish a response.
function storage(d) {
  const onChanged=event();
  function area(name) {
    const data=d[name],changed=event();
    function apply(values) {
      const changes={};
      for (const [key,value] of Object.entries(values)) {
        if (isDeepStrictEqual(data[key],value)) continue;
        const change={};
        if (key in data) change.oldValue=structuredClone(data[key]);
        if (value===undefined) delete data[key];
        else change.newValue=data[key]=structuredClone(value);
        changes[key]=change;
      }
      if (Object.keys(changes).length) {
        changed.fire(structuredClone(changes));
        onChanged.fire(structuredClone(changes),name);
      }
    }
    const remove=async keys=>apply(Object.fromEntries([keys].flat().map(k=>[k,undefined])));
    return {apply,api:{onChanged:changed,remove,clear:()=>remove(Object.keys(data)),
      async get(keys=null) {
        if (keys===null) return structuredClone(data);
        const defaults=typeof keys==='object' && !Array.isArray(keys)?keys:{};
        const names=typeof keys==='string'?[keys]:Array.isArray(keys)?keys:Object.keys(defaults);
        return structuredClone(Object.fromEntries(names.filter(k=>Object.hasOwn(data,k) || Object.hasOwn(defaults,k))
          .map(k=>[k,Object.hasOwn(data,k)?data[k]:defaults[k]])));
      },
      async set(values) {
        if (name==='sync') d.writes.push(structuredClone(values));
        if (d.faults[name]) throw Error(d.faults[name]);
        apply(values);
      },
      async getBytesInUse(keys=null) {return Buffer.byteLength(JSON.stringify(await this.get(keys)));}
    }};
  }
  const local=area('local'),sync=area('sync');
  return {api:{onChanged,local:local.api,sync:sync.api},deliver:sync.apply};
}

export async function boot(d=disk()) {
  const stores=storage(d);
  const h=await setup({configure({api,tabs,actions}) {
    api.storage=stores.api;
    Object.assign(api.contextualIdentities,{
      onCreated:event(),onRemoved:event(),onUpdated:event(),onSiteAssociationChanged:event(),
      query:async()=>structuredClone(d.identities),
      querySiteAssociations:async()=>structuredClone(d.associations),
      async get(id) {
        const c=d.identities.find(c=>c.cookieStoreId===id);
        if (!c) throw Error('Container unavailable');
        return {...c};
      },
      async create(details) {
        const c={...details,cookieStoreId:'new-'+crypto.randomUUID()};
        d.identities.push(c);
        this.onCreated.fire({contextualIdentity:{...c}});
        return {...c};
      },
      async update(id,fields) {
        const c=d.identities.find(c=>c.cookieStoreId===id);
        Object.assign(c,fields);
        this.onUpdated.fire({contextualIdentity:{...c}});
        return {...c};
      },
      async remove(id) {
        const old=await this.get(id);
        actions.push('delete '+id);
        d.removed.push(id);
        d.identities=d.identities.filter(c=>c.cookieStoreId!==id);
        d.associations=d.associations.filter(a=>a.cookieStoreId!==id);
        this.onRemoved.fire({contextualIdentity:old});
        return old;
      }
    });
    const close=api.tabs.remove;
    api.tabs.remove=async ids=>{
      for (const id of [ids].flat()) {
        if (id===d.faults.close) throw Error('Tab remains open');
        await close(id);
      }
    };
    api.tabs.query=async filter=>[...tabs.values()].filter(t=>
      (!filter?.cookieStoreId || [filter.cookieStoreId].flat().includes(t.cookieStoreId)) &&
      (filter?.windowId===undefined || filter.windowId===t.windowId));
  }});
  const state=()=>h.message('state');
  // As in the popup, use the background queue as a barrier after synchronous events.
  const deliver=async values=>{stores.deliver(values);return state();};
  const save=async patch=>{
    const {revision,settings}=await state();
    const result=await h.message('save',{revision,settings:{...settings,...patch}});
    assert.ok(!result.error,result.error);
    return result;
  };
  const options=(op,payload={})=>h.message(op,payload,{url:h.api.runtime.getURL('ui/options.html')});
  return {...h,d,state,deliver,save,options};
}
