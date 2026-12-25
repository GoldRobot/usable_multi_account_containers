import test from 'node:test';
import assert from 'node:assert/strict';
import {setup,event} from './helpers/background.js';

async function fixture() {
  const h=await setup({configure:({api})=>{api.contextualIdentities.onSiteAssociationChanged=event();}});
  const {tabs,api,eventData,message,start}=h;
  const {revision,settings}=await message('state');
  settings.profiles.push({id:'lab',name:'Lab',type:'socks5',host:'127.0.0.1',port:9876,auth:'none',proxyDNS:true});
  settings.containers.find(c=>c.id==='P').profileId='lab';
  const saved=await message('save',{revision,settings});
  assert.ok(!saved.error);
  const title=new Map();
  api.browserAction.setTitle=async ({tabId,title:text})=>title.set(tabId,text);
  for (const id of [1,2,3]) tabs.set(id,{...tabs.get(1),id,url:'about:blank'});
  const request=(id,n,extra={})=>({...eventData,tabId:id,requestId:id+'-'+n,
    url:'https://login.example.org/topic/'+n+'?private=1#where',...extra});
  function begin(d) {
    const route=api.proxy.onRequest.fire(d);
    assert.equal(route[0].port,9876);
    assert.equal(route[1],null);
    assert.deepEqual(api.webRequest.onBeforeRequest.fire({...d,proxyInfo:route[0]}),{});
  }
  const fail=(d,error='NS_ERROR_NET_RESET')=>api.webRequest.onErrorOccurred.fire({...d,error});
  const done=d=>api.webRequest.onCompleted.fire(d);
  const current=(tabId=1)=>message('current',{tabId});
  const retry=({token,revision},tabId=1)=>message('retry',{tabId,token,revision});
  return {...h,request,begin,fail,done,current,retry,title};
}

test('NET-005 one failed page keeps its own destination, retries once and clears only its warning',async()=>{
  const {begin,request,fail,done,actions,badge,current,retry,tabs,title,read}=await fixture();
  const a=request(1,'first'),b=request(2,'second'),c=request(3,'third');
  [a,b,c].forEach(begin);
  const pending=await current();
  fail(b,'NS_ERROR_NET_TIMEOUT');
  fail(a);
  done(c);
  const one=await current(),two=await current(2);
  assert.match(one.notice,/NS_ERROR_NET_RESET/);
  assert.match(one.notice,/reset/i);
  assert.match(two.notice,/NS_ERROR_NET_TIMEOUT/);
  assert.match(two.notice,/timed out/i);
  assert.ok(!title.get(1).includes('private=1'));
  assert.equal(one.url,a.url);
  assert.equal(one.pending,false);
  assert.equal(one.canRetry,true);
  assert.notEqual(one.token,pending.token);
  assert.equal((await current(3)).notice,undefined);
  assert.equal(badge.get(1),'!');
  assert.deepEqual(actions,[]);
  const before=structuredClone(read());
  assert.ok((await retry(pending)).error);
  assert.ok(!(await retry(one)).error);
  assert.ok((await retry(one)).error);
  assert.deepEqual(actions,['update']);
  assert.equal(tabs.get(1).url,a.url);
  assert.equal(tabs.get(1).cookieStoreId,'P');
  const next={...a,url:a.url.split('#')[0],requestId:'retry'};
  begin(next);
  assert.equal((await current()).url,a.url);
  done(next);
  assert.equal(badge.get(1),'');
  assert.equal((await current()).notice,undefined);
  assert.equal((await current(2)).notice,two.notice);
  assert.deepEqual(read(),before);
});

test('NET-005 only a successful current main frame clears a network notice',async()=>{
  const {request,begin,done,fail,current,badge,message,tabs,api}=await fixture();
  const a=request(1,'first'),b=request(1,'second'),c=request(1,'third');
  begin(a);fail(a);
  const old=await current();
  const image=request(1,'image',{type:'image'});
  begin(image);done(image);
  assert.equal((await current()).notice,old.notice);
  begin(b);begin(c);done(b);
  assert.equal((await current()).notice,old.notice);
  done(c);
  assert.equal((await current()).notice,undefined);
  assert.equal(badge.get(1),'');
  const {token}=await current();
  const saved=await message('execute',{token,command:{kind:'assign',mode:'domain',target:'P'}});
  assert.ok(saved.message);
  const later=request(1,'later');
  begin(later);done(later);
  assert.match((await current()).notice,/Assignment saved/);
  await api.tabs.remove(1);
  assert.equal(tabs.has(1),false);
  assert.equal(guard.nav.get(1),null);
});

test('NET-005 aborted loads, forms, private tabs and policy refusals cannot be retried',async()=>{
  for (const reason of ['abort','POST','UNKNOWN','private','guard','auth','superseded','closed']) {
    const {api,begin,request,fail,current,retry,actions,message}=await fixture();
    const d=request(1,'a',{method:['POST','UNKNOWN'].includes(reason)?reason:'GET',incognito:reason==='private'});
    if (reason==='private') api.webRequest.onBeforeRequest.fire(d);
    else if (reason==='guard') assert.ok(api.webRequest.onBeforeRequest.fire(d).cancel);
    else begin(d);
    if(reason==='auth') api.webRequest.onAuthRequired.fire({...d,isProxy:true,challenger:{host:'elsewhere',port:99}});
    fail(d,reason==='abort'?'NS_BINDING_ABORTED':'NS_ERROR_NET_RESET');
    const invalid=await current();
    if (reason==='superseded') begin(request(1,'b'));
    else if (reason==='closed') await api.tabs.remove(1);
    else assert.ok(!invalid.canRetry,reason);
    if (reason==='guard') assert.match(invalid.notice,/identity/i);
    if (reason==='auth') assert.match(invalid.notice,/challenge/i);
    if (reason==='abort') assert.equal(invalid.notice,undefined);
    assert.ok((await retry(invalid)).error,reason);
    assert.ok((await message('execute',{token:invalid.token,command:{kind:'once',target:'P'}})).error);
    assert.deepEqual(actions.filter(x=>x!=='remove 1'),[]);
  }
});

test('SET-010 changing a limit invalidates Retry without resending the failed request',async()=>{
  const {begin,request,fail,current,retry,message,actions}=await fixture();
  const d=request(1,'limit');
  begin(d);
  fail(d);
  const old=await current();
  assert.equal(old.canRetry,true);
  assert.ok((await message('setLimit',{revision:old.revision,id:'W',limit:false})).message);
  assert.ok((await retry(old)).error);
  assert.ok(!(await current()).canRetry);
  assert.deepEqual(actions,[]);
});

test('NET-005 a required proxy cannot silently change or disappear before or during a retry',async()=>{
  for (const change of ['removed','different','identity','during','firefox']) {
    const {api,begin,request,fail,current,retry,tabs,message,actions}=await fixture();
    const d=request(1,'a');
    begin(d);fail(d);
    const old=await current();
    assert.equal(old.canRetry,true);
    if (change==='during') assert.ok(!(await retry(old)).error);
    if (change==='identity') tabs.get(1).cookieStoreId='W';
    else if (change==='firefox') {
      api.contextualIdentities.querySiteAssociations=async()=>[{site:'login.example.org',cookieStoreId:'W'}];
      api.contextualIdentities.onSiteAssociationChanged.fire({});
      await message('state');
    } else {
      const {settings,revision}=await message('state');
      if (change==='different') settings.profiles[0].port++;
      else settings.containers.find(c=>c.id==='P').profileId=null;
      assert.ok(!(await message('save',{revision,settings})).error);
    }
    if (change==='during') {
      const next={...d,requestId:'next'};
      const [route,tail]=api.proxy.onRequest.fire(next);
      assert.equal(route.port,1);
      assert.equal(tail,null);
      assert.ok(api.webRequest.onBeforeRequest.fire(next).cancel);
    } else {
      assert.ok((await retry(old)).error,change);
      assert.ok(!(await current()).canRetry,change);
      assert.deepEqual(actions,[]);
    }
  }
});

test('NET-005 Firefox error page can reset the badge after reporting the failure',async()=>{
  const {request,begin,fail,api,badge,current,tabs,retry,done,title}=await fixture();
  const d=request(1,'error-page');
  begin(d);fail(d);
  const first=await current();
  const tab=tabs.get(1);
  tab.url=d.url;
  for (const change of [{url:d.url},{status:'complete'}]) {
    badge.delete(1);
    title.delete(1);
    api.tabs.onUpdated.fire(1,change,tab);
    assert.equal(badge.get(1),'!');
    assert.match(title.get(1),/NS_ERROR_NET_RESET/);
    assert.equal((await current()).token,first.token);
  }
  const next=request(1,'after');
  begin(next);done(next);
  api.tabs.onUpdated.fire(1,{status:'complete'},tab);
  assert.equal(badge.get(1),'');
  assert.ok((await retry(first)).error);
});

test('NET-005 failure expires on navigation outside the web and rolls back a rejected tab update',async()=>{
  const {api,begin,request,fail,current,retry,actions,tabs}=await fixture();
  const d=request(1,'unavailable');
  begin(d);fail(d);
  const first=await current();
  const update=api.tabs.update;
  api.tabs.update=async()=>{throw Error('Extension exception');};
  assert.match((await retry(first)).error,/could not start/);
  api.tabs.update=update;
  assert.equal((await current()).canRetry,true);
  const tab=tabs.get(1);
  tab.url='about:preferences';
  api.tabs.onUpdated.fire(1,{url:tab.url},tab);
  assert.ok((await retry(first)).error);
  assert.equal((await current()).url,undefined);
  const next=request(1,'later');
  begin(next);
  assert.deepEqual(actions,[]);
});

test('NET-005 diagnostic codes distinguish failures and exclude arbitrary error text',async()=>{
  const {request,begin,fail,current}=await fixture();
  for (const [code,description] of [
    ['NS_ERROR_UNKNOWN_HOST',/resolve/i],['NS_ERROR_PROXY_CONNECTION_REFUSED',/proxy.*refused/i],
    ['SEC_ERROR_EXPIRED_CERTIFICATE',/certificate/i],['NS_ERROR_UNEXPECTED',/failed/i]
  ]) {
    const d=request(1,code);
    begin(d);fail(d,code);
    const {notice}=await current();
    assert.ok(notice.includes(code));
    assert.match(notice,description);
  }
  const d=request(1,'bad');
  begin(d);fail(d,'https://password@private.example.org');
  assert.doesNotMatch((await current()).notice,/password|private/);
});
