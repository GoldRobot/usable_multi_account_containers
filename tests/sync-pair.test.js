import test from 'node:test';
import assert from 'node:assert/strict';
import {boot,disk,office,work,personal,records,rule,snapshot,readPublished} from './helpers/sync.js';

const link=async(h,mode)=>{
  const p=await h.options('syncPreview',{mode});
  assert.ok(p.token,p.error);
  const applied=await h.options('syncApply',{token:p.token});
  assert.ok(!applied.error,applied.error);
  return h.d.local.syncState;
};
const peer=async (from,to)=>{
  const author=from.d.local.syncState.device;
  const keys=Object.keys(from.d.sync).filter(k=>k==='sync.head.'+author || k.startsWith('sync.1.'+author+'.'));
  return to.deliver(Object.fromEntries(keys.map(k=>[k,from.d.sync[k]])));
};

test('SYNC-002 review invalidated by a new peer revision cannot replace settings',async()=>{
  const h=await boot(disk({enabled:false}));
  const p=await h.options('syncPreview',{mode:'upload'});
  const before=structuredClone(h.d.local);
  await h.deliver(records(snapshot()));
  assert.ok((await h.options('syncApply',{token:p.token})).error);
  assert.deepEqual(h.d.local,before);
  assert.deepEqual(h.d.writes,[]);
});

test('SYNC-003 two independently enrolled peers use local IDs and servers across restart',async()=>{
  const a=await boot(disk({enabled:false,proxy:true}));
  const d=disk({enabled:false,proxy:true,mapping:{[work]:'L',[personal]:'M'}});
  d.local.settings.profiles[0].host='other.test';
  const b=await boot(d);
  const author=await link(a,'upload');
  await peer(a,b);
  const joined=await link(b,'download');
  const key=Object.keys(author.mapping).find(id=>author.mapping[id]==='W');
  assert.equal(joined.mapping[key],'L');
  await b.api.contextualIdentities.update('L',{name:'Team'});
  await b.state();
  const result=await peer(b,a);
  assert.equal(result.settings.containers.find(c=>c.id==='W').name,'Team');
  assert.equal(result.settings.profiles[0].host,office.host);
  const restarted=await boot(d);
  await a.save({profiles:[{...office,name:'Local gateway'}]});
  const back=await peer(a,restarted);
  assert.equal(back.settings.profiles[0].host,'other.test');
  assert.equal(back.settings.profiles[0].name,'Local gateway');
  assert.equal(back.settings.assignments[0].target,'L');
  assert.deepEqual(back.sync.conflicts,[]);
  assert.equal(restarted.d.sync['sync.head.'+joined.device].seq,1,'Remote apply cannot republish edits');
});

test('SYNC-004 sequential rename and deletion from one writer share a local acknowledgement',async()=>{
  const h=await boot();
  const next=snapshot();
  next.containers[0].name='Team';
  await h.deliver(records(next));
  next.deleted=[work];
  next.containers.shift();
  const result=await h.deliver(records(next,{seq:3,seen:{pc:1,laptop:2}}));
  assert.deepEqual(h.d.removed,['W']);
  assert.deepEqual(result.sync.conflicts,[]);
});

test('SYNC-004 retry needs a current deletion record before closing any tabs',async()=>{
  const h=await boot();
  const {id}=await h.api.tabs.create({cookieStoreId:'W',active:false,url:'https://work.test/'});
  const removal=records({...snapshot(),deleted:[work],containers:snapshot().containers.slice(1)});
  h.d.faults.close=id;
  assert.deepEqual((await h.deliver(removal)).sync.pendingDeletions,[work]);
  delete h.d.faults.close;
  await h.deliver({'sync.head.laptop':undefined});
  await h.options('syncRetry');
  assert.ok(h.tabs.has(id));
  assert.deepEqual(h.d.removed,[]);
  await h.deliver(removal);
  await h.options('syncRetry');
  assert.deepEqual(h.d.removed,['W']);
});

test('SYNC-007 keep an explicit native deletion local until compatible data returns',async()=>{
  const h=await boot();
  await h.deliver({'sync.head.laptop':{format:999,seq:4,parts:1,seen:{pc:1}}});
  await h.api.contextualIdentities.remove('W');
  await h.state();
  assert.deepEqual(h.d.writes,[]);
  const after=await boot(h.d);
  const state=await after.deliver(records({...snapshot(),keepOriginalTab:false},{seq:5}));
  assert.equal(state.sync.status,'ready');
  assert.deepEqual(readPublished(h.d.sync,'pc').deleted,[work]);
  assert.equal(state.settings.keepOriginalTab,false);
});

test('SYNC-002 reconnect after opting out keeps a single device writer and the proxy private',async()=>{
  const h=await boot(disk({enabled:false,proxy:true}));
  const first=await link(h,'upload');
  await h.options('syncDisable');
  const after=await boot(h.d);
  const second=await link(after,'merge');
  assert.equal(second.device,first.device);
  assert.equal(Object.keys(h.d.sync).filter(k=>k.startsWith('sync.head.')).length,1);
  const {backup}=await after.options('exportRecovery');
  assert.doesNotMatch(JSON.stringify(backup),/lab-only-secret|lab-user|syncState/);
});

test('SYNC-005 unconfigured placeholders survive a local backup without gaining an endpoint',async()=>{
  const h=await boot(),next=snapshot();
  next.profiles=['Office'];
  next.containers[0].profileName='Office';
  await h.deliver(records(next));
  const {backup}=await h.message('export');
  assert.equal(backup.profiles[0].unconfigured,true);
  const other=await boot(disk({enabled:false}));
  const result=await other.message('restore',{backup,mapping:{W:'W',P:'P'},revision:(await other.state()).revision});
  assert.ok(!result.error,result.error);
  assert.equal(result.sync.enabled,false);
  assert.equal(result.settings.profiles[0].unconfigured,true);
  assert.ok(other.start({...other.eventData,tabId:-1,type:'other',cookieStoreId:'W'}).cancel);
});

test('SYNC-006 multi-part Unicode edits are invisible until every part arrives',async()=>{
  const a=await boot(),b=await boot(disk({device:'laptop'}));
  const profiles=Array.from({length:34},(_,i)=>({...office,id:'proxy-'+i,name:'🇩🇪'.repeat(35)+' '+i}));
  await a.save({profiles,keepOriginalTab:false});
  const data=a.d.sync,head=data['sync.head.pc'];
  assert.ok(head.parts>1);
  assert.deepEqual(readPublished(data,'pc').profiles,profiles.map(p=>p.name));
  for (const [k,v] of Object.entries(data)) assert.ok(Buffer.byteLength(k+JSON.stringify(v))<=8192);
  await b.deliver({'sync.head.pc':head});
  for (let i=head.parts-1;i>=0;i--) {
    const k='sync.1.pc.'+head.seq+'.'+i;
    const {settings}=await b.deliver({[k]:data[k]});
    assert.equal(settings.keepOriginalTab,i!==0);
    assert.equal(settings.profiles.length,i===0?profiles.length:0);
    assert.ok(settings.profiles.every(p=>p.unconfigured));
  }
});

test('SYNC-006 a later independent change cannot hide an unresolved conflict',async()=>{
  const h=await boot(),remote=snapshot();
  await h.save({assignments:[rule('work.test','W'),rule('example.test','W','local')]});
  remote.assignments.push(rule('example.test',personal,'remote'));
  const first=await h.deliver(records(remote));
  assert.equal(first.sync.conflicts.length,1);
  remote.keepOriginalTab=false;
  const second=await h.deliver(records(remote,{seq:3,seen:{pc:1,laptop:2}}));
  assert.equal(second.settings.keepOriginalTab,false);
  assert.equal(second.sync.conflicts.length,1);
  assert.equal(second.sync.conflicts[0].remote.target,personal);
});
