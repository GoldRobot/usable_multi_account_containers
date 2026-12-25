import test from 'node:test';
import assert from 'node:assert/strict';
import {setup} from './helpers/background.js';

const broad={kind:'assign',host:'example.org',mode:'domain',target:'W'};

// Drive the real background listeners so eligibility comes from the tab's
// lifetime, not a flag passed directly to transfers.start by the test.
async function bookmark({foreground=true,keep=true,change=''}={}) {
  const h=await setup({nativeOnly:true,preferences:{keepEmptyDestinationTabs:keep}});
  const {tabs,api,actions,eventData,start,message}=h;
  const a=tabs.get(1);
  Object.assign(a,{url:'about:newtab',cookieStoreId:'W',active:!foreground});
  const b=await api.tabs.create({windowId:1,index:1,url:'about:blank',cookieStoreId:'firefox-default',
    incognito:false,pinned:false,status:'loading',active:foreground});
  // A toolbar click need not supply an opener. A pre-existing blank tab
  // has no fresh onCreated event associated with this request.
  const delayed=change.startsWith('late ');
  if (change!=='existing') api.tabs.onCreated.fire({...b,active:change==='late background'?false:b.active});
  const activate=()=>api.tabs.onActivated.fire({tabId:b.id,windowId:1,previousTabId:a.id});
  if (foreground && !delayed) activate();
  actions.length=0;
  const {create,update,remove}=api.tabs;
  const milestones=[];
  api.tabs.get=async id=>{
    if (!tabs.has(id)) throw Error('Missing tab');
    return {...tabs.get(id)};
  };
  api.tabs.create=async options=>{
    if (change==='creation refused') throw Error(change);
    const c=await create(options);
    api.tabs.onCreated.fire({...c});
    if (change==='late reselected') await update(a.id,{active:true});
    if (change==='late other window') api.tabs.onActivated.fire({tabId:99,windowId:2});
    if (change==='late reselected') await update(b.id,{active:true});
    else if (change==='late unknown window') api.tabs.onActivated.fire({tabId:b.id});
    else if (delayed && change!=='late request') activate();
    if (change==='pinned') {
      b.pinned=true;
      api.tabs.onUpdated.fire(b.id,{pinned:true},{...b});
    } else if (change==='moved') {
      b.index=0;
      api.tabs.onMoved.fire(b.id,{windowId:1,fromIndex:1,toIndex:0});
    } else if (change==='reused') {
      b.url='https://other.example.org/';
      api.tabs.onUpdated.fire(b.id,{url:b.url},{...b});
    } else if (change==='reselected') {
      await update(a.id,{active:true});
      await update(b.id,{active:true});
    }
    return {...c};
  };
  api.tabs.update=async (id,options)=>{
    if (options.url && change==='navigation refused') throw Error(change);
    if (options.active && change==='activation refused') throw Error(change);
    const tab=await update(id,options);
    if (options.url) milestones.push('accepted');
    if (options.active) milestones.push('selected');
    return {...tab};
  };
  api.tabs.remove=async id=>{
    if (id===b.id) milestones.push('removed');
    await remove(id);
  };
  assert.equal(start({...eventData,tabId:b.id,cookieStoreId:b.cookieStoreId}).cancel,true);
  if (change==='late request') activate();
  // Messages share the background work queue. Drain it without a sleep.
  await message('state');
  const c=[...tabs.values()].find(tab=>tab.id!==a.id && tab.id!==b.id);
  return {...h,a,b,c,milestones};
}

for (const foreground of [true,false]) for (const keep of [true,false]) {
  test('TAB-004 closes B before response, foreground='+foreground+', keep empty='+keep,async()=>{
    const {a,b,c,tabs,start,eventData,message,milestones}=await bookmark({foreground,keep});
    assert.equal(c.cookieStoreId,'P');
    assert.equal(c.url,eventData.url);
    assert.ok(!start({...eventData,tabId:c.id,cookieStoreId:c.cookieStoreId,requestId:'replacement'}).cancel);
    await message('state');
    // Neither onResponseStarted nor a displayed URL event has fired.
    assert.deepEqual({original:tabs.has(a.id),temporary:tabs.has(b.id),destination:tabs.has(c.id),
      selected:[...tabs.values()].filter(t=>t.active).map(t=>t.id)},
    {original:true,temporary:false,destination:true,selected:[foreground?c.id:a.id]},
    'TAB-004 must finish the handoff while the server is withholding its response');
    assert.deepEqual(milestones,foreground?['accepted','selected','removed']:['accepted','removed']);
  });
}

test('TAB-004 delayed first activation of a known foreground blank still hands off before response',async()=>{
  for (const change of ['late request','late creation','late other window']) {
    const {tabs,a,b,c,milestones}=await bookmark({change});
    assert.equal(c.cookieStoreId,'P');
    assert.deepEqual(milestones,['accepted','selected','removed'],change);
    assert.ok(tabs.has(a.id) && !tabs.has(b.id) && tabs.get(c.id).active);
  }
});

test('TAB-004 protects a reselected or uncertain source even when the first event was delayed',async()=>{
  for (const change of ['late reselected','late background','late unknown window']) {
    const {tabs,b,c,api,start,eventData,message,milestones}=await bookmark({change});
    assert.deepEqual(milestones,['accepted'],change);
    const request={...eventData,tabId:c.id,cookieStoreId:c.cookieStoreId,requestId:'replacement'};
    assert.ok(!start(request).cancel);
    api.webRequest.onResponseStarted.fire(request);
    api.tabs.onUpdated.fire(c.id,{url:c.url},c);
    await message('state');
    assert.ok(tabs.has(b.id) && b.active && !tabs.get(c.id).active,change);
  }
});

for (const change of ['existing','pinned','moved','reused','reselected',
  'creation refused','navigation refused','activation refused']) {
  test('TAB-004 preserves B during setup when '+change,async()=>{
    const {a,b,c,tabs,milestones,api,start,eventData,message}=await bookmark({change});
    assert.ok(tabs.has(a.id) && tabs.has(b.id) && b.active);
    assert.ok(!milestones.includes('removed'));
    // A late document commit must not reclaim a tab the user took over.
    if (['pinned','moved','reused','reselected'].includes(change) && c?.url===eventData.url) {
      const request={...eventData,tabId:c.id,cookieStoreId:c.cookieStoreId,requestId:'replacement'};
      start(request);
      api.webRequest.onResponseStarted.fire(request);
      api.tabs.onUpdated.fire(c.id,{url:c.url},c);
      await message('state');
      assert.ok(tabs.has(b.id) && b.active,'TAB-004 must leave a '+change+' tab alone after a late response');
    }
  });
}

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

test('ROUTE-005 popup distinguishes empty and loading tabs without inferring a request',async()=>{
  const {tabs,api,eventData,message,start,actions}=await setup();
  const tab=tabs.get(1);
  Object.assign(tab,{url:'about:newtab',pendingUrl:eventData.url});
  async function unconfirmed(reason) {
    const snapshot=await message('current');
    assert.equal(snapshot.currentId,tab.cookieStoreId);
    assert.equal(snapshot.unconfirmed,reason);
    assert.equal(snapshot.url,undefined);
    assert.equal(snapshot.token,undefined);
    assert.deepEqual(snapshot.allowed,[]);
  }
  await unconfirmed('empty');
  tab.status='loading';
  tab.url='https://previous.example.org/';
  await unconfirmed('loading');
  start();
  const pending=await message('current');
  assert.equal(pending.pending,true);
  assert.equal(pending.url,eventData.url);
  assert.equal(pending.unconfirmed,undefined);
  assert.ok(pending.token && pending.allowed.includes('P'));
  api.webRequest.onErrorOccurred.fire({...eventData,error:'NS_BINDING_ABORTED'});
  tab.url='about:blank';
  tab.status='complete';
  await unconfirmed('empty');
  const stale=await message('execute',{token:pending.token,command:{kind:'once',target:'P'}});
  assert.match(stale.error,/changed/);
  assert.deepEqual(actions,[]);
});

test('ROUTE-005 loading hints never authorize unobserved loads or replay a form',async()=>{
  const {message,start,eventData,actions}=await setup();
  for (const method of ['POST','PUT','UNKNOWN']) {
    start({...eventData,method,requestId:method});
    const snapshot=await message('current');
    assert.match(snapshot.blocked,/Cannot replay/);
    const reply=await message('execute',{token:snapshot.token,command:{kind:'once',target:'P'}});
    assert.match(reply.error,/Cannot replay/);
  }
  assert.deepEqual(actions,[]);
});

test('ROUTE-005 a completed page without a request opens its current URL on explicit command only',async()=>{
  const {tabs,api,actions,message,read}=await setup();
  const url='https://login.example.org/view?item=2#latest';
  Object.assign(tabs.get(1),{url,cookieStoreId:'firefox-default'});
  const before=structuredClone(read());
  const snapshot=await message('current');
  assert.equal(snapshot.blocked,null);
  assert.equal(snapshot.freshGet,true);
  assert.equal(snapshot.pending,false);
  assert.equal(snapshot.url,url);
  assert.deepEqual(actions,[]);
  const once={token:snapshot.token,command:{kind:'once',target:'P'}};
  assert.equal((await message('plan',once)).routes[0].target,'P');
  assert.deepEqual(actions,[]);
  assert.ok((await message('execute',once)).message);
  assert.deepEqual(actions,['create','update']);
  assert.equal(tabs.get(2).url,url);
  assert.equal(tabs.get(2).cookieStoreId,'P');
  assert.deepEqual(read(),before);
  await api.tabs.remove(2);
});

test('ROUTE-005 assignment for an existing page previews, saves, moves and supports undo',async()=>{
  const {tabs,message,read,actions}=await setup();
  const before=structuredClone(read());
  const {token}=await message('current');
  const args={token,command:{kind:'assign',target:'W',mode:'exact'}};
  const preview=await message('plan',args);
  assert.equal(preview.routes?.[0].target,'W');
  assert.deepEqual(read(),before);
  assert.deepEqual(actions,[]);
  assert.ok((await message('execute',args)).message);
  assert.equal(read().assignments[0].target,'W');
  assert.equal(tabs.get(2).cookieStoreId,'W');
  assert.equal(tabs.get(2).url,tabs.get(1).url);
  assert.ok((await message('undo')).message);
  assert.deepEqual(read(),before);
});

test('ROUTE-005 existing pages keep Firefox priority, limits and menu scope',async()=>{
  const {api,tabs,message,actions,read}=await setup({nativeOnly:true});
  const snapshot=await message('current');
  assert.deepEqual(snapshot.allowed,['P']);
  assert.match((await message('execute',{token:snapshot.token,command:{kind:'once',target:'W'}})).error,/permitted/);
  const assign={token:snapshot.token,command:{kind:'assign',mode:'exact',target:'W'}};
  assert.equal((await message('plan',assign)).routes[0].target,'P');
  assert.ok((await message('execute',assign)).message);
  assert.equal(read().assignments[0].target,'W');
  assert.deepEqual(actions,[],'Already in the Firefox winner');
  for (const linkUrl of [undefined,'https://other.example.org/']) {
    await api.menus.onClicked.fire({menuItemId:'once',linkUrl},tabs.get(1));
    const tab=[...tabs.values()].at(-1);
    const menu=tab.url.split('#')[1];
    const current=await message('current',{menu},{tab});
    assert.equal(!!current.freshGet,!linkUrl);
    assert.equal(current.url,linkUrl ?? tabs.get(1).url);
    await api.tabs.remove(tab.id);
  }
});

test('ROUTE-005 stale existing pages cannot save or open an obsolete address',async()=>{
  for (const patch of [{url:'https://login.example.org/path#changed'},{status:'loading'},
    {url:'about:newtab'},{url:'https://user@example.org/'},{cookieStoreId:'W'}]) {
    const {tabs,message,read,actions}=await setup();
    const before=structuredClone(read());
    const {token}=await message('current');
    Object.assign(tabs.get(1),patch);
    const args={token,command:{kind:'assign',target:'W',mode:'exact'}};
    assert.match((await message('plan',args)).error,/changed/);
    assert.match((await message('execute',args)).error,/changed/);
    const after=await message('current');
    assert.notEqual(after.token,token);
    if (patch.status || patch.url?.startsWith('about:') || patch.url?.includes('@'))
      assert.equal(after.token,undefined);
    else assert.equal(after.url,tabs.get(1).url);
    assert.deepEqual(read(),before);
    assert.deepEqual(actions,[]);
  }
});

test('ROUTE-005 an existing page changing during an assignment write rolls it back',async()=>{
  const {api,tabs,message,read,actions}=await setup();
  const {token}=await message('current');
  const before=structuredClone(read());
  const write=api.storage.local.set;
  api.storage.local.set=async item=>{
    await write(item);
    const tab=tabs.get(1);
    tab.url='https://login.example.org/another';
    api.tabs.onUpdated.fire(1,{url:tab.url},tab);
  };
  const result=await message('execute',{token,command:{kind:'assign',target:'W',mode:'exact'}});
  assert.match(result.error,/changed/);
  assert.deepEqual(read(),before);
  assert.deepEqual(actions,[]);
});
