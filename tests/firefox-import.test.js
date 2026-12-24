// Run the actual background queue, storage, Rule Tester and request listeners.
// Only the Firefox APIs and the delivery of sync keys are simulated.
import test from 'node:test';
import assert from 'node:assert/strict';
import {boot,disk,office,personal,readPublished,rule,work} from './helpers/sync.js';

const host='mail.example.org';
const native=(site=host,cookieStoreId='W',includeSubdomains=false)=>({site,cookieStoreId,includeSubdomains});
const domain=(host,target,id)=>({...rule(host,target,id),mode:'domain'});
const inherit={id:'inherit',mode:'domain',host:'example.org',enabled:true};
const input=(site,sourceId='P')=>({url:'https://'+site+'/path',sourceId});
const tester=(h,site=host,source)=>h.options('test',{input:input(site,source)});

async function fixture({data=disk({enabled:false}),sites=[native()],assignments,inheritance}={}) {
  data.associations=structuredClone(sites);
  if (assignments) data.local.settings.assignments=structuredClone(assignments);
  if (inheritance) data.local.settings.inheritance=structuredClone(inheritance);
  const h=await boot(data);
  const ids=h.api.contextualIdentities;
  const writes=[];
  for (const op of ['create','update','remove','setSiteAssociation','removeSiteAssociation']) {
    const original=ids[op]?.bind(ids);
    ids[op]=async (...args)=>{
      writes.push([op,...structuredClone(args)]);
      if (original) return original(...args);
      if (op==='setSiteAssociation') throw Error('Unexpected native write');
      if (data.faults.remove==='reject') throw Error('Firefox refused removal');
      if (data.faults.remove==='noop') return;
      const [{site}]=args;
      data.associations=data.associations.filter(a=>a.site!==site);
      ids.onSiteAssociationChanged.fire({site});
    };
  }
  const state=await h.state();
  assert.deepEqual(state.associations,sites,'Control: expected native assignments at startup');
  assert.equal(state.warnings.some(w=>w.startsWith('Routing stopped')),false);
  return {...h,writes};
}

async function preview(h,mode='exact',site=host) {
  const {revision}=await h.state();
  const p=await h.options('nativePreview',{revision,mode,site});
  assert.ok(p.token,'Expected a review token for '+mode+' on '+site+', got '+JSON.stringify(p.error));
  return p;
}
const apply=(h,p,choice)=>h.options('nativeApply',{token:p.token,choice});
async function confirm(h,p,choice='confirm') {
  const result=await apply(h,p,choice);
  assert.ok(!result.error,result.error);
  return h.state();
}
const snapshot=h=>structuredClone([h.d.local,h.d.sync,h.d.associations,h.d.identities,h.writes,h.actions]);
const ids=rows=>rows.map(r=>r.id).sort();

test('IMPORT-006 control: native Work overrides both UMAC Personal and inheritance',async()=>{
  const h=await fixture({assignments:[rule(host,'P')],inheritance:[inherit]});
  const [r]=(await tester(h)).routes;
  assert.equal(r.target,'W');
  assert.equal(r.native.site,host);
  assert.equal(r.rule.target,'P');
  assert.equal(r.inheritance.id,inherit.id);
  assert.equal(r.inherited,false);
});

test('IMPORT-006 Firefox alone never counts as a UMAC match',async()=>{
  const h=await fixture();
  const decision=await tester(h);
  assert.equal(decision.routes[0].target,'W');
  assert.ok(decision.matches,'Rule Tester must distinguish Firefox from saved UMAC matches');
  assert.equal(decision.matches.firefox.site,host);
  assert.deepEqual(decision.matches.assignments,[]);
  assert.deepEqual(decision.matches.inheritance,[]);
});

test('IMPORT-006 enumerate disabled, overridden and inapplicable rules without changing routing',async()=>{
  const exact={...rule(host,'P','child'),enabled:false};
  const parent=domain('example.org','P','parent');
  const h=await fixture({assignments:[exact,parent],inheritance:[inherit]});
  const before=snapshot(h);
  for (const source of ['firefox-default','P']) {
    const decision=await tester(h,host,source);
    const [r]=decision.routes;
    assert.equal(r.target,'W');
    assert.equal(r.rule.id,'parent','Disabled rule cannot win');
    assert.ok(decision.matches,'Expected all matches, not just active winners');
    assert.equal(decision.matches.firefox.cookieStoreId,'W');
    assert.deepEqual(ids(decision.matches.assignments),['child','parent']);
    assert.deepEqual(decision.matches.assignments.find(a=>a.id==='child'),exact);
    assert.deepEqual(decision.matches.inheritance,[inherit]);
  }
  assert.deepEqual(snapshot(h),before);
});

test('IMPORT-001 list and interactive Rule Tester agree on label boundaries, IDNs and exact-only hosts',async()=>{
  const h=await fixture({assignments:[domain('example.org','W','parent'),
    rule('local.test','P','exact'),rule('127.0.0.1','P','ip'),rule('localhost','W','local'),
    domain('bücher.test','W','idn')],inheritance:[{...inherit,host:'mail.example.org',enabled:false}]});
  const cases=[
    ['EXAMPLE.ORG.',['parent'],[]],['a.mail.example.org',['parent'],['inherit']],
    ['otherexample.org',[],[]],['example.org.evil.test',[],[]],['shop.example.org',['parent'],[]],
    ['local.test',['exact'],[]],['sub.local.test',[],[]],['127.0.0.1',['ip'],[]],
    ['localhost',['local'],[]],['a.xn--bcher-kva.test',['idn'],[]],[host,['parent'],['inherit']]
  ];
  const {revision}=await h.state();
  const inputs=cases.map(([site])=>input(site));
  const batch=await h.options('test',{inputs,revision});
  assert.ok(batch.results,'Expected an offline batch from the built-in Rule Tester');
  assert.equal(batch.revision,revision);
  assert.equal(batch.results.length,cases.length);
  for (const [i,[site,assigned,inherited]] of cases.entries()) {
    const decision=await tester(h,site);
    assert.deepEqual(batch.results[i],decision,site);
    assert.deepEqual(ids(decision.matches.assignments),assigned,site);
    assert.deepEqual(ids(decision.matches.inheritance),inherited,site);
  }
  await h.save({assignments:[]});
  assert.ok((await h.options('test',{inputs,revision})).error,'Reject a stale list revision');
  assert.deepEqual(h.actions,[]);
});

for (const mode of ['exact','domain']) {
  test('IMPORT-001 copy an exact native child in the selected mode and preserve the original: '+mode,async()=>{
    const h=await fixture({assignments:[],inheritance:[inherit]});
    const before=snapshot(h);
    const p=await preview(h,mode);
    assert.equal(p.action,'add');
    assert.equal(p.target,'W');
    assert.equal(p.mode,mode);
    assert.deepEqual(snapshot(h),before,'Preview must be side-effect free');
    const {settings}=await confirm(h,p);
    const [added]=settings.assignments;
    assert.ok(added.id);
    assert.deepEqual(settings.assignments,[{...rule(host,'W',added.id),mode}]);
    assert.deepEqual(settings.inheritance,[inherit]);
    assert.deepEqual(h.d.local.settings,settings);
    assert.deepEqual(h.d.associations,[native()]);
    assert.deepEqual(h.writes,[]);
    assert.deepEqual(h.d.writes,[],'Sync is off');
    const copy=await preview(h,mode);
    assert.equal(copy.action,'same');
    await confirm(h,copy);
    assert.deepEqual(h.d.local.settings,settings);
    assert.deepEqual((await h.message('export')).backup.assignments,settings.assignments);
    const after=await boot(h.d);
    for (const site of ['example.org','shop.example.org','sub.'+host]) {
      const expected=site==='sub.'+host && mode==='domain'?'W':'firefox-default';
      assert.equal((await tester(after,site,'firefox-default')).routes[0].target,expected,site);
    }
    assert.equal((await tester(after)).routes[0].target,'W','Native priority after restart');
  });
}

test('IMPORT-001 IPs and single labels only admit exact copies, even with ambiguous container names',async()=>{
  const d=disk({enabled:false});
  d.identities[1].name=d.identities[0].name;
  const sites=[native('localhost','P'),native('127.0.0.1'),native('bad/host'),native('gone.test','missing')];
  const h=await fixture({data:d,sites});
  for (const site of ['localhost','127.0.0.1']) {
    const p=await preview(h,'exact',site);
    assert.equal(p.target,site==='localhost'?'P':'W');
    const {revision}=await h.state();
    assert.ok((await h.options('nativePreview',{site,mode:'domain',revision})).error);
  }
  for (const site of ['bad/host','gone.test','not-stored.test']) {
    const {revision}=await h.state();
    assert.ok((await h.options('nativePreview',{site,mode:'exact',revision})).error);
  }
  assert.deepEqual(h.writes,[]);
});

test('IMPORT-002 green parent permits a new exact child without changing its parent or inheritance',async()=>{
  const parent=domain('example.org','P','parent');
  const h=await fixture({assignments:[parent],inheritance:[inherit]});
  const p=await preview(h);
  assert.equal(p.action,'add');
  const {settings:s}=await confirm(h,p);
  assert.equal(s.assignments.length,2);
  assert.deepEqual(s.assignments.find(r=>r.id===parent.id),parent);
  assert.equal(s.assignments.find(r=>r.host===host).target,'W');
  assert.deepEqual(s.inheritance,[inherit]);
});

test('IMPORT-002 skip, replace and re-enable are separate choices with stable rule IDs',async()=>{
  const old=rule(host,'firefox-default','first');
  const off={...rule('login.test','W','second'),enabled:false};
  const h=await fixture({sites:[native(),native('login.test')],assignments:[old,off],inheritance:[inherit]});
  const before=snapshot(h);
  const p=await preview(h);
  assert.equal(p.action,'replace');
  assert.ok((await apply(h,p,'confirm')).error,'A generic confirm cannot replace an existing rule');
  assert.deepEqual(snapshot(h),before);
  const skip=await preview(h,'exact','login.test');
  assert.equal(skip.action,'enable');
  await confirm(h,skip,'skip');
  assert.ok((await apply(h,skip,'replace')).error,'Cannot replay a skipped review');
  assert.deepEqual(snapshot(h),before);
  const s=await confirm(h,await preview(h),'replace');
  assert.deepEqual(s.settings.assignments,[{...old,target:'W'},off]);
  const final=await confirm(h,await preview(h,'exact','login.test'),'replace');
  assert.deepEqual(final.settings.assignments,[{...old,target:'W'},{...off,enabled:true}]);
  assert.deepEqual(final.settings.inheritance,[inherit]);
  assert.deepEqual(h.writes,[]);
});

for (const change of ['new local revision','native target','native scope','vanished identity','local write failure']) {
  test('IMPORT-002 reject an outdated review or storage failure: '+change,async()=>{
    const h=await fixture();
    const p=await preview(h);
    // Simulate a change before Firefox delivers its event to the queue.
    if (change==='new local revision') await h.save({keepOriginalTab:false});
    if (change==='native target') h.d.associations[0].cookieStoreId='P';
    if (change==='native scope') h.d.associations[0].includeSubdomains=true;
    if (change==='vanished identity') h.d.identities.shift();
    if (change==='local write failure') h.d.faults.local='Disk full';
    const before=snapshot(h);
    assert.ok((await apply(h,p,'confirm')).error);
    assert.deepEqual(snapshot(h),before);
    assert.deepEqual((await h.state()).settings.assignments,[rule('work.test','W')]);
  });
}

test('IMPORT-003 remove only the confirmed local entry, retaining the UMAC copy, tab and identity',async()=>{
  const parent=native('example.org','P',true);
  const h=await fixture({sites:[native(),parent],assignments:[rule(host,'W')],inheritance:[inherit]});
  const old=structuredClone(h.d.local);
  const before=snapshot(h);
  const cancel=await preview(h,'remove');
  assert.equal(cancel.action,'remove');
  assert.equal(cancel.hasCopy,true);
  assert.equal(cancel.after.routes[0].native.site,parent.site);
  assert.equal(cancel.after.routes[0].target,'P');
  await confirm(h,cancel,'skip');
  assert.ok((await apply(h,cancel,'remove')).error);
  assert.deepEqual(snapshot(h),before);
  const p=await preview(h,'remove');
  await confirm(h,p,'remove');
  assert.deepEqual(h.writes,[['removeSiteAssociation',{site:host}]]);
  assert.deepEqual(h.d.associations,[parent]);
  assert.deepEqual(h.d.local,old);
  assert.deepEqual(h.actions,[]);
  assert.equal((await tester(h)).routes[0].target,'P');
  assert.ok((await apply(h,p,'remove')).error);
  assert.equal(h.writes.length,1);
});

test('IMPORT-003 native removal reveals inheritance from Personal and the copy from No Container',async()=>{
  const h=await fixture({assignments:[],inheritance:[inherit]});
  const initial=await preview(h,'remove');
  assert.equal(initial.hasCopy,false,'Warn when there is no UMAC copy');
  await confirm(h,initial,'skip');
  await confirm(h,await preview(h));
  await confirm(h,await preview(h,'remove'),'remove');
  const restarted=await boot(h.d);
  assert.equal((await tester(restarted)).routes[0].target,'P');
  assert.equal((await tester(restarted,host,'firefox-default')).routes[0].target,'W');
  assert.deepEqual(h.d.removed,[]);
});

for (const failure of ['changed','rejected','silent failure']) {
  test('IMPORT-003 verify native removal before reporting success: '+failure,async()=>{
    const h=await fixture({sites:[native(),native('sibling.test','P')]});
    const p=await preview(h,'remove');
    if (failure==='changed') h.d.associations[0].cookieStoreId='P';
    else h.d.faults.remove=failure==='rejected'?'reject':'noop';
    const old=structuredClone([h.d.local,h.d.associations,h.d.identities]);
    assert.ok((await apply(h,p,'remove')).error);
    assert.deepEqual([h.d.local,h.d.associations,h.d.identities],old);
    assert.equal(h.writes.length,failure==='changed'?0:1);
    assert.deepEqual(h.actions,[]);
  });
}

test('IMPORT-003 later Firefox edits update the comparison without mirroring changes into UMAC',async()=>{
  const h=await fixture();
  await confirm(h,await preview(h));
  const saved=structuredClone(h.d.local.settings);
  h.d.associations=[native(host,'P')];
  h.api.contextualIdentities.onSiteAssociationChanged.fire(h.d.associations[0]);
  const result=await tester(h);
  assert.equal(result.routes[0].target,'P');
  assert.equal(result.matches.assignments[0].target,'W');
  assert.equal((await preview(h)).action,'replace');
  assert.deepEqual(h.d.local.settings,saved);
  assert.deepEqual(h.writes,[]);
});

test('IMPORT-004 copy travels by UUID, peer Firefox target still wins, removal stays local',async()=>{
  const a=await fixture({data:disk({proxy:true}),sites:[native(),native('unselected.test')]});
  const b=await fixture({data:disk({device:'laptop',mapping:{[work]:'L',[personal]:'M'},proxy:true}),
    sites:[native(host,'M')]});
  const p=await preview(a,'domain');
  assert.equal(p.willSync,true);
  await confirm(a,p);
  const outgoing=readPublished(a.d.sync,'pc');
  assert.equal(outgoing.assignments.find(r=>r.host===host).target,work);
  assert.doesNotMatch(JSON.stringify(a.d.writes),/unselected|cookieStoreId|includeSubdomains|lab-only-secret|private-proxy/);
  const keys=Object.entries(a.d.sync).filter(([k])=>k==='sync.head.pc'||k.startsWith('sync.1.pc.'));
  const incoming=await b.deliver(Object.fromEntries(keys));
  assert.equal(incoming.settings.assignments.find(r=>r.host===host).target,'L');
  assert.equal((await tester(b,host)).routes[0].target,'M');
  assert.equal((await tester(b,'a.'+host)).routes[0].target,'L');
  const written=a.d.writes.length;
  await confirm(a,await preview(a,'remove'),'remove');
  assert.equal(a.d.writes.length,written,'Local native removal cannot publish a cleanup');
  assert.deepEqual(b.d.associations,[native(host,'M')]);
  assert.deepEqual(b.writes,[]);
});

test('IMPORT-004 warn before a previously unlinked target joins sync',async()=>{
  const d=disk();
  d.identities.push({cookieStoreId:'extra',name:'Unlinked',color:'blue',icon:'circle'});
  d.local.syncState.unlinked=['extra'];
  const h=await fixture({data:d,sites:[native(host,'extra')]});
  const p=await preview(h);
  assert.equal(p.willSync,true);
  assert.equal(p.willLink,true);
  assert.deepEqual(h.d.writes,[]);
  await confirm(h,p);
  const body=readPublished(h.d.sync,'pc');
  const id=body.containers.find(c=>c.name==='Unlinked').id;
  assert.notEqual(id,'extra');
  assert.equal(body.assignments.find(r=>r.host===host).target,id);
});

test('IMPORT-004 incompatible sync blocks a previously reviewed copy and removal',async()=>{
  for (const mode of ['exact','remove']) {
    const h=await fixture({data:disk()});
    const p=await preview(h,mode);
    const paused=await h.deliver({'sync.head.laptop':{format:99,seq:4,parts:1,seen:{pc:1}}});
    assert.equal(paused.sync.readOnly,true);
    const old=snapshot(h);
    assert.ok((await apply(h,p,mode==='remove'?'remove':'confirm')).error);
    assert.deepEqual(snapshot(h),old);
  }
});

test('IMPORT-004 local save survives sync quota failure without claiming successful delivery',async()=>{
  const h=await fixture({data:disk()});
  h.d.faults.sync='QUOTA_BYTES exceeded';
  const p=await preview(h);
  const state=await confirm(h,p);
  assert.equal(state.sync.status,'error');
  assert.ok(h.d.local.settings.assignments.some(r=>r.host===host));
  assert.deepEqual(h.writes,[]);
  assert.equal(h.d.sync['sync.head.pc'].seq,1);
});

test('IMPORT-004 a missing proxy on the imported route blocks default-store downloads',async()=>{
  const d=disk({enabled:false,proxy:true});
  d.local.settings.profiles=[];
  const h=await fixture({data:d});
  await confirm(h,await preview(h));
  await confirm(h,await preview(h,'remove'),'remove');
  assert.ok((await tester(h,host,'firefox-default')).routes[0].blocked);
  const request={...h.eventData,tabId:-1,type:'other',cookieStoreId:'firefox-default',url:'https://'+host+'/file'};
  assert.ok(h.start(request).cancel);
  assert.equal(h.api.proxy.onRequest.fire(request)[0].connectionIsolationKey,'umac-denied');
  assert.ok(!h.start({...request,cookieStoreId:'P',requestId:'named'}).cancel);
  assert.equal(h.d.local.settings.containers.find(c=>c.id==='W').profileId,office.id);
});

test('IMPORT-002 an unverified local write never publishes an assignment or reports success',async()=>{
  const h=await fixture({data:disk()});
  const p=await preview(h);
  const old=structuredClone(h.d.local);
  h.api.storage.local.set=async()=>{};
  assert.ok((await apply(h,p,'confirm')).error);
  assert.deepEqual(h.d.local,old);
  assert.deepEqual(h.d.writes,[]);
  assert.deepEqual(h.writes,[]);
});

test('IMPORT-003 a covering parent never authorizes removal through a child or the popup',async()=>{
  const parent=native('example.org','W',true);
  const h=await fixture({sites:[parent],assignments:[rule(parent.site,'W')]});
  const {revision}=await h.state();
  const decision=await tester(h);
  const batch=await h.options('test',{inputs:[input(host)],revision});
  assert.deepEqual(batch.results,[decision]);
  assert.equal(decision.matches.firefox.site,parent.site);
  assert.ok((await h.options('nativePreview',{revision,mode:'remove',site:host})).error);
  assert.ok((await h.message('nativePreview',{revision,mode:'remove',site:parent.site})).error);
  const p=await preview(h,'remove',parent.site);
  assert.ok(p.narrower,'Warn that the exact copy omits descendants');
  assert.ok((await h.message('nativeApply',{token:p.token,choice:'remove'})).error);
  assert.ok((await apply(h,p,'confirm')).error);
  assert.deepEqual(h.writes,[]);
  assert.deepEqual(h.d.associations,[parent]);
});

async function batch(h,mode='exact',sites=h.d.associations.map(a=>a.site)) {
  const {revision}=await h.state();
  const p=await h.options('nativePreview',{revision,mode,sites});
  assert.ok(p.token && p.items,'Expected a batch preview, got '+p.error);
  return p;
}
const submit=(h,p,replace=[])=>h.options('nativeApply',{token:p.token,choice:'import',replace});
function countSettings(h) {
  const area=h.api.storage.local,set=area.set;
  let writes=0;
  area.set=async values=>{ if ('settings' in values) writes++;return set(values); };
  return ()=>writes;
}

test('IMPORT-007 free additions wait for conflict choices and commit once with stable IDs',async()=>{
  const same=rule('same.test','W','same');
  const disabled={...rule('off.test','W','off'),enabled:false};
  const old=rule('different.test','firefox-default','old');
  const h=await fixture({sites:[native(),native(old.host),native(disabled.host),native(same.host)],
    assignments:[old,disabled,same],inheritance:[inherit]});
  const writes=countSettings(h),before=snapshot(h);
  const first=await batch(h);
  assert.deepEqual(first.items.map(x=>x.action),['add','replace','enable','same']);
  assert.deepEqual(snapshot(h),before);
  await confirm(h,first,'skip');
  assert.ok((await submit(h,first)).error);
  assert.deepEqual(snapshot(h),before);
  const p=await batch(h);
  const result=await submit(h,p,[old.host]);
  assert.ok(!result.error,result.error);
  const {added,replaced,unchanged,skipped,details}=result.report;
  assert.deepEqual([added,replaced,unchanged,skipped],[1,1,1,1]);
  assert.ok(details.some(t=>t.includes(disabled.host)));
  assert.equal(writes(),1);
  assert.ok((await submit(h,p)).error);
  const saved=result.settings;
  assert.equal(saved.assignments.length,4);
  assert.deepEqual(saved.assignments.slice(0,3),[{...old,target:'W'},disabled,same]);
  assert.equal(saved.assignments[3].host,host);
  assert.deepEqual(saved.inheritance,[inherit]);
  assert.deepEqual(h.writes,[]);
  const again=await submit(h,await batch(h));
  assert.equal(again.report.unchanged,3);
  assert.equal(writes(),1,'Identical and skipped rows must not write');
  await submit(h,await batch(h),[disabled.host]);
  assert.deepEqual(h.d.local.settings.assignments[1],{...disabled,enabled:true});
});

test('IMPORT-007 subdomain batch skips invalid, missing and exact-only entries without widening',async()=>{
  const sites=[native(),native('second.test','P'),native('127.0.0.1'),native('localhost'),
    native('bad/host'),native('gone.test','missing')];
  const h=await fixture({sites,assignments:[]});
  const writes=countSettings(h);
  const result=await submit(h,await batch(h,'domain'));
  assert.ok(!result.error,result.error);
  assert.equal(writes(),1);
  assert.equal(result.report.skipped,4);
  for (const {site} of sites.slice(2)) assert.ok(result.report.details.some(line=>line.includes(site)));
  assert.deepEqual(result.settings.assignments.map(r=>[r.host,r.mode,r.target]),
    [[host,'domain','W'],['second.test','domain','P']]);
  assert.deepEqual(h.writes,[]);
  assert.deepEqual(h.d.associations,sites);
});

for (const fault of ['native','identity','revision','choice','disk','incompatible']) {
  test('IMPORT-007 stop the whole batch on '+fault,async()=>{
    const h=await fixture({data:disk(),sites:[native(),native('second.test')]});
    const p=await batch(h);
    if (fault==='native') h.d.associations[1].includeSubdomains=true;
    if (fault==='identity') h.d.identities.shift();
    if (fault==='revision') await h.save({keepOriginalTab:false});
    if (fault==='disk') h.d.faults.local='Disk full';
    if (fault==='incompatible') await h.deliver({'sync.head.laptop':{format:99,seq:4,parts:1,seen:{pc:1}}});
    const old=snapshot(h);
    assert.ok((await submit(h,p,fault==='choice'?[host]:[])).error);
    assert.deepEqual(snapshot(h),old);
  });
}

test('IMPORT-007 forbid bulk removal, forged sites, popup access and duplicate keys',async()=>{
  const h=await fixture();
  const {revision}=await h.state();
  const args={sites:[host],mode:'exact',revision};
  const before=snapshot(h);
  assert.ok((await h.message('nativePreview',args)).error);
  for (const data of [{mode:'remove'},{sites:[]},{sites:[host,host]},{sites:['invented.test']}])
    assert.ok((await h.options('nativePreview',{...args,...data})).error);
  const p=await batch(h);
  assert.ok((await apply(h,p,'remove')).error);
  assert.deepEqual(snapshot(h),before);
});

test('IMPORT-007 quota failure keeps both local copies and discloses a newly linked store',async()=>{
  const d=disk();
  d.identities.push({cookieStoreId:'extra',name:'Unlinked',color:'blue',icon:'circle'});
  d.local.syncState.unlinked=['extra'];
  const h=await fixture({data:d,sites:[native(),native('second.test','extra')]});
  const p=await batch(h);
  assert.equal(p.items[1].willLink,true);
  d.faults.sync='QUOTA_BYTES exceeded';
  const result=await submit(h,p);
  assert.equal(result.report.added,2);
  assert.equal(result.sync.status,'error');
  assert.equal(h.d.local.settings.assignments.length,3);
  assert.deepEqual(h.writes,[]);
});

async function reviewSites(h,sites,visible=[]) {
  const s=await h.state();
  return h.options('cleanupPreview',{revision:s.revision,visible,selected:[],
    sites:sites??s.associations.map(a=>a.site)});
}

test('IMPORT-008 nearest covering Firefox parent qualifies exact and domain children independently of filters',async()=>{
  const sites=[native('EXAMPLE.org.','W',true),native(),native('files.example.org','W',true),
    native('shop.example.org','P',true),native('www.shop.example.org'),native('otherexample.org'),
    native('exact.net'),native('x.exact.net'),native('broken..org')];
  const h=await fixture({sites,assignments:[]});
  const before=snapshot(h);
  const p=await reviewSites(h);
  assert.ok(Array.isArray(p.firefox),p.error);
  assert.deepEqual(p.firefox.map(r=>[r.site,r.parent]),[[host,'example.org'],['files.example.org','example.org']]);
  assert.deepEqual((await reviewSites(h,[host])).firefox,[p.firefox[0]]);
  assert.deepEqual((await reviewSites(h,[])).firefox,[]);
  assert.ok(!p.token);
  assert.deepEqual(snapshot(h),before);
});

test('IMPORT-008 local coverage is separate from redundant Firefox rules and exposes inheritance on removal',async()=>{
  const sites=[native(),native('sub.example.org','W',true),native('off.org'),native('other.org'),native('copy.org','W',true)];
  const assignments=[domain('example.org','W','parent'),domain(host,'W','child'),
    {...rule('off.org','W','off'),enabled:false},rule('other.org','P','other'),rule('copy.org','W','exact')];
  const h=await fixture({sites,assignments,inheritance:[inherit]});
  const before=snapshot(h);
  const p=await reviewSites(h,undefined,['child']);
  assert.deepEqual(p.items.map(i=>i.id),['child']);
  assert.ok(p.firefox,p.error);
  assert.deepEqual(p.firefox.map(r=>[r.site,r.local.host,r.parent]),
    [[host,host,undefined],['sub.example.org','example.org',undefined],['copy.org','copy.org',undefined]]);
  assert.equal(p.firefox[2].local.mode,'exact');
  assert.deepEqual(snapshot(h),before);
  const pending=await preview(h,'remove');
  assert.equal(pending.before.routes[0].native.site,host);
  assert.ok(!pending.after.routes[0].native);
  assert.equal(pending.after.routes[0].inheritance.id,inherit.id);
  await confirm(h,pending,'skip');
  assert.deepEqual(snapshot(h),before);
});

test('IMPORT-008 repeated review refreshes both groups and never replays a previous selection',async()=>{
  const sites=[native(),native('docs.example.org')];
  const parent=domain('example.org','W','parent');
  const h=await fixture({sites,assignments:[parent,domain(host,'W','child')]});
  const original=await h.state();
  const mixed=await reviewSites(h,undefined,['child']);
  assert.equal(mixed.firefox[0].local.host,host);
  assert.deepEqual(mixed.items.map(i=>i.id),['child']);

  const local=await h.options('cleanupPreview',{revision:original.revision,visible:['child'],selected:['child']});
  const saved=await h.options('cleanupApply',{token:local.token});
  assert.deepEqual(saved.settings.assignments,[parent]);
  assert.deepEqual(saved.associations,sites);
  const refreshed=await reviewSites(h);
  assert.deepEqual(refreshed.items,[]);
  assert.deepEqual(refreshed.firefox.map(i=>i.local.host),[parent.host,parent.host]);
  assert.ok((await h.options('cleanupApply',{token:local.token})).error);

  const first=await preview(h,'remove');
  await confirm(h,first,'remove');
  assert.deepEqual((await reviewSites(h)).firefox.map(i=>i.site),[sites[1].site]);
  assert.ok((await apply(h,first,'remove')).error);
  const second=await preview(h,'remove',sites[1].site);
  await confirm(h,second,'skip');
  assert.ok((await apply(h,second,'remove')).error);
  assert.deepEqual(h.writes,[['removeSiteAssociation',{site:host}]]);
  assert.deepEqual((await h.state()).associations,[sites[1]]);
  assert.deepEqual((await h.state()).settings,saved.settings);
});

test('IMPORT-008 checked Firefox removal stays individual, rejects stale parent and preserves UMAC',async()=>{
  const sites=[native('example.org','W',true),native()];
  const h=await fixture({sites,assignments:[domain('example.org','P','base')]});
  const s=await h.state();
  const review=await reviewSites(h,[host]);
  assert.ok(review.firefox?.[0]?.parent);
  assert.ok((await h.options('cleanupPreview',{revision:s.revision,visible:[],selected:[host],sites:[host]})).error);
  assert.ok((await h.options('nativePreview',{revision:s.revision,sites:[host],mode:'remove'})).error);
  const pending=await preview(h,'remove');
  assert.equal(pending.after.routes[0].native.site,'example.org');
  h.d.associations[0].includeSubdomains=false;
  assert.ok((await apply(h,pending,'remove')).error);
  assert.deepEqual(h.writes,[]);
  h.d.associations[0].includeSubdomains=true;
  const after=await confirm(h,await preview(h,'remove'),'remove');
  assert.deepEqual(after.settings,s.settings);
  assert.deepEqual(after.associations,[sites[0]]);
});

test('IMPORT-008 ambiguous and unavailable Firefox identities cannot prove redundancy',async()=>{
  const h=await fixture({sites:[native(),native('example.org','W',true),native('EXAMPLE.org','P',true),
    native('missing.com','gone',true),native('child.missing.com','gone')],assignments:[]});
  assert.deepEqual((await reviewSites(h)).firefox,[]);
});
