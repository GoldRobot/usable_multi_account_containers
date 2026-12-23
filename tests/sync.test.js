import test from 'node:test';
import assert from 'node:assert/strict';
import {boot,disk,office,personal,readPublished,records,rule,snapshot,work} from './helpers/sync.js';

const route=(h,host)=>h.message('test',{input:{url:'https://'+host+'/',sourceId:'firefox-default'}})
  .then(result=>result.routes[0]);

test('SYNC-001 0.1.9 settings remain local before enrollment and ignore unsolicited deletions',async()=>{
  const d=disk({enabled:false,proxy:true}),h=await boot(d);
  await h.save({assignments:[rule('local.test','W')]});
  await h.deliver(records({...snapshot(),deleted:[work],containers:snapshot().containers.slice(1)}));
  const {settings}=await h.state();
  assert.equal(settings.keepOriginalTab,true);
  assert.equal(settings.keepEmptyDestinationTabs,false);
  assert.deepEqual(settings.assignments,[rule('local.test','W')]);
  assert.deepEqual(settings.profiles,[office]);
  assert.deepEqual(d.removed,[]);
  assert.deepEqual(d.writes,[]);
});

test('SYNC-001 publish only portable fields, retaining the local Firefox winner and login',async()=>{
  const d=disk({proxy:true});
  d.associations.push({site:'native-only.test',cookieStoreId:'P'});
  const h=await boot(d);
  await h.save({keepOriginalTab:false,assignments:[rule('work.test','W'),rule('example.org','W','second')],
    inheritance:[{id:'inherit',mode:'domain',host:'parent.test',enabled:false}]});
  const expected=snapshot();
  expected.keepOriginalTab=false;
  expected.profiles=['Office'];
  expected.containers[0].profileName='Office';
  expected.assignments.push(rule('example.org',work,'second'));
  expected.inheritance=[{id:'inherit',mode:'domain',host:'parent.test',enabled:false}];
  const published=readPublished(d.sync,'pc');
  assert.deepEqual(published,expected);
  // Inspect intermediate writes as well as the final assembled revision.
  assert.doesNotMatch(JSON.stringify(d.writes),/native-only|private-proxy|local-only|lab-user|lab-only-secret|37001|proxyDNS|cookieStoreId/);
  assert.equal((await route(h,'native-only.test')).target,'P');
  assert.deepEqual(d.local.settings.profiles,[office]);
});

test('SYNC-001 opting out keeps both copies and stops background uploads and application',async()=>{
  const h=await boot(),before=structuredClone(h.d.sync);
  const result=await h.options('syncDisable');
  assert.ok(!result.error,result.error);
  assert.deepEqual(h.d.sync,before);
  await h.save({keepOriginalTab:false});
  await h.deliver(records({...snapshot(),keepEmptyDestinationTabs:true}));
  assert.equal(h.d.local.settings.keepEmptyDestinationTabs,false);
  assert.equal(h.d.local.settings.keepOriginalTab,false);
  assert.deepEqual(h.d.writes,[]);
});

for (const mode of ['cancel','merge','download','upload']) {
  test('SYNC-002 review populated profiles then '+mode,async()=>{
    const d=disk({enabled:false,proxy:true});
    const remote=snapshot();
    remote.profiles=['Office'];
    remote.containers[0].profileName='Office';
    remote.assignments=[rule('remote.test',personal,'remote')];
    Object.assign(d.sync,records(remote));
    const h=await boot(d);
    const original=structuredClone(d);
    const preview=await h.options('syncPreview',{mode:mode==='cancel'?'merge':mode});
    assert.ok(preview.token,'A review must be available before changing either side');
    assert.deepEqual(preview.mapping,{[work]:'W',[personal]:'P'});
    assert.deepEqual(d,original);
    if (mode==='cancel') {
      const canceled=await h.options('syncCancel',{token:preview.token});
      assert.ok(!canceled.error,canceled.error);
      assert.ok((await h.options('syncApply',{token:preview.token})).error);
      assert.deepEqual(d,original);
      return;
    }
    const result=await h.options('syncApply',{token:preview.token});
    assert.ok(!result.error,result.error);
    const active=await h.state();
    const expected={merge:['remote.test','work.test'],upload:['work.test'],download:['remote.test']}[mode];
    assert.deepEqual(active.settings.assignments.map(r=>r.host).sort(),expected);
    assert.deepEqual(active.settings.profiles,[office]);
    assert.ok(d.local.syncRecovery,'Retain a local recovery copy before joining');
    assert.deepEqual(d.local.syncRecovery.settings,original.local.settings);
    if (mode==='download') assert.deepEqual(d.sync,original.sync);
    else {
      const published=readPublished(d.sync,d.local.syncState.device,0);
      assert.deepEqual(published.assignments.map(r=>r.host).sort(),expected);
    }
  });
}

test('SYNC-003 two identically named local containers require explicit pairing',async()=>{
  const d=disk({enabled:false});
  d.identities.push({...d.identities[0],cookieStoreId:'duplicate'});
  Object.assign(d.sync,records(snapshot()));
  const h=await boot(d);
  const preview=await h.options('syncPreview',{mode:'merge'});
  assert.ok(preview.unresolved?.includes(work),'Offer both matches instead of guessing');
  assert.ok((await h.options('syncApply',{token:preview.token})).error);
  assert.deepEqual(d.writes,[]);
});

test('SYNC-003 incoming rename retains the mapped ID across restart and respects native priority',async()=>{
  const d=disk(),h=await boot(d);
  d.associations.push({site:'native.test',cookieStoreId:'P'});
  h.api.contextualIdentities.onSiteAssociationChanged.fire();
  const next=snapshot();
  Object.assign(next.containers[0],{name:'Team',color:'green',icon:'briefcase',limit:true});
  next.assignments.push(rule('native.test',work,'override'));
  const all=records(next);
  const state=await h.deliver(all);
  assert.equal(state.settings.containers.find(c=>c.id==='W').name,'Team');
  assert.deepEqual(d.identities.find(c=>c.cookieStoreId==='W'),
    {cookieStoreId:'W',name:'Team',color:'green',icon:'briefcase'});
  const after=await boot(d);
  assert.equal((await after.state()).settings.containers.find(c=>c.id==='W').limit,true);
  assert.equal((await route(after,'native.test')).target,'P');
  assert.equal((await route(after,'work.test')).target,'W');
  assert.ok(after.tabs.has(1));
  assert.deepEqual(d.removed,[]);
  assert.deepEqual(d.writes,[],'Remote application must not be re-published as a new edit');
});

const deletion=()=>records({...snapshot(),containers:snapshot().containers.slice(1),deleted:[work]});
async function openWork(h,windowId=1) {
  return (await h.api.tabs.create({cookieStoreId:'W',windowId,url:'https://work.test/',active:false})).id;
}

test('SYNC-004 close only linked tabs across windows before deleting, then reject stale replay',async()=>{
  const h=await boot();
  const ids=[await openWork(h),await openWork(h,2)];
  h.actions.length=0;
  await h.deliver(deletion());
  assert.deepEqual(h.d.removed,['W'],'Expected exactly one removal via contextualIdentities');
  assert.deepEqual(h.actions.slice(0,2).sort(),ids.map(id=>'remove '+id));
  assert.equal(h.actions[2],'delete W');
  assert.deepEqual([...h.tabs.keys()],[1]);
  assert.ok((await route(h,'work.test')).blocked,'Missing target must not fall through to No Container');
  const fresh=await h.api.contextualIdentities.create({name:'Work',icon:'circle',color:'blue'});
  await h.state();
  const after=await boot(h.d);
  await after.deliver(records(snapshot(),{seq:1,seen:{}}));
  await after.deliver(deletion());
  assert.ok(h.d.identities.some(c=>c.cookieStoreId===fresh.cookieStoreId));
  assert.equal(h.d.identities.filter(c=>c.name==='Work').length,1);
  assert.deepEqual(h.d.removed,['W']);
  assert.ok((await route(after,'work.test')).blocked);
});

test('SYNC-004 refused closure keeps identity and reports pending deletion',async()=>{
  const h=await boot();
  h.d.faults.close=await openWork(h);
  const state=await h.deliver(deletion());
  assert.ok(h.tabs.has(h.d.faults.close));
  assert.deepEqual(h.d.removed,[]);
  assert.ok(state.sync?.pendingDeletions?.includes(work),'Surface blocked deletion for retry');
});

test('SYNC-004 open a neutral tab before deleting the last normal tab',async()=>{
  const h=await boot();
  h.tabs.get(1).cookieStoreId='W';
  await h.deliver(deletion());
  assert.deepEqual(h.actions,['create','remove 1','delete W']);
  const [survivor]=h.tabs.values();
  assert.equal(h.tabs.size,1);
  assert.equal(survivor.url,'about:blank');
  assert.equal(survivor.cookieStoreId??'firefox-default','firefox-default');
});

test('SYNC-004 a missing record alone never authorizes tab or container deletion',async()=>{
  const h=await boot(),id=await openWork(h);
  await h.deliver(records({...snapshot(),containers:[],assignments:[]}));
  await h.deliver({'sync.head.laptop':undefined});
  assert.ok(h.tabs.has(id));
  assert.deepEqual(h.d.removed,[]);
});

function needsProxy() {
  const next=snapshot();
  next.profiles=['Office'];
  next.containers[0].profileName='Office';
  return records(next);
}

test('SYNC-005 missing name creates a disabled placeholder until local repair',async()=>{
  const h=await boot();
  const {settings}=await h.deliver(needsProxy());
  const placeholder=settings.profiles.find(p=>p.name==='Office');
  assert.ok(placeholder,'Create a local Office placeholder');
  assert.equal(placeholder.host,'0.0.0.0');
  assert.equal(placeholder.port,0);
  assert.equal(placeholder.unconfigured,true);
  assert.equal(settings.containers.find(c=>c.id==='W').profileId,placeholder.id);
  const restarted=await boot(h.d);
  assert.ok((await route(restarted,'work.test')).blocked);
  const fixed={...office,id:placeholder.id};
  await restarted.save({profiles:[fixed]});
  assert.equal((await route(restarted,'work.test')).blocked,null);
  assert.equal(restarted.api.proxy.onRequest.fire({...h.eventData,requestId:'fixed',cookieStoreId:'W',
    url:'https://work.test/',tabId:-1,type:'other'})[0].host,office.host);
});

test('SYNC-005 resolve a normalized name without sending or replacing local credentials',async()=>{
  const d=disk();
  d.local.settings.profiles.push({...office,name:'OFFICE'});
  const h=await boot(d);
  const next=snapshot();
  next.profiles=['Office'];
  next.containers[0].profileName='Office';
  const {settings}=await h.deliver(records(next));
  assert.equal(settings.containers.find(c=>c.id==='W').profileId,office.id);
  assert.equal(settings.profiles.length,1);
  assert.deepEqual({...settings.profiles[0],name:'Office'},office);
  assert.doesNotMatch(JSON.stringify(d.writes),/lab-only-secret|private-proxy/);
});

for (const [type,tabId,cookieStoreId] of [['main_frame',2,'W'],['other',-1,'W'],['other',-1,'firefox-default']]) {
  test('SYNC-005 block unresolved Office on '+type+' in '+cookieStoreId,async()=>{
    const h=await boot();
    await openWork(h);
    const d={...h.eventData,url:'https://work.test/file',type,tabId,cookieStoreId};
    assert.ok(!h.start({...d,requestId:'before'}).cancel);
    await h.deliver(needsProxy());
    const selected=h.api.proxy.onRequest.fire(d);
    const response=h.api.webRequest.onBeforeRequest.fire({...d,proxyInfo:selected?.[0]});
    assert.equal(response.cancel,true,'Do not send this request while the required local proxy is missing');
    assert.equal(selected?.[0]?.connectionIsolationKey,'umac-denied');
    assert.equal(selected[0].proxyDNS,true);
    assert.ok(!h.start({...h.eventData,requestId:'unrelated',tabId:-1,type:'other'}).cancel);
  });
}

for (const collision of [false,true]) test('SYNC-005 chained offline proxy rename, collision='+collision,async()=>{
  const d=disk({proxy:true});
  if (collision) d.local.settings.profiles.push({...office,name:'Final',id:'extra',password:'different'});
  const before=structuredClone(d.local.settings.profiles);
  const h=await boot(d),next=structuredClone(d.local.syncState.base);
  next.renames=[{from:'Office',to:'Interim'},{from:'Interim',to:'Final'}];
  next.profiles=['Final'];
  next.containers[0].profileName='Final';
  const after=await h.deliver(records(next,{seq:3}));
  if (collision) {
    assert.deepEqual(after.settings.profiles,before);
    assert.ok(after.sync?.conflicts?.length,'Ask about the existing profile named Final');
  } else {
    assert.deepEqual(after.settings.profiles,[{...office,name:'Final'}]);
    assert.equal(after.settings.containers.find(c=>c.id==='W').profileId,office.id);
  }
  assert.doesNotMatch(JSON.stringify(d.writes),/lab-only-secret|different|private-proxy/);
});

// Deliver only a peer's keys. Neither the relay nor the test computes the expected merge.
async function relay(from,to) {
  const author=from.d.local.syncState.device;
  const data=from.d.sync;
  const head=data['sync.head.'+author];
  const parts=Object.keys(data).filter(k=>k.startsWith('sync.1.'+author+'.'+head.seq+'.'));
  return to.deliver(Object.fromEntries([...parts,'sync.head.'+author].map(k=>[k,data[k]])));
}

for (const order of ['pc','laptop']) test('SYNC-006 independent edits converge and target conflict survives restart, first '+order,async()=>{
  const pc=await boot(),laptop=await boot(disk({device:'laptop',mapping:{[work]:'L',[personal]:'M'}}));
  await pc.save({keepOriginalTab:false,
    assignments:[rule('work.test','W'),rule('example.org','P','pc-add')]});
  await laptop.save({keepEmptyDestinationTabs:true,
    assignments:[rule('work.test','L'),rule('example.org','L','laptop-add')]});
  const [a,b]=order==='pc'?[pc,laptop]:[laptop,pc];
  const after=await boot(a.d);
  const result=await relay(b,after);
  assert.equal(result.settings.keepOriginalTab,false,'Preserve the independent PC edit');
  assert.equal(result.settings.keepEmptyDestinationTabs,true,'Preserve the independent laptop edit');
  assert.equal(result.sync.conflicts.length,1);
  const [conflict]=result.sync.conflicts;
  assert.deepEqual(new Set([conflict.local.target,conflict.remote.target]),new Set([work,personal]));
  const resolved=await after.options('syncResolve',{id:conflict.id,choice:'remote'});
  assert.ok(!resolved.error,resolved.error);
  await relay(after,b);
  await relay(b,after);
  for (const h of [after,b]) {
    const current=await h.state();
    const matching=current.settings.assignments.filter(r=>r.host==='example.org');
    assert.equal(matching.length,1);
    assert.equal(matching[0].target,h.d.local.syncState.mapping[conflict.remote.target]);
    assert.deepEqual(current.sync.conflicts,[]);
    assert.equal(current.settings.keepOriginalTab,false);
    assert.equal(current.settings.keepEmptyDestinationTabs,true);
  }
});

test('SYNC-006 a local edit versus remote deletion keeps tabs until the conflict is resolved',async()=>{
  const h=await boot(),id=await openWork(h);
  await h.api.contextualIdentities.update('W',{name:'My Work'});
  await h.state();
  const state=await h.deliver(deletion());
  assert.equal(state.settings.containers.find(c=>c.id==='W').name,'My Work');
  assert.ok(h.tabs.has(id));
  assert.deepEqual(h.d.removed,[]);
  assert.equal(state.sync?.conflicts?.length,1,'Surface edit versus delete');
});

test('SYNC-006 a partial revision cannot close tabs and is retried once complete',async()=>{
  const h=await boot(),id=await openWork(h);
  const all=deletion(),key='sync.1.laptop.2.0';
  const partial=await h.deliver({'sync.head.laptop':all['sync.head.laptop']});
  assert.ok(h.tabs.has(id));
  assert.deepEqual(h.d.removed,[]);
  assert.equal(partial.sync?.status,'incomplete');
  await h.deliver({[key]:all[key]});
  assert.deepEqual(h.d.removed,['W']);
  assert.ok(!h.tabs.has(id));
});

test('SYNC-006 invalid snapshots cannot change local settings or execute embedded deletions',async()=>{
  const h=await boot(),id=await openWork(h);
  const before=structuredClone(h.d.local.settings);
  const bad={...snapshot(),keepOriginalTab:'yes',deleted:[work],containers:[]};
  const state=await h.deliver(records(bad));
  assert.deepEqual(h.d.local.settings,before);
  assert.deepEqual(h.d.removed,[]);
  assert.ok(h.tabs.has(id));
  assert.equal(state.sync?.status,'invalid');
});

test('SYNC-006 quota rejection is visible and local edits survive restart for retry',async()=>{
  const h=await boot();
  h.d.faults.sync='QUOTA_BYTES exceeded';
  await h.save({keepOriginalTab:false});
  assert.equal((await h.state()).sync?.status,'error');
  assert.equal(h.d.sync['sync.head.pc'].seq,1);
  delete h.d.faults.sync;
  const after=await boot(h.d);
  assert.equal((await after.state()).settings.keepOriginalTab,false);
  assert.equal(readPublished(h.d.sync,'pc').keepOriginalTab,false);
});

test('SYNC-006 failed local commit cannot acknowledge or partially activate an incoming change',async()=>{
  const h=await boot();
  const before=structuredClone(h.d.local);
  h.d.faults.local='Local storage unavailable';
  const state=await h.deliver(records({...snapshot(),keepOriginalTab:false}));
  assert.deepEqual(state.settings,before.settings);
  assert.deepEqual(h.d.local,before);
  assert.equal(state.sync?.status,'error');
  delete h.d.faults.local;
  const after=await boot(h.d);
  assert.equal((await after.state()).settings.keepOriginalTab,false);
});

const incompatible={'sync.head.laptop':{format:999,seq:4,parts:1,seen:{pc:1,laptop:1}}};
const assign={kind:'assign',host:'example.org',mode:'domain',target:'P'};
for (const op of ['save','stale save','identity','restore','proxy','popup','menu','undo']) {
  test('SYNC-007 incompatible format rejects '+op+' in the background',async()=>{
    const h=await boot(disk({proxy:true}));
    // Keep an active same-container request and a valid undo before pausing.
    const original=await h.state();
    const settings=structuredClone(original.settings);
    settings.assignments.push(rule('login.example.org','P','login'));
    await h.save({assignments:settings.assignments});
    h.start();
    const token=(await h.message('current')).token;
    const execute={token,command:assign};
    if (op==='undo') {
      const initial=await h.message('execute',execute);
      assert.ok(initial.message,initial.error);
      assert.ok((await h.message('current')).canUndo);
    }
    let menu,view;
    if (op==='menu') {
      await h.api.menus.onClicked.fire({menuItemId:'assign'},h.tabs.get(1));
      view=[...h.tabs.values()].at(-1);
      menu=view.url.split('#')[1];
    }
    const before=await h.state(),backup=(await h.message('export')).backup;
    const identities=structuredClone(h.d.identities);
    const writes=h.d.writes.length;
    const {revision}=await h.deliver(incompatible);
    let response;
    if (op==='popup') response=await h.message('execute',execute);
    else if (op==='menu') response=await h.message('execute',{...execute,menu},{tab:view});
    else if (op==='undo') response=await h.message('undo');
    else if (op==='identity') response=await h.message('identity',{revision,id:'W',name:'New',color:'green',icon:'circle'});
    else if (op==='restore') response=await h.message('restore',{revision,backup,mapping:{W:'W',P:'P'}});
    else {
      const next=structuredClone(before.settings);
      if (op==='proxy') next.profiles[0].host='changed.test';
      else next.keepOriginalTab=false;
      response=await h.message('save',{revision:op==='stale save'?before.revision:revision,settings:next});
    }
    assert.ok(response.error,'A paused installation accepted '+op);
    assert.deepEqual((await h.state()).settings,before.settings);
    assert.deepEqual(h.d.identities,identities);
    assert.equal(h.d.writes.length,writes);
    assert.deepEqual((await h.message('export')).backup,backup);
  });
}

test('SYNC-007 incompatible startup stays read-only across restart and resumes on compatible data',async()=>{
  const d=disk();
  Object.assign(d.sync,incompatible);
  for (let i=0;i<2;i++) {
    const h=await boot(d);
    assert.equal((await h.state()).sync?.status,'incompatible');
    assert.equal((await route(h,'work.test')).target,'W');
    assert.ok(!h.start({...h.eventData,cookieStoreId:'W',url:'https://work.test/'}).cancel);
    assert.deepEqual(d.writes,[]);
  }
  const h=await boot(d);
  const resumed=await h.deliver(records({...snapshot(),keepOriginalTab:false},{seq:5}));
  assert.equal(resumed.sync.status,'ready');
  assert.equal(resumed.settings.keepOriginalTab,false);
  await h.save({keepOriginalTab:true});
  assert.equal(readPublished(d.sync,'pc').keepOriginalTab,true);
});
