import test from 'node:test';
import assert from 'node:assert/strict';
import {controller} from '../src/events.js';
import {network,proxyFor,quarantine} from '../src/network.js';
import {DEFAULT} from '../src/routing.js';

function setup(type='socks5', auth='none') {
  const effects = {routes:[],messages:[],route(x){this.routes.push(x)},notify(_,t){this.messages.push(t)}};
  const profiles=['A','B'].map(id=>({id,name:id,host:'proxy.test',port:8080,type,auth,proxyDNS:true,
    ...(auth==='password'?{username:crypto.randomUUID(),password:crypto.randomUUID()}:{})}));
  const settings={version:1,profiles,containers:['A','B'].map(id=>({id,name:id,limit:false,profileId:id})),
    assignments:['A','B'].map(id=>({id,host:id.toLowerCase()+'.test',enabled:true,mode:'domain',target:id})),
    inheritance:[{id:'i',host:'keep.test',enabled:true,mode:'exact'}]};
  const model={settings,epoch:'epoch',revision:1,associations:[]};
  const c=controller(model,effects);
  const event={url:'https://a.test/p',cookieStoreId:'A',tabId:1,requestId:'1',type:'main_frame',method:'GET',requestHeaders:[]};
  return {model,settings,c,effects,event};
}
function preflight(c,d) {
  const result=c.proxy(d);
  d.proxyInfo=result?.[0];
  return result;
}
for (const type of ['http','https','socks4','socks5']) {
  test(type+' binds the real cookie store to a proxy with terminal null and pool isolation',()=>{
    const {c,event,model,settings}=setup(type);
    const [proxy,tail]=preflight(c,event);
    assert.equal(tail,null);
    assert.equal(proxy.type,type==='socks5'?'socks':type);
    assert.equal(proxy.proxyDNS,type.startsWith('socks')?true:undefined);
    assert.deepEqual(c.before(event),{});
    assert.deepEqual(c.headers(event),{});
    assert.notEqual(proxy.connectionIsolationKey,proxyFor(settings.profiles[1],model.epoch)[0].connectionIsolationKey);
    assert.notEqual(proxy.connectionIsolationKey,proxyFor(settings.profiles[0],'new')[0].connectionIsolationKey);
    const wrong={...event,proxyInfo:{...proxy,port:9999}};
    assert.ok(c.before(wrong).cancel && c.headers(wrong).cancel);
  });
}
test('An ordinary Work link to B is canceled under A, then allowed through B on its first attempt',()=>{
  const {c,event,effects}=setup();
  const link={...event,url:'https://b.test/p',originUrl:event.url};
  assert.deepEqual(c.proxy(link),quarantine());
  assert.equal(c.before(link).cancel,true);
  assert.equal(effects.routes.length,1);
  c.arm(2,effects.routes[0].record.input,'B');
  const moved={...link,requestId:'2',tabId:2,cookieStoreId:'B'};
  assert.equal(preflight(c,moved)[0].connectionIsolationKey,'epoch-B');
  assert.deepEqual(c.before(moved),{});
});
test('Inherited and permitted explicit B URLs use A, along with frames, images, scripts and sockets',()=>{
  const {c,event,effects}=setup();
  for (const type of ['main_frame','image','sub_frame','script','websocket','xmlhttprequest']) {
    const d={...event,type,url:type==='main_frame'?'https://keep.test/':'https://b.test/',
      originUrl:event.url,requestId:type};
    assert.equal(preflight(c,d)[0].connectionIsolationKey,'epoch-A');
    assert.deepEqual(c.before(d),{});
    assert.deepEqual(c.headers(d),{});
    c.end(d,true);
  }
  const input={sourceId:'A',sourceUrl:event.url,url:'https://b.test/',action:'page',manual:'A'};
  c.arm(1,input,'A');
  assert.equal(c.proxy({...event,url:input.url})[0].connectionIsolationKey,'epoch-A');
  assert.equal(effects.routes.length,0);
});
test('No proxy in Work and explicit default preserve Firefox settings including C',()=>{
  const {c,event,settings}=setup();
  settings.containers[0].profileId=null;
  assert.equal(c.proxy({...event,url:'https://keep.test',originUrl:event.url}),undefined);
  assert.equal(c.proxy({...event,cookieStoreId:DEFAULT,type:'image',requestId:'2'}),undefined);
});
test('Speculative, unattributed and loading channels held without prompts',()=>{
  const {c,event,model,effects}=setup();
  for (const patch of [{type:'speculative'},{tabId:-1},{cookieStoreId:undefined}]) {
    const d={...event,...patch};
    assert.deepEqual(c.proxy(d),quarantine());
    assert.ok(c.before(d).cancel);
  }
  model.paused=true;
  assert.deepEqual(c.proxy(event),quarantine());
  assert.ok(c.before(event).cancel);
  assert.equal(effects.routes.length,0);
});
test('Uncertain openerless default tab and unknown action hold before contact with exactly the tester decisions',()=>{
  const {c,event,effects}=setup();
  const d={...event,cookieStoreId:DEFAULT,url:'https://keep.test/'};
  const expected=c.test({sourceId:null,url:d.url,action:'unknown'});
  assert.equal(expected.confirm,true);
  assert.deepEqual(c.proxy(d),quarantine());
  assert.ok(c.before(d).cancel);
  assert.deepEqual(effects.routes[0].decision,expected);
  c.before(d);
  assert.equal(effects.routes.length,1);
});
test('Redirect inherits the previous hop. A later unmatched address leaves the named container',()=>{
  const {c,event,effects}=setup();
  preflight(c,event);
  c.before(event);
  const redirectUrl='https://keep.test/';
  c.redirect({...event,redirectUrl});
  const next={...event,url:redirectUrl};
  assert.equal(preflight(c,next)[0].connectionIsolationKey,'epoch-A');
  assert.equal(c.nav.get(1).input.sourceUrl,event.url);
  c.end(next,true);
  c.commit(1,'A',redirectUrl);
  const other={...event,url:'https://other.test/',requestId:'2'};
  assert.deepEqual(preflight(c,other),quarantine());
  assert.ok(c.before(other).cancel);
  assert.equal(effects.routes[0].decision.confirm,false);
  assert.deepEqual(effects.routes[0].decision.routes.map(r=>r.target),[DEFAULT]);
});

test('Firefox home and preloaded new tabs supply a real store for the first GET only',()=>{
  for (const store of [DEFAULT,'A']) {
    for (const url of ['about:newtab','about:home']) {
      const {c,event,effects}=setup();
      if (url==='about:home') c.commit(1,store,url);
      else c.created({id:1,cookieStoreId:store,url});
      const d={...event,cookieStoreId:store,url:'https://keep.test/'};
      preflight(c,d);
      assert.deepEqual(c.before(d),{});
      assert.equal(c.nav.get(1).target,store);
      assert.equal(c.nav.get(1).input.action,'typed');
      assert.equal(effects.routes.length,0);
      c.end(d,false);
      const next={...d,requestId:'2',url:'https://other.test/'};
      assert.deepEqual(c.proxy(next),quarantine());
      assert.ok(c.before(next).cancel);
      assert.equal(effects.routes[0].decision.confirm,true);
    }
  }
});

test('Blank tabs, stale stores, closed tabs and private tabs cannot establish an address-bar source',()=>{
  for (const kind of ['blank','store','closed','private','opener']) {
    const {c,event,effects}=setup();
    c.created({id:1,cookieStoreId:kind==='store'?'A':DEFAULT,incognito:kind==='private',
      openerTabId:kind==='opener'?7:undefined,url:kind==='blank'?'about:blank':'about:newtab'});
    if (kind==='closed') c.close(1);
    const d={...event,cookieStoreId:DEFAULT,url:'https://keep.test/'};
    assert.deepEqual(c.proxy(d),quarantine());
    assert.ok(c.before(d).cancel);
    assert.equal(effects.routes[0].decision.confirm,true,kind);
  }
});

test('Only an address-like GET in a known named tab inherits ahead of a local assignment',()=>{
  for (const kind of ['typed','origin','document','opener','native','blocked','post']) {
    const {model,c,event,settings,effects}=setup();
    settings.inheritance.push({id:'j',host:'b.test',mode:'domain',enabled:true});
    const d={...event,url:'https://www.b.test/'};
    if (kind==='origin') d.originUrl=event.url;
    if (kind==='document') d.documentUrl=event.url;
    if (kind==='native') model.associations=[{site:'www.b.test',cookieStoreId:'B'}];
    if (kind==='blocked') settings.profiles.shift();
    if (kind==='post') d.method='POST';
    c.commit(1,'A',event.url);
    if (kind==='opener') {
      d.tabId=2;
      c.created({id:2,openerTabId:1,cookieStoreId:'A',url:'about:newtab'});
    }
    const proxy=preflight(c,d);
    if (kind==='typed') {
      assert.equal(proxy[0].connectionIsolationKey,'epoch-A');
      assert.deepEqual(c.before(d),{});
      assert.equal(c.nav.get(1).input.action,'typed');
    } else {
      assert.deepEqual(proxy,quarantine());
      assert.ok(c.before(d).cancel);
      if (kind==='blocked' || kind==='post') {
        assert.equal(effects.routes.length,0);
        assert.equal(effects.messages.length,1);
      } else {
        const {decision}=effects.routes[0];
        assert.equal(decision.confirm,false);
        assert.equal(decision.routes[0].target,'B',kind);
      }
    }
  }
});
test('Missing profiles, missing native targets and lost access stop a route without fallback',()=>{
  for (const kind of ['native','lost','missing','permissions']) {
    const {c,event,settings,model,effects}=setup();
    if (kind==='lost') settings.profiles.shift();
    if (kind==='missing') settings.containers[0].missing=true;
    if (kind==='native') model.associations=[{site:'a.test',cookieStoreId:'missing'}];
    if (kind==='permissions') model.associations=null;
    assert.deepEqual(c.proxy(event),quarantine());
    assert.ok(c.before(event).cancel);
    assert.ok(effects.messages.length);
    assert.equal(effects.routes.length,0);
  }
});
test('Embedded requests cannot switch routes between proxy choice and request headers',()=>{
  const {c,event,settings,model}=setup();
  const d={...event,type:'image'};
  preflight(c,d);
  settings.containers[0].profileId='B';
  model.revision++;
  assert.ok(c.before(d).cancel);
  assert.ok(c.headers(d).cancel);
  c.end(d,false);
  const after={...d,requestId:'2'};
  assert.equal(preflight(c,after)[0].connectionIsolationKey,'epoch-B');
  assert.deepEqual(c.before(after),{});
  assert.equal(network(settings,'B').profile.id,'B');
});
test('Shared SOCKS profile keeps one account and independent profiles do not borrow it',()=>{
  const {c,event,settings}=setup('socks5','password');
  const u=c.proxy(event)[0].username;
  function account(requestId) {
    return c.proxy({...event,requestId,tabId:2,cookieStoreId:'B',url:'https://b.test/'})[0].username;
  }
  assert.notEqual(account('2'),u);
  settings.containers[1].profileId='A';
  assert.equal(account('3'),u);
  settings.containers[0].profileId='B';
  assert.equal(account('4'),u);
});
test('Anonymous proxy blocks prior cached credentials on both forward and CONNECT paths',()=>{
  for (const scheme of ['http','https']) {
    const {c,event}=setup('http');
    event.url=scheme+'://a.test/';
    preflight(c,event);
    assert.deepEqual(c.before(event),{});
    assert.ok(c.headers({...event,requestHeaders:[{name:'Proxy-Authorization',value:crypto.randomUUID()}]}).cancel);
  }
});
test('Basic is bound to the verified proxy channel. Never answer 401 or enter the 407 cache',()=>{
  const {c,event,settings}=setup('http','password');
  const p=settings.profiles[0], q=settings.profiles[1];
  preflight(c,event);
  c.before(event);
  const challenge={...event,isProxy:true,scheme:'basic',challenger:{host:p.host,port:p.port}};
  const other={name:'proxy-authorization',value:'Basic '+btoa(q.username+':'+q.password)};
  const result=c.headers({...event,requestHeaders:[other]});
  assert.equal(result.requestHeaders.length,1);
  assert.ok(result.requestHeaders[0].value==='Basic '+btoa(p.username+':'+p.password));
  assert.deepEqual(c.auth({...challenge,isProxy:false}),{});
  for (const bad of [{},{scheme:'digest'},{requestId:'3'},{cookieStoreId:'B'},{challenger:{host:p.host,port:789}},
    {url:'https://b.test/'},{challenger:{host:'other.test',port:p.port}}]) assert.ok(c.auth({...challenge,...bad}).cancel);
  for (const patch of [{requestId:'3'},{tabId:5},{url:'http://other.test/'},{proxyInfo:null},
    {proxyInfo:{...event.proxyInfo,connectionIsolationKey:'prior'}}]) assert.ok(c.headers({...event,...patch}).cancel);
});
test('TLS proxy refuses a shadowing account and never downgrades',()=>{
  const {c,event,settings}=setup('https','password');
  const p=settings.profiles[0];
  const info=preflight(c,event)[0];
  assert.equal(info.type,'https');
  assert.ok(info.proxyAuthorizationHeader==='Basic '+btoa(p.username+':'+p.password));
  assert.ok(c.headers(event).cancel);
  const header=value=>[{name:'Proxy-Authorization',value}];
  assert.ok(c.headers({...event,requestHeaders:header(crypto.randomUUID())}).cancel);
  assert.deepEqual(c.headers({...event,requestHeaders:header(info.proxyAuthorizationHeader)}),{});
});
test('A cross-container POST is canceled without replay or automatic tabs',()=>{
  const {c,event,effects}=setup();
  const d={...event,method:'POST',url:'https://b.test',originUrl:event.url};
  assert.deepEqual(c.proxy(d),quarantine());
  assert.ok(c.before(d).cancel);
  assert.equal(effects.routes.length,0);
  assert.match(effects.messages[0],/resubmit/i);
});

test('Firefox selects the winning proxy on redirect and fails closed if it loses credentials',()=>{
  const {c,event,model,settings,effects}=setup('http','password');
  model.associations=[{site:'keep.test',cookieStoreId:'B'}];
  settings.assignments.push({host:'keep.test',enabled:true,mode:'exact',target:'A'});
  preflight(c,event);
  c.before(event);
  const url='https://keep.test/';
  c.redirect({...event,redirectUrl:url});
  const next={...event,url};
  assert.deepEqual(c.proxy(next),quarantine());
  assert.ok(c.before(next).cancel);
  const {record,decision}=effects.routes[0];
  assert.equal(decision.routes[0].target,'B');
  c.arm(2,record.input,'B');
  const moved={...next,tabId:2,requestId:'2',cookieStoreId:'B'};
  assert.equal(preflight(c,moved)[0].connectionIsolationKey,'epoch-B');
  assert.deepEqual(c.before(moved),{});
  assert.ok(c.headers(moved).requestHeaders.length);
  settings.profiles[1].password='';
  model.revision++;
  const blocked=c.test({url,action:'external'});
  assert.equal(blocked.routes[0].target,'B');
  assert.match(blocked.routes[0].blocked,/credentials/);
  assert.deepEqual(blocked.allowed,[]);
  model.associations=[];
  assert.equal(c.test({url,action:'external'}).routes[0].target,'A');
});
