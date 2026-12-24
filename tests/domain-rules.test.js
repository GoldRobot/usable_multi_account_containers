import test from 'node:test';
import assert from 'node:assert/strict';
import {Navigation} from '../src/navigation.js';
import {DEFAULT, decide} from '../src/routing.js';
import {boot,disk,rule,readPublished,work,records,snapshot} from './helpers/sync.js';

const domain=(host,target='W',id=host)=>({...rule(host,target,id),mode:'domain'});
const disabled=r=>({...r,enabled:false});
const start=async (rows=[],extra={})=>{
  const d=disk({enabled:false});
  Object.assign(d.local.settings,{assignments:rows},extra);
  return boot(d);
};
const add=async(h,r)=>h.options('addAssignment',{revision:(await h.state()).revision,rule:r});
async function review(h,selected=[],visible,revision) {
  const s=await h.state();
  return h.options('cleanupPreview',{revision:revision??s.revision,
    visible:visible??s.settings.assignments.map(r=>r.id),selected});
}
const apply=(h,token)=>h.options('cleanupApply',{token});

test('SET-006 Settings strips one label for new domains only, preserving exact hosts and legacy rules',async()=>{
  const legacy=domain('www.legacy.org');
  const h=await start([legacy],{inheritance:[{id:'inherit',mode:'domain',host:'www.legacy.org',enabled:true}]});
  const entries=[
    [domain('WWW.Example.org.'),'example.org'],[domain('www.shop.example.org'),'shop.example.org'],
    [domain('www.www.example.org'),'www.example.org'],[domain('mail.www.example.org'),'mail.www.example.org'],
    [domain('www2.example.org'),'www2.example.org'],[domain('www.example.co.uk'),'example.co.uk'],
    [domain('www。bücher.de','W','unicode'),'xn--bcher-kva.de'],[rule('www.example.org','P','exact'),'www.example.org'],
    [domain('www.city.kawasaki.jp'),'city.kawasaki.jp'],[domain('www.user.github.io'),'user.github.io']
  ];
  for (const [r,host] of entries) {
    const saved=await add(h,r);
    assert.ok(!saved.error,saved.error);
    assert.deepEqual(saved.settings.assignments.at(-1),{...r,host});
  }
  const {settings}=await h.state();
  assert.deepEqual(settings.assignments[0],legacy);
  assert.equal(settings.inheritance[0].host,legacy.host);
  const {backup}=await h.options('export');
  assert.deepEqual(backup.assignments,settings.assignments);
  assert.equal(backup.inheritance[0].host,legacy.host);
});

test('SET-006 unsafe shortening, stale input and parent collisions cannot write a rule',async()=>{
  const h=await start([disabled(domain('example.org','P'))]);
  const before=await h.state();
  for(const host of ['www.co.uk','www.github.io','www.a.kawasaki.jp','www.invalid','www.foo.invalid','www.example.org','www..org']){
    const result=await add(h,domain(host));
    assert.match(result.error,/suffix|hostname|domain|existing/i,host);
  }
  assert.ok((await h.options('addAssignment',{revision:before.revision-1,rule:domain('www.valid.org')})).error);
  assert.deepEqual((await h.state()).settings,before.settings);
});

test('SET-006 Assign and reopen previews and commits the same domain without rewriting the URL',async()=>{
  const nav=new Navigation(),s=(await (await start()).state()).settings;
  const url='https://www.www.example.com:8443/path?q=1#fragment';
  const {token}=nav.begin(1,'first',{url,sourceId:'W'},'W');
  const assign=(host,mode='domain',settings=s)=>nav.plan(settings,1,token,{kind:'assign',host,mode,target:'P'});
  const p=assign('WWW.WWW.Example.COM.');
  assert.equal(p.input.url,url);
  assert.equal(p.settings.assignments[0].host,'www.example.com');
  assert.equal(p.decision.routes[0].rule.host,'www.example.com');
  assert.equal(assign('www.www.example.com','exact').settings.assignments[0].host,'www.www.example.com');
  assert.throws(()=>assign('www.www.example.com','domain',p.settings),/existing|already|duplicate/i);
  assert.equal(s.assignments.length,0);
});

const chain=[domain('example.org'),domain('media.example.org'),domain('api.media.example.org'),
  domain('shop.example.org','P'),domain('www.shop.example.org'),disabled(domain('off.example.org')),
  rule('api.media.example.org','P','exact'),domain('otherexample.org'),domain('none.org',DEFAULT),
  domain('www.none.org',DEFAULT),domain('lone.org',DEFAULT)];

test('SET-007 review includes every redundant subdomain but respects intervening targets and visibility',async()=>{
  const h=await start(chain);
  const p=await review(h);
  assert.ok(!p.error,p.error);
  assert.deepEqual(p.items.map(i=>i.id).sort(),['api.media.example.org','media.example.org','www.none.org']);
  const shown=['www.shop.example.org','api.media.example.org','off.example.org','exact'];
  const filtered=await review(h,[],shown);
  assert.deepEqual(filtered.items.map(i=>i.id),['api.media.example.org']);
  assert.equal(filtered.items[0].parent,'media.example.org');
  for (const ids of [['www.shop.example.org'],['media.example.org'],['exact'],['off.example.org'],['absent']])
    assert.ok((await review(h,ids,shown)).error);
  assert.ok((await apply(h,p.token)).error);
  assert.deepEqual((await h.state()).settings.assignments,chain);
});

test('SET-007 selected chains preview final parents and preserve exact, inherited and Firefox outcomes',async()=>{
  const h=await start(chain,{inheritance:[{id:'inherit',host:'media.example.org',mode:'domain',enabled:true}]});
  h.d.associations.push({site:'media.example.org',cookieStoreId:'P'});
  h.api.contextualIdentities.onSiteAssociationChanged.fire({});
  const before=await h.state();
  const ids=['media.example.org','api.media.example.org'];
  const plan=await review(h,ids);
  assert.ok(plan.token,plan.error);
  for (const id of ids) {
    const item=plan.items.find(i=>i.id===id);
    assert.equal(item.parent,'example.org');
    assert.equal(item.before.target,'P');
    assert.equal(item.after.target,'P');
    assert.ok(item.after.inheritance);
  }
  assert.ok(plan.items.find(i=>i.id===ids[0]).after.native);
  assert.deepEqual((await h.state()).settings,before.settings);
  const after=await apply(h,plan.token);
  assert.ok(!after.error,after.error);
  assert.deepEqual(after.settings,{...before.settings,assignments:chain.filter(r=>!ids.includes(r.id))});
  assert.deepEqual(after.associations,before.associations);
  for(const sourceId of [DEFAULT,'P','W']) for (const name of [...ids,'child.api.media.example.org','www.shop.example.org']){
    const target=s=>decide(s,{url:'https://'+name,sourceId},before.associations).routes[0].target;
    assert.equal(target(after.settings),target(before.settings));
  }
  assert.ok((await apply(h,plan.token)).error);
  assert.deepEqual(h.actions,[]);
});

test('SET-007 stale, unreviewed and failed cleanup never claims success or partially updates settings',async()=>{
  const h=await start(chain);
  const ids=['media.example.org'];
  const old=await review(h,ids);
  assert.ok(old.token,old.error);
  assert.ok((await h.message('cleanupApply',{token:old.token})).error);
  await h.save({assignments:chain.slice(1)});
  assert.ok((await apply(h,old.token)).error);
  await h.save({assignments:chain});
  const plan=await review(h,ids);
  const newer=await review(h,['www.none.org']);
  assert.ok((await apply(h,plan.token)).error);
  h.d.faults.local='Failed write';
  assert.ok((await apply(h,newer.token)).error);
  assert.deepEqual(h.d.local.settings.assignments,chain);
});

test('SET-007 cleanup syncs accepted removals, retains local rules on stale delivery and respects pause',async()=>{
  const h=await boot();
  await h.save({assignments:chain.slice(0,3)});
  const ids=['media.example.org'];
  const current=await review(h,ids);
  assert.ok(current.token,current.error);
  const result=await apply(h,current.token);
  assert.ok(!result.error,result.error);
  const published=readPublished(h.d.sync,'pc');
  assert.deepEqual(published.assignments.map(r=>r.id).sort(),['api.media.example.org','example.org']);
  assert.ok(published.assignments.every(r=>r.target===work));
  const pending=await review(h,['api.media.example.org']);
  assert.ok(pending.token);
  await h.deliver(records(snapshot(),{format:2}));
  assert.ok((await h.state()).sync.readOnly);
  assert.ok((await apply(h,pending.token)).error);
  assert.equal((await h.state()).settings.assignments.length,2);
});
