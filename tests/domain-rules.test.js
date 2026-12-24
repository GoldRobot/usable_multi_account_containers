import test from 'node:test';
import assert from 'node:assert/strict';
import {Navigation} from '../src/navigation.js';
import {DEFAULT, decide, validateRules, winner} from '../src/routing.js';
import {assignmentDraft,wwwPlan} from '../src/domain-rules.js';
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

test('SET-006 pasted addresses save only the hostname in settings, backup and Sync',async()=>{
  const h=await boot();
  const cases=[
    [domain('https://www.nexusmods.com/','W','nexus'),'nexusmods.com'],
    [domain('HTTP://WWW.WWW.Bücher.de.:8042/private/path?q=hidden#token','W','twice'),'www.xn--bcher-kva.de'],
    [domain('https://api.example.org:443/a@b','W','api'),'api.example.org'],
    [rule('https://www.nexusmods.com/game?key=hidden','P','literal'),'www.nexusmods.com'],
    [rule('http://[::1]:8000/path','W','ip'),'[::1]'],
    [rule('http://intranet/','W','local'),'intranet']
  ];
  for (const [r,host] of cases) {
    const saved=await add(h,r);
    assert.ok(!saved.error,saved.error);
    assert.deepEqual(saved.settings.assignments.at(-1),{...r,host});
  }
  const {backup}=await h.options('export');
  const published=readPublished(h.d.sync,'pc');
  assert.equal(published.assignments.find(r=>r.id==='nexus').host,'nexusmods.com');
  assert.doesNotMatch(JSON.stringify([backup,h.d.local,h.d.writes]),/hidden|private\/path|:8042|https?:\/\//i);
  assert.deepEqual(h.actions,[]);
});

test('SET-006 URL input rejects ambiguous addresses, credentials, unsafe parents and duplicates',async()=>{
  const h=await start([disabled(domain('example.org','P'))]);
  const before=await h.state();
  for (const host of ['https://www.example.org/x','https://www.co.uk/','https://www.github.io/',
      'https://user:pass@www.example.com/','https://@example.com/','ftp://example.com/',
      'https:///example.com','https://','https://a.com:65536','https://a.com:bad/',
      'https://bad host.com/','https://bad..com/','http://a.com\\@other.com','https://127.0.0.1/',
      'example.com/path','http://localhost/']) {
    const result=await add(h,domain(host,'W','bad'));
    assert.ok(result.error,host);
    assert.doesNotMatch(result.error,/user:pass/);
  }
  assert.deepEqual(await h.state(),before);
  const malformed={...before.settings,assignments:[domain('https://www.example.net/','W','saved')]};
  assert.ok((await h.options('save',{revision:before.revision,settings:malformed})).error);
});

test('SET-006 toolbar accepts a URL draft without changing the opened address or overriding a rule',async()=>{
  const nav=new Navigation(), s=(await (await start([],{assignmentDefault:'W'})).state()).settings;
  const url='https://www.nexusmods.com:8443/mods?game=1#item';
  const {token}=nav.begin(1,'first',{url,sourceId:'P'},'P');
  const plan=(host,mode='domain',settings=s)=>nav.plan(settings,1,token,{kind:'assign',target:'W',
    useDefault:true,mode,host});
  const p=plan('http://www.nexusmods.com/other');
  assert.equal(p.input.url,url);
  assert.equal(p.settings.assignments[0].host,'nexusmods.com');
  assert.equal(plan(url,'exact').settings.assignments[0].host,'www.nexusmods.com');
  assert.throws(()=>plan(url,'domain',p.settings),/existing|already/);
  assert.throws(()=>plan('https://www.example.org/'));
  assert.throws(()=>plan('https://user:pass@www.nexusmods.com/'));
  assert.equal(s.assignments.length,0);
});

async function www(h,selected=[],visible,revision) {
  const s=await h.state();
  return h.options('cleanupPreview',{kind:'www',revision:revision??s.revision,
    visible:visible??s.settings.assignments.map(r=>r.id),selected});
}
const oldWWW=[domain('www.nexusmods.com'),domain('example.org'),domain('www.example.org'),
  domain('different.com','P'),domain('www.different.com'),disabled(domain('off.com')),domain('www.off.com'),
  domain('www.github.io'),domain('www.co.uk'),domain('www.flag.invalid'),disabled(domain('www.disabled.org')),
  rule('www.exact.com','P','exact'),domain('www2.similar.org'),domain('sub.www.example.org'),
  domain('www.user.github.io',DEFAULT),domain('www.www.deep.org')];

test('SET-009 classify www rules with hidden parents, disabled entries, suffixes and conflicts',async()=>{
  const h=await start(oldWWW);
  const before=await h.state();
  const initial=await www(h);
  assert.ok(!initial.token);
  const actions=Object.fromEntries(initial.items.map(i=>[i.id,i.action]));
  assert.deepEqual(actions,{'www.nexusmods.com':'rename','www.example.org':'remove','www.different.com':'skip',
    'www.off.com':'skip','www.github.io':'skip','www.co.uk':'skip','www.flag.invalid':'skip',
    'www.disabled.org':'skip',exact:'skip','www.user.github.io':'rename','www.www.deep.org':'rename'});
  for (const item of initial.items.filter(i=>i.action==='skip')) {
    assert.ok(item.reason);
    assert.ok((await www(h,[item.id])).error);
  }
  const filtered=await www(h,[],['www.example.org','www.different.com']);
  assert.deepEqual(filtered.items.map(i=>i.action),['remove','skip']);
  assert.deepEqual(await h.state(),before);
});

test('SET-009 rename and remove in one reviewed write, preserve exceptions, IDs, Firefox and backup',async()=>{
  const h=await start(oldWWW,{assignmentDefault:'P',inheritance:[{host:'www.nexusmods.com',mode:'domain',enabled:true,id:'i'}]});
  h.d.associations.push({site:'www.nexusmods.com',cookieStoreId:'P'});
  h.api.contextualIdentities.onSiteAssociationChanged.fire({});
  const before=await h.state();
  const selected=['www.example.org','www.nexusmods.com','www.www.deep.org','www.user.github.io'];
  const plan=await www(h,selected);
  assert.ok(plan.token,plan.error);
  const rename=plan.items.find(i=>i.host==='www.nexusmods.com');
  assert.equal(rename.parent,'nexusmods.com');
  assert.equal(rename.before.target,DEFAULT);
  assert.equal(rename.after.target,'W');
  assert.deepEqual(await h.state(),before);
  const saved=await apply(h,plan.token);
  const assignments=oldWWW.filter(r=>r.id!=='www.example.org').map(r=>selected.includes(r.id)?{...r,host:r.host.slice(4)}:r);
  assert.deepEqual(saved.settings,{...before.settings,assignments});
  assert.deepEqual(saved.associations,before.associations);
  assert.deepEqual((await h.options('export')).backup.assignments,assignments);
  assert.deepEqual(h.actions,[]);
  assert.ok((await apply(h,plan.token)).error);
});

test('SET-009 nested www removals preview the final surviving parent, even when it moves',async()=>{
  const ids=['www.example.org','www.www.example.org','www.www.www.example.org'];
  const h=await start(ids.map(id=>domain(id)));
  const plan=await www(h,ids);
  assert.ok(plan.token,plan.error);
  assert.deepEqual(plan.items.map(i=>i.parent),Array(3).fill('example.org'));
  assert.deepEqual((await apply(h,plan.token)).settings.assignments,[domain('example.org','W',ids[0])]);
});

test('SET-009 stale, hidden, mixed, duplicate and failed www batches cannot partly apply',async()=>{
  const h=await start(oldWWW);
  const ids=['www.nexusmods.com','www.example.org'];
  for (const bad of [[ids[0],ids[0]], [...ids,'exact'],[...ids,'missing'],['sub.www.example.org']])
    assert.ok((await www(h,bad)).error);
  assert.ok((await www(h,ids,[ids[1]])).error);
  const pending=await www(h,ids);
  assert.ok(pending.token,pending.error);
  await h.save({assignments:[...oldWWW,domain('nexusmods.com','P')]});
  assert.ok((await apply(h,pending.token)).error);
  assert.ok((await www(h,ids)).error);
  await h.save({assignments:oldWWW});
  const retry=await www(h,ids);
  assert.ok((await h.message('cleanupApply',{token:retry.token})).error);
  h.d.faults.local='Failed write';
  assert.match((await apply(h,retry.token)).error,/Failed write/);
  assert.deepEqual(h.d.local.settings.assignments,oldWWW);
});

test('SET-009 Sync shares confirmed www changes only and pauses read-only cleanup',async()=>{
  const h=await boot();
  await h.save({assignments:oldWWW});
  const count=h.d.writes.length;
  const pending=await www(h,['www.nexusmods.com','www.example.org']);
  assert.ok(pending.token,pending.error);
  assert.equal(h.d.writes.length,count);
  const result=await apply(h,pending.token);
  assert.ok(!result.error,result.error);
  const published=readPublished(h.d.sync,'pc');
  assert.equal(published.assignments.find(i=>i.id==='www.nexusmods.com').target,work);
  assert.equal(published.assignments.find(i=>i.id==='www.nexusmods.com').host,'nexusmods.com');
  assert.ok(!published.assignments.some(i=>i.id==='www.example.org'));
  const current=await www(h,['www.www.deep.org']);
  assert.ok(current.token);
  await h.deliver(records(snapshot(),{format:2}));
  assert.ok((await h.state()).sync.readOnly);
  assert.ok((await apply(h,current.token)).error);
  assert.ok((await www(h)).error);
});

test('SET-006 edited URL retains www and discarded query details stay out of the preview',()=>{
  const s={containers:[{id:'P',name:'Personal'}],assignments:[domain('example.org','P')]};
  const url='https://www.example.org:8080/a?token=hidden#private';
  const edit=assignmentDraft(s,url,'domain',true);
  assert.equal(edit.host,'www.example.org');
  assert.equal(edit.prefix,'https://');
  assert.equal(edit.suffix,':8080/a?…#…');
  assert.doesNotMatch(JSON.stringify(edit),/hidden|private/);
  assert.throws(()=>assignmentDraft(s,url,'domain'),/already/);
});

test('SET-009 all selections in four-level www chains preserve existing domain destinations',()=>{
  const hosts=['example.org','www.example.org','www.www.example.org','www.www.www.example.org'];
  // Each position can be absent, disabled, Work or Personal.
  for (let mask=0;mask<256;mask++) {
    const assignments=hosts.flatMap((host,i)=>{
      const state=(mask>>(2*i))&3;
      return state===0?[]:[state===1?disabled(domain(host)):domain(host,state===2?'W':'P')];
    });
    const base=wwwPlan({assignments},hosts,[]);
    const eligible=base.items.filter(i=>i.action!=='skip').map(i=>i.id);
    for (let bits=0;bits<2**eligible.length;bits++) {
      const selected=eligible.filter((_,i)=>bits&(1<<i));
      const {next}=wwwPlan({assignments},hosts,selected);
      assert.deepEqual(validateRules(next.assignments),next.assignments);
      for (const r of assignments) {
        if (!selected.includes(r.id)) assert.deepEqual(next.assignments.find(n=>n.id===r.id),r);
        if (r.enabled) assert.equal(winner(next.assignments,r.host)?.target,r.target);
      }
    }
  }
});
