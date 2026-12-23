import test from 'node:test';
import assert from 'node:assert/strict';
import {Navigation} from '../src/navigation.js';
import {transfers} from '../src/transfers.js';

function setup(keepOriginalTab=true,keepEmptyDestinationTabs=true) {
  const nav=new Navigation();
  const old={id:1,windowId:3,cookieStoreId:'A',active:true,url:'https://example.org/'};
  const dest={id:2,windowId:3,cookieStoreId:'B',active:false,url:'about:blank',status:'complete'};
  const open=new Map([[1,old],[2,dest]]);
  const tabs={get:async id=>open.get(id),remove:async id=>open.delete(id),
    update:async(id,data)=>Object.assign(open.get(id),data)};
  let next=Promise.resolve();
  const queue=fn=>next=next.then(fn);
  const moves=transfers({tabs,nav,queue,notice:()=>null});
  const input={url:'https://example.net/download',sourceId:'A'};
  const record=nav.begin(old.id,'original',input,'B');
  moves.start(dest,old,record,input,{keepOriginalTab,keepEmptyDestinationTabs,link:false});
  const req={requestId:'replacement',tabId:dest.id,type:'main_frame',url:input.url,input};
  moves.visit(req);
  function display() {
    dest.url=input.url;
    moves.updated(dest.id,{url:dest.url},dest);
  }
  return {nav,moves,req,old,dest,open,display,flush:()=>next};
}

test('Switch only after a response and a displayed page, regardless of event order',async()=>{
  for (const keep of [true,false]) for (const responseFirst of [true,false]) {
    const {open,moves,req,display,flush,dest,nav}=setup(keep);
    const response=()=>moves.response(req);
    const [first,second]=responseFirst?[response,display]:[display,response];
    first();
    await flush();
    assert.ok(open.has(1) && !dest.active);
    second();
    await flush();
    assert.equal(open.has(1),keep);
    assert.ok(dest.active);
    if (keep) assert.equal(nav.get(1),null);
  }
});

test('Do not steal focus or close a source used for another navigation',async()=>{
  const {nav,req,open,moves,display,flush,dest}=setup(false);
  moves.response(req);
  const newer=nav.begin(1,'later',{url:'https://example.com/',sourceId:'A'},'A');
  display();
  await flush();
  assert.ok(open.has(1) && !dest.active);
  assert.equal(nav.get(1),newer);
});

test('Empty destination preference is independent of page retention and response events',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  for (const keepOriginal of [true,false]) for (const keepEmpty of [true,false]) {
    for (const hasResponse of [true,false]) {
      const {open,moves,req,dest,nav,flush}=setup(keepOriginal,keepEmpty);
      if (hasResponse) moves.response(req);
      moves.updated(2,{status:'complete'},dest);
      t.mock.timers.tick(1000);
      await flush();
      assert.equal(open.has(2),keepEmpty);
      assert.ok(open.get(1).active && !dest.active);
      assert.equal(nav.get(1),null);
      assert.equal(moves.forget(2),false,'The transfer must be released even if the tab stays open');
    }
  }
});

test('TAB-003 keeps an active blank destination even when both preferences are off',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const {open,moves,req,dest,flush}=setup(false,false);
  open.get(1).active=false;
  dest.active=true;
  moves.response(req);
  moves.updated(dest.id,{status:'complete'},dest);
  t.mock.timers.tick(1000);
  await flush();
  assert.ok(open.has(1) && open.has(dest.id) && dest.active && !open.get(1).active);
  assert.equal(moves.forget(dest.id),false,'Release tracking when cleanup skips the active tab');
});

test('Delayed cleanup touches only a still-unused blank and never the download source',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  for (const mode of ['empty','selected','loading','reused','moved']) {
    const {open,moves,req,dest,flush}=setup(false,false);
    moves.response(req);
    moves.updated(2,{status:'complete'},dest);
    if (mode==='selected') dest.active=true;
    if (mode==='moved') dest.windowId=99;
    if (mode==='loading') dest.status='loading';
    if (mode==='reused') moves.visit({...req,requestId:'other'});
    t.mock.timers.tick(1000);
    await flush();
    assert.ok(open.has(1));
    assert.equal(open.has(2),mode!=='empty');
  }
});

test('TAB-004 requires a fresh blank and consumes only its first navigation',t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  for (const mode of ['fresh','expired','newtab','prior GET','form','private','manual']) {
    const {moves,nav}=setup();
    const b={id:3,windowId:3,url:'about:blank',cookieStoreId:'A',incognito:mode==='private'};
    const c={id:4,cookieStoreId:'B'};
    const input={sourceId:'A',url:'https://example.net/'};
    moves.created(b);
    if (mode==='expired') t.mock.timers.tick(5000);
    if (mode==='newtab') moves.updated(b.id,{url:'about:newtab'},b);
    if (mode==='prior GET') moves.visit(nav.begin(b.id,'first',input,'A'));
    const record=nav.begin(b.id,'next',input,'B',mode==='form'?'POST':'GET');
    moves.visit(record);
    const {early}=moves.start(c,b,record,input,{automatic:mode!=='manual'});
    assert.equal(early,mode==='fresh',mode);
  }
});

test('TAB-003 protects a blank destination after the user selects it and returns to the source',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const {moves,dest,open,flush}=setup(false,false);
  moves.updated(dest.id,{status:'complete'},dest);
  moves.activated({tabId:dest.id});
  moves.activated({tabId:1});
  t.mock.timers.tick(1000);
  await flush();
  assert.ok(open.has(dest.id) && open.get(1).active);
});
