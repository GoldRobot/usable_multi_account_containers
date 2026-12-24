import test from 'node:test';
import assert from 'node:assert/strict';
import {boot,disk,work,personal,records,snapshot,rule} from './helpers/sync.js';
import {validate,empty,backup,preview,restore} from '../src/settings.js';
import {DEFAULT,decide} from '../src/routing.js';
import {readRevisions} from '../src/sync-store.js';

const local=()=>disk({enabled:false});
const star=(h,assignmentDefault)=>h.save({assignmentDefault});
const packet=(value,seq=2,body=snapshot())=>{
  const data=records(body,{seq});
  data['sync.head.laptop'].assignmentDefault=value;
  return data;
};

test('SET-008 optional named identity survives restart and rename, never changes routing, clears on removal',async()=>{
  const d=local(),h=await boot(d);
  const old=(await h.state()).settings;
  assert.equal(old.assignmentDefault,undefined);
  assert.equal(empty().assignmentDefault,undefined);
  const {settings}=await star(h,'W');
  assert.equal(settings.assignmentDefault,'W');
  for(const name of ['work.test','unassigned.org']){
    const input={url:'https://'+name,sourceId:'P'};
    assert.deepEqual(decide(settings,input),decide(old,input));
  }
  await h.api.contextualIdentities.update('W',{name:'Team'});
  assert.equal((await h.state()).settings.assignmentDefault,'W');
  const again=await boot(d);
  assert.equal((await again.state()).settings.assignmentDefault,'W');
  assert.equal((await star(again,'P')).settings.assignmentDefault,'P');
  assert.equal((await star(again,null)).settings.assignmentDefault,undefined);
  await star(again,'W');
  await again.api.contextualIdentities.remove('W');
  await again.api.contextualIdentities.create({name:'Team',color:'blue',icon:'circle'});
  const result=await again.state();
  assert.equal(result.settings.assignmentDefault,undefined);
  assert.equal(d.local.settings.assignmentDefault,undefined);
  assert.equal(result.settings.assignments[0].target,'W');
  assert.deepEqual(d.writes,[]);
});

test('SET-008 backup uses the explicit mapping and rejects invalid defaults',async()=>{
  const data=local().local.settings;
  const settings=validate({...data,assignmentDefault:'W'});
  const clean=backup(settings);
  assert.equal(clean.assignmentDefault,'W');
  assert.ok(preview(data,clean).changes.some(x=>/default.*Work/i.test(x)));
  for(const id of ['','firefox-private',DEFAULT,'absent',{},true])
    assert.throws(()=>validate({...data,assignmentDefault:id}));
  assert.throws(()=>validate({...data,assignmentDefault:'P',containers:data.containers.map(c=>({...c,missing:true}))}));
  const h=await boot(local());
  let result;
  await restore(data,clean,{W:'P',P:'W'},h.api.contextualIdentities,async s=>{result=s;});
  assert.equal(result.assignmentDefault,'P');
  assert.equal(result.assignments[0].target,'P');
  assert.equal(preview(settings,data).backup.assignmentDefault,undefined);
});

test('SET-008 automatic choices never replace an existing rule or execute a stale preview',async()=>{
  const h=await boot(local());
  const rows=[...h.d.local.settings.assignments,{...rule('login.example.org','P','old'),enabled:false}];
  await h.save({assignments:rows,assignmentDefault:'W'});
  const {token,revision}=await h.message('current');
  const command={kind:'assign',mode:'exact',host:'LOGIN.example.org.',target:'W',useDefault:true,revision};
  assert.match((await h.message('plan',{token,command})).error,/existing|choose/i);
  assert.ok((await h.message('execute',{token,command})).error);
  assert.ok(!(await h.message('plan',{token,command:{...command,useDefault:false}})).error);
  const fresh={...command,mode:'domain',host:'example.org'};
  assert.equal((await h.message('plan',{token,command:fresh})).routes[0].target,'W');
  await star(h,'P');
  assert.ok((await h.message('execute',{token,command:fresh})).error);
  assert.deepEqual((await h.state()).settings.assignments,rows);
  assert.deepEqual(h.actions,[]);
});

test('SET-008 tab and link menu previews use the star with the original routing priority',async()=>{
  const h=await boot(local());
  await star(h,'W');
  for(const linkUrl of [undefined,'https://mail.example.org/']){
    await h.api.menus.onClicked.fire({menuItemId:'assign',linkUrl},h.tabs.get(1));
    const view=[...h.tabs.values()].at(-1);
    const menu=view.url.split('#')[1];
    const sender={tab:view,url:view.url};
    const current=await h.message('current',{menu},sender);
    assert.ok(!current.error,current.error);
    assert.equal(current.settings.assignmentDefault,'W');
    const command={kind:'assign',target:'W',mode:'domain',host:'example.org',
      useDefault:true,revision:current.revision};
    const plan=await h.message('plan',{menu,token:current.token,command},sender);
    assert.equal(plan.routes[0].target,'W');
  }
  assert.equal((await h.state()).settings.assignments.length,1);
});

test('SYNC-008 outgoing star uses only a UUID and explicit clear, with the original v1 payload',async()=>{
  const h=await boot();
  await star(h,'W');
  assert.equal(h.d.sync['sync.head.pc'].assignmentDefault,work);
  assert.deepEqual(JSON.parse(h.d.sync['sync.1.pc.2.0']),snapshot());
  assert.equal(readRevisions(h.d.sync).revisions.find(r=>r.author==='pc').body.assignmentDefault,work);
  await star(h,null);
  assert.equal(h.d.sync['sync.head.pc'].assignmentDefault,null);
  assert.doesNotMatch(JSON.stringify(h.d.writes),/"W"|"P"/);
});

test('SYNC-008 incoming selection, legacy edits, deletion and invalid metadata',async()=>{
  const h=await boot();
  assert.equal((await h.deliver(packet(work))).settings.assignmentDefault,'W');
  const legacy={...snapshot(),keepOriginalTab:false};
  const mixed=await h.deliver(records(legacy,{seq:3}));
  assert.equal(mixed.settings.assignmentDefault,'W');
  assert.equal(mixed.settings.keepOriginalTab,false);
  const invalid=await h.deliver(packet('W',4));
  assert.equal(invalid.sync.status,'invalid');
  assert.equal(invalid.settings.assignmentDefault,'W');
  assert.equal((await h.deliver(packet(null,5))).settings.assignmentDefault,undefined);
  await h.deliver(packet(work,6));
  const deleted={...snapshot(),deleted:[work],containers:snapshot().containers.slice(1)};
  assert.equal(readRevisions(packet(work,7,deleted)).status,'invalid');
  const result=await h.deliver(records(deleted,{seq:7}));
  assert.equal(result.settings.assignmentDefault,undefined);
  assert.deepEqual(h.d.removed,['W']);
  assert.deepEqual(h.d.writes,[]);
});

test('SYNC-008 concurrent stars offer both choices and resolve by UUID',async()=>{
  for(const choice of ['local','remote']){
    const h=await boot();
    await star(h,'P');
    const seen=await h.deliver(packet(work));
    assert.equal(seen.settings.assignmentDefault,'P');
    const [conflict]=seen.sync.conflicts;
    assert.equal(conflict.key,'assignmentDefault');
    assert.equal(conflict.remote,work);
    const resolved=await h.options('syncResolve',{id:conflict.id,choice});
    assert.equal(resolved.settings.assignmentDefault,choice==='remote'?'W':'P');
    assert.equal(h.d.sync['sync.head.pc'].assignmentDefault,choice==='remote'?work:personal);
  }
});

test('SYNC-008 reviewed download and merge map the incoming default without overriding a competing star',async()=>{
  for (const mode of ['download','merge','upload']) {
    const d=local();
    Object.assign(d.sync,packet(work));
    const h=await boot(d);
    await star(h,'P');
    const p=await h.options('syncPreview',{mode});
    assert.equal(p.incoming.assignmentDefault,work);
    assert.equal(p.proposed.assignmentDefault,mode==='download'?work:personal);
    assert.equal(p.conflicts.length,mode==='merge'?1:0);
    const done=await h.options('syncApply',{token:p.token});
    assert.equal(done.settings.assignmentDefault,mode==='download'?'W':'P');
  }
});

test('SYNC-008 starring a local-only container links it and honors read-only pauses',async()=>{
  const d=local();
  Object.assign(d.sync,records(snapshot()));
  d.identities.push({cookieStoreId:'extra',name:'Extra',color:'blue',icon:'circle'});
  const h=await boot(d);
  const preview=await h.options('syncPreview',{mode:'download'});
  await h.options('syncApply',{token:preview.token});
  await star(h,'extra');
  const meta=d.local.syncState;
  assert.ok(meta.view.assignmentDefault);
  assert.equal(meta.mapping[meta.view.assignmentDefault],'extra');
  assert.ok(meta.view.containers.some(c=>c.id===meta.view.assignmentDefault));
  const paused=await h.deliver(records(snapshot(),{format:999,seq:3}));
  const result=await h.options('save',{revision:paused.revision,settings:{...paused.settings,assignmentDefault:null}});
  assert.ok(result.error);
  assert.equal((await h.state()).settings.assignmentDefault,'extra');
});

test('SYNC-008 missing local store stays unselected across restart without clearing the peer',async()=>{
  const d=disk();
  d.identities=d.identities.filter(c=>c.cookieStoreId!=='W');
  d.identities.push({cookieStoreId:'different',name:'Work',color:'blue',icon:'circle'});
  const h=await boot(d);
  const updated=await h.deliver(packet(work));
  assert.equal(updated.sync.status,'ready');
  assert.equal(updated.settings.assignmentDefault,undefined);
  assert.equal(updated.settings.containers.find(c=>c.id==='W').missing,true);
  const restarted=await boot(d);
  assert.equal((await restarted.state()).settings.assignmentDefault,undefined);
  await restarted.save({keepOriginalTab:false});
  assert.equal(d.sync['sync.head.pc'].assignmentDefault,work);
  assert.deepEqual(d.removed,[]);
});

test('SYNC-008 opting out keeps later changes local and ignores an incoming clear',async()=>{
  const h=await boot();
  await star(h,'W');
  const saved=structuredClone(h.d.sync);
  await h.options('syncDisable');
  await star(h,'P');
  assert.deepEqual(h.d.sync,saved);
  const result=await h.deliver(packet(null,3));
  assert.equal(result.settings.assignmentDefault,'P');
  assert.equal(result.sync.enabled,false);
  assert.equal((await (await boot(h.d)).state()).settings.assignmentDefault,'P');
});

test('SET-008 a stronger local rule and Firefox priority survive a starred domain preview',async()=>{
  const h=await boot(local());
  await h.save({assignmentDefault:'W',assignments:[rule('login.example.org','P')]});
  const preview=async()=>{
    const {token,revision}=await h.message('current');
    return h.message('plan',{token,command:{kind:'assign',mode:'domain',host:'example.org',
      target:'W',useDefault:true,revision}});
  };
  assert.equal((await preview()).routes[0].target,'P');
  await h.save({assignments:[]});
  h.d.associations.push({site:'login.example.org',cookieStoreId:'P'});
  h.api.contextualIdentities.onSiteAssociationChanged.fire({});
  assert.ok((await preview()).routes[0].native);
  assert.equal((await preview()).routes[0].target,'P');
  assert.equal((await h.state()).settings.assignments.length,0);
  assert.deepEqual(h.actions,[]);
});
