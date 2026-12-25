import test from 'node:test';
import assert from 'node:assert/strict';
import {boot,disk,readPublished,work} from './helpers/sync.js';
import {setup} from './helpers/background.js';

async function limit(h,id,value,revision) {
  return h.message('setLimit',{id,limit:value,revision:revision??(await h.state()).revision});
}

test('SET-010 change one limit from No Container without opening a tab or replacing settings',async()=>{
  const h=await boot(disk({enabled:false,proxy:true}));
  Object.assign(h.tabs.get(1),{cookieStoreId:'firefox-default',url:'about:newtab'});
  const before=await h.state(),tab={...h.tabs.get(1)};
  const result=await h.message('setLimit',{revision:before.revision,id:'W',limit:true,
    settings:{profiles:[],assignments:[]}});
  assert.ok(result.message,result.error);
  const expected=structuredClone(before.settings);
  expected.containers[0].limit=true;
  assert.deepEqual(h.d.local.settings,expected);
  assert.deepEqual((await h.state()).settings,expected);
  assert.deepEqual(h.d.sync,{});
  assert.deepEqual(h.tabs.get(1),tab);
  assert.deepEqual(h.actions,[]);
  assert.ok((await limit(h,'W',false)).message);
  assert.deepEqual(h.d.local.settings,before.settings);
});

test('SET-010 reject stale, duplicate, malformed and non-toolbar changes',async()=>{
  const h=await boot(disk({enabled:false}));
  const {revision}=await h.state(),edit={id:'W',limit:true,revision};
  const [first,replay]=await Promise.all([h.message('setLimit',edit),h.message('setLimit',edit)]);
  assert.ok(first.message,first.error);
  assert.match(replay.error,/changed/i);
  const after=await h.state();
  for (const bad of [{id:'firefox-default'},{id:'missing'},{id:'W',limit:'false'},
    {limit:0},{limit:null},{revision:undefined},{revision}]) {
    assert.ok((await h.message('setLimit',{id:'W',revision:after.revision,limit:false,...bad})).error);
  }
  const update={revision:after.revision,id:'W',limit:false};
  assert.ok((await h.options('setLimit',update)).error);
  assert.equal(h.message('setLimit',update,{tab:{incognito:true}}),undefined);
  h.tabs.get(1).incognito=true;
  assert.ok((await h.message('setLimit',update)).error);
  assert.deepEqual(await h.state(),after);
  assert.deepEqual(h.actions,[]);
});

test('SET-010 disappearing and renamed identities cannot redirect stale row actions',async()=>{
  for (const change of ['deleted','renamed']) {
    const h=await boot(disk({enabled:false}));
    const before=await h.state();
    // Firefox has changed the identity but its change event has not arrived yet.
    if (change==='deleted') h.d.identities.shift();
    else h.d.identities[0].name='Different';
    const args={id:'W',revision:before.revision};
    assert.match((await h.message('setLimit',{...args,limit:true})).error,/container/i);
    assert.ok((await h.message('open',args)).error);
    assert.deepEqual(h.d.local.settings,before.settings);
    assert.deepEqual(h.actions,[]);
  }
});

test('SET-010 storage refusal or a lost write never reports a saved limit',async()=>{
  for (const failure of ['quota','ignored']) {
    const h=await boot(disk({enabled:false}));
    const before=await h.state();
    if (failure==='quota') h.d.faults.local=failure;
    else h.api.storage.local.set=async()=>{};
    const response=await limit(h,'W',true);
    assert.match(response.error,/quota|not saved/i);
    assert.deepEqual(await h.state(),before);
    assert.deepEqual(h.d.local.settings,before.settings);
    assert.deepEqual(h.actions,[]);
  }
});

test('SET-010 update unmatched routing and Reopen once while keeping explicit rules',async()=>{
  const h=await boot(disk({enabled:false}));
  h.tabs.get(1).cookieStoreId='firefox-default';
  const route=async host=>(await h.message('test',{input:{sourceId:'W',url:'https://'+host+'/'}})).routes[0].target;
  for (const value of [true,false]) {
    const old=await h.message('current');
    assert.ok((await limit(h,'W',value)).message);
    assert.equal(await route('unmatched.test'),value?'firefox-default':'W');
    assert.equal(await route('work.test'),'W');
    assert.equal((await h.message('current')).allowed.includes('W'),!value);
    const stale=await h.message('plan',{token:old.token,command:{kind:'assign',mode:'exact',
      host:'example.org',target:'W',revision:old.revision}});
    assert.match(stale.error,/changed/i);
  }
  assert.deepEqual(h.actions,[]);
});

test('SET-010 backup keeps the limit across restore and a new background session',async()=>{
  const h=await boot(disk({enabled:false}));
  assert.ok((await limit(h,'W',true)).message);
  const {backup}=await h.message('export');
  assert.equal(backup.containers[0].limit,true);
  assert.ok((await limit(h,'W',false)).message);
  const restore=await h.options('restore',{backup,revision:(await h.state()).revision,mapping:{W:'W',P:'P'}});
  assert.ok(!restore.error,restore.error);
  const restarted=await boot(h.d);
  assert.deepEqual((await restarted.state()).settings.containers.map(c=>c.limit),[true,false]);
});

test('SET-010 sync the limit by UUID and keep local proxy credentials private',async()=>{
  const h=await boot(disk({proxy:true}));
  assert.ok((await limit(h,'W',true)).message);
  const sent=readPublished(h.d.sync,'pc');
  assert.equal(sent.containers.find(c=>c.id===work).limit,true);
  assert.doesNotMatch(JSON.stringify(sent),/private-proxy|lab-only-secret|lab-user/);
  assert.equal(h.d.local.settings.profiles[0].password,'lab-only-secret');
});

test('SET-010 read-only Sync rejects limit writes but allows a new container tab',async()=>{
  const h=await boot();
  const paused=await h.deliver({'sync.head.laptop':{format:999,seq:4,parts:1,seen:{pc:1,laptop:1}}});
  assert.equal((await h.message('current')).readOnly,true);
  assert.match((await limit(h,'W',true)).error,/read-only/i);
  const result=await h.message('open',{id:'W',revision:paused.revision});
  assert.ok(result.message,result.error);
  assert.deepEqual(h.actions,['create']);
  assert.equal(h.tabs.get(2).cookieStoreId,'W');
  assert.deepEqual((await h.state()).settings,paused.settings);
});

test('SET-010 saving a limit invalidates the previous assignment undo',async()=>{
  const {message,start,eventData,api,actions,read}=await setup();
  start();
  api.webRequest.onCompleted.fire(eventData);
  const {token}=await message('current');
  const command={kind:'assign',mode:'domain',host:'example.org',target:'W'};
  assert.ok((await message('execute',{token,command})).message);
  const before=await message('current');
  assert.equal(before.canUndo,true);
  assert.ok((await message('setLimit',{id:'W',limit:false,revision:before.revision})).message);
  assert.equal((await message('current')).canUndo,false);
  assert.ok((await message('undo')).error);
  assert.deepEqual(read().assignments,before.settings.assignments);
  assert.deepEqual(actions,[]);
});
