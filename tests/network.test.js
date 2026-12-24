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
  for (const patch of [{type:'speculative'},{tabId:-1,cookieStoreId:undefined},{cookieStoreId:undefined}]) {
    const d={...event,...patch};
    assert.deepEqual(c.proxy(d),quarantine());
    assert.ok(c.before(d).cancel);
  }
  model.paused=true;
  assert.deepEqual(c.proxy(event),quarantine());
  assert.ok(c.before(event).cancel);
  assert.equal(effects.routes.length,0);
});
test('A blank default tab uses the local rule or No Container without opening a chooser',()=>{
  for (const assigned of [false,true]) {
    const {c,event,effects,settings}=setup();
    if (assigned) settings.assignments.push({host:'keep.test',mode:'exact',target:'B',enabled:true});
    const d={...event,cookieStoreId:DEFAULT,url:'https://keep.test/'};
    c.created({id:1,cookieStoreId:DEFAULT,url:'about:blank'});
    const result=c.proxy(d);
    if (assigned) {
      assert.deepEqual(result,quarantine());
      assert.ok(c.before(d).cancel);
      c.before(d);
      assert.equal(effects.routes.length,1);
      assert.equal(effects.routes[0].record.target,'B');
    } else {
      assert.equal(result,undefined);
      assert.deepEqual(c.before(d),{});
      assert.equal(effects.routes.length,0);
    }
    assert.equal(c.nav.get(1).target,assigned?'B':DEFAULT);
  }
});

test('A redirect inherits the last effective hop. An unmatched next hop leaves a limited container',()=>{
  const {c,event,effects,settings}=setup();
  settings.containers[0].limit=true;
  settings.assignments.push({host:'keep.test',mode:'exact',target:'B',enabled:true});
  preflight(c,event);
  c.before(event);
  const redirectUrl='https://keep.test/';
  c.redirect({...event,redirectUrl});
  const next={...event,url:redirectUrl};
  assert.equal(preflight(c,next)[0].connectionIsolationKey,'epoch-A');
  assert.equal(c.nav.get(1).input.sourceId,'A');
  const other={...event,url:'https://other.test/'};
  c.redirect({...next,redirectUrl:other.url});
  assert.deepEqual(preflight(c,other),quarantine());
  assert.ok(c.before(other).cancel);
  assert.deepEqual(effects.routes[0].decision.routes.map(r=>r.target),[DEFAULT]);
});

test('ROUTE-004 unmatched links and redirects keep the unrestricted source and verify its proxy',()=>{
  for (const kind of ['link','redirect','missing','direct']) {
    const {c,event,effects,settings}=setup();
    const dest={...event,url:'https://away.test/',originUrl:event.url};
    if (kind==='redirect') {
      preflight(c,event);
      assert.deepEqual(c.before(event),{});
      c.redirect({...event,redirectUrl:dest.url,statusCode:302});
    }
    if (kind==='missing') settings.profiles.shift();
    const chosen=preflight(c,dest);
    assert.equal(c.nav.get(dest.tabId).target,'A');
    if (kind==='missing') assert.deepEqual(chosen,quarantine());
    else assert.equal(chosen[0].connectionIsolationKey,'epoch-A');
    if (kind==='direct') dest.proxyInfo={type:'direct'};
    if (kind==='missing'||kind==='direct') {
      assert.deepEqual(c.before(dest),{cancel:true});
      assert.equal(effects.messages.length,1);
    } else {
      assert.deepEqual(c.before(dest),{});
      assert.deepEqual(c.headers(dest),{});
    }
    assert.equal(effects.routes.length,0);
  }
});

test('ROUTE-004 unmatched new tabs use the opener limit only for their first navigation',()=>{
  for (const limit of [true,false]) {
    const {c,event,effects,settings}=setup();
    settings.containers[0].limit=limit;
    c.remember({id:3,cookieStoreId:'A'});
    c.created({id:1,openerTabId:3,cookieStoreId:DEFAULT});
    const d={...event,cookieStoreId:DEFAULT,url:'https://away.test/'};
    assert.deepEqual(c.proxy(d),limit?undefined:quarantine());
    assert.deepEqual(c.before(d),limit?{}:{cancel:true});
    assert.deepEqual(effects.routes.map(x=>x.record.target),limit?[]:['A']);
    assert.equal(c.proxy({...d,requestId:'2'}),undefined);
  }
});

test('A late redirect event cannot erase the inherited proxy already chosen for the next hop',()=>{
  const {c,event,settings,effects}=setup();
  settings.assignments.push({host:'keep.test',mode:'exact',target:'B',enabled:true});
  preflight(c,event);
  assert.deepEqual(c.before(event),{});
  const next={...event,url:'https://keep.test/next'};
  assert.equal(preflight(c,next)[0].connectionIsolationKey,'epoch-A');
  c.redirect({...event,redirectUrl:next.url});
  assert.deepEqual(c.before(next),{});
  assert.deepEqual(c.headers(next),{});
  assert.equal(effects.routes.length,0);
  assert.equal(effects.messages.length,0);
});

test('A known opener supplies its store once. Closed, private or unknown openers cannot supply one',()=>{
  for (const kind of ['existing','new','closed','private','unknown']) {
    const {c,event,effects}=setup();
    const opener={id:3,cookieStoreId:'A',incognito:kind==='private'};
    if (kind==='existing') c.remember(opener);
    else if (kind!=='unknown') c.created(opener);
    if (kind==='closed') c.close(opener.id);
    c.created({id:1,openerTabId:opener.id,cookieStoreId:DEFAULT});
    const d={...event,cookieStoreId:DEFAULT,url:'https://keep.test/'};
    const known=['existing','new'].includes(kind);
    assert.deepEqual(c.proxy(d),known?quarantine():undefined);
    assert.deepEqual(c.before(d),known?{cancel:true}:{});
    assert.equal(c.nav.get(1).target,known?'A':DEFAULT);
    assert.equal(effects.routes.length,known?1:0);
    assert.equal(c.proxy({...d,requestId:'2'}),undefined);
  }
});

test('A known named tab inherits before local assignments, even without an origin or for a form',()=>{
  for (const kind of ['typed','origin','document','native','blocked','post']) {
    const {model,c,event,settings,effects}=setup();
    settings.inheritance.push({id:'j',host:'b.test',mode:'domain',enabled:true});
    const d={...event,url:'https://www.b.test/'};
    if (kind==='origin') d.originUrl=event.url;
    if (kind==='document') d.documentUrl=event.url;
    if (kind==='native') model.associations=[{site:'www.b.test',cookieStoreId:'B'}];
    if (kind==='blocked') settings.profiles.shift();
    if (kind==='post') d.method='POST';
    const proxy=preflight(c,d);
    if (kind==='native' || kind==='blocked') {
      assert.deepEqual(proxy,quarantine());
      assert.ok(c.before(d).cancel);
      if (kind==='blocked') {
        assert.equal(effects.routes.length,0);
        assert.equal(effects.messages.length,1);
      } else {
        assert.equal(effects.routes[0].record.target,'B');
      }
    } else {
      assert.equal(proxy[0].connectionIsolationKey,'epoch-A');
      assert.deepEqual(c.before(d),{});
      assert.equal(effects.routes.length,0);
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

test('Tabless named stores keep their network even across Firefox and local assignments',()=>{
  const {c,event,effects,model,settings}=setup();
  model.associations=[{site:'b.test',cookieStoreId:'B'}];
  for (const type of ['main_frame','other','xmlhttprequest']) {
    const d={...event,requestId:type,tabId:-1,type,url:'https://b.test/file'};
    const [proxy,tail]=preflight(c,d);
    assert.ok(proxy.connectionIsolationKey.endsWith('-A'));
    assert.equal(tail,null);
    assert.deepEqual(c.before(d),{});
    assert.deepEqual(c.headers(d),{});
    c.end(d,true);
  }
  settings.containers[0].profileId=null;
  assert.equal(c.proxy({...event,tabId:-1,url:'https://b.test/file'}),undefined);
  assert.equal(effects.routes.length,0);
  assert.equal(c.nav.get(-1),null);
});

test('Default-store background channels follow Firefox then local assignments on each hop',()=>{
  const {c,event,model,settings,effects}=setup();
  model.associations=[{site:'a.test',includeSubdomains:true,cookieStoreId:'B'}];
  settings.inheritance.push({id:'i2',host:'a.test',mode:'domain',enabled:true});
  settings.assignments.push({id:'default',host:'off.b.test',mode:'exact',target:DEFAULT,enabled:true});
  const d={...event,tabId:-1,type:'other',cookieStoreId:DEFAULT};
  for (const [url,owner] of [['https://sub.a.test/', 'B'],['https://sub.b.test/', 'B'],
    ['https://off.b.test/',null],['https://keep.test/',null],['https://other.test/updates.json',null],
    ['https://github.com/download.xpi',null],['wss://b.test/', 'B']]) {
    d.url=url;
    const proxy=preflight(c,d);
    if (owner) assert.ok(proxy[0].connectionIsolationKey.endsWith('-'+owner));
    else assert.equal(proxy,undefined);
    assert.deepEqual(c.before(d),{});
    assert.deepEqual(c.headers(d),{});
    assert.equal(d.cookieStoreId,DEFAULT);
  }
  assert.equal(effects.routes.length,0);
  c.end(d,true);
});

test('Tabless channels reject unknown identities, speculation and broken required routes',()=>{
  for (const kind of ['unknown','missing','speculative','profile','association','unavailable','credentials']) {
    const {c,event,model,settings,effects}=setup('http','password');
    const d={...event,tabId:-1,type:'other',cookieStoreId:DEFAULT};
    if (kind==='unknown') d.cookieStoreId='absent';
    if (kind==='missing') delete d.cookieStoreId;
    if (kind==='speculative') d.type='speculative';
    if (kind==='profile') settings.profiles.shift();
    if (kind==='association') model.associations=null;
    if (kind==='unavailable') model.associations=[{site:'a.test',cookieStoreId:'absent'}];
    if (kind==='credentials') settings.profiles[0].password='';
    assert.deepEqual(c.proxy(d),quarantine(),kind);
    assert.ok(c.before(d).cancel,kind);
    assert.ok(c.headers(d).cancel,kind);
    assert.equal(effects.routes.length,0);
  }
});

test('Tabless credentials follow the verified network profile without changing the cookie store',()=>{
  const {c,event,model,settings}=setup('http','password');
  const d={...event,tabId:-1,cookieStoreId:DEFAULT,type:'other',url:'http://b.test/get'};
  const p=settings.profiles[1];
  preflight(c,d);
  assert.deepEqual(c.before(d),{});
  assert.deepEqual(c.headers(d).requestHeaders,[{name:'Proxy-Authorization',value:'Basic '+btoa(p.username+':'+p.password)}]);
  assert.ok(c.auth({...d,isProxy:true,scheme:'basic',challenger:{host:p.host,port:p.port}}).cancel);
  for (const patch of [{requestId:'another'},{cookieStoreId:'B'},{url:'http://other.test/'},
    {proxyInfo:null},{proxyInfo:{...d.proxyInfo,connectionIsolationKey:'wrong'}}]) {
    assert.ok(c.headers({...d,...patch}).cancel);
  }
  model.revision++;
  assert.ok(c.headers(d).cancel);
  c.end(d,false);
  model.epoch='new';
  assert.ok(c.before({...d,requestId:'new'}).cancel);
  settings.containers[1].profileId=null;
  assert.ok(c.before({...d,requestId:'removed'}).cancel);
});

test('TAB-001 live requests without a method never trigger an automatic fresh GET',()=>{
  for (const method of [undefined,'UNKNOWN']) {
    const {c,event,effects}=setup();
    const d={...event,method,url:'https://b.test/'};
    assert.deepEqual(c.proxy(d),quarantine());
    assert.ok(c.before(d).cancel);
    assert.deepEqual(effects.routes,[]);
    assert.match(effects.messages[0],/resubmit/i);
  }
});

test('NET-006 current proxy metadata is sufficient without a remembered lookup',()=>{
  for (const protocol of ['socks5','socks4','http','https']) {
    for (const type of ['main_frame','image']) {
      const {c,event,settings,model,effects}=setup(protocol);
      const d={...event,type,proxyInfo:proxyFor(settings.profiles[0],model.epoch)[0]};
      if (type==='image') d.url='https://b.test/pixel';
      assert.deepEqual(c.before(d),{},protocol+' '+type);
      assert.deepEqual(c.headers(d),{});
      assert.deepEqual(effects.messages,[]);
      c.end(d,true);
    }
  }
});

test('NET-006 required route rejects absent, foreign, stale or incomplete metadata at both stages',()=>{
  for (const patch of [null,{type:'direct'},{type:'http'},{host:'other.test'},{port:42},
    {connectionIsolationKey:'epoch-B'},{connectionIsolationKey:'old-A'},{connectionIsolationKey:undefined},
    {proxyDNS:false},{proxyDNS:undefined}]) {
    const {c,event}=setup();
    const [valid]=preflight(c,event);
    assert.deepEqual(c.before(event),{});
    const bad={...event,proxyInfo:patch && {...valid,...patch}};
    assert.ok(c.before(bad).cancel);
    assert.ok(c.headers(bad).cancel);
  }
  for(const change of ['revision','store','method','profile']) {
    const {c,event,model,settings}=setup();
    preflight(c,event);
    assert.deepEqual(c.before(event),{});
    c.redirect({...event,statusCode:0,redirectUrl:event.url});
    if (change==='revision') model.revision++;
    if (change==='store') event.cookieStoreId='B';
    if (change==='method') event.method='POST';
    if (change==='profile') {
      settings.containers[0].profileId='B';
      model.revision++;
    }
    assert.ok(c.before(event).cancel,change);
    assert.ok(c.headers(event).cancel,change);
  }
});

test('NET-006 header credentials still require the bound request and the current proxy',()=>{
  const {c,event,settings,model}=setup('http','password');
  const p=settings.profiles[0];
  event.proxyInfo=proxyFor(p,model.epoch)[0];
  assert.ok(c.headers({...event,requestId:'unbound'}).cancel);
  assert.deepEqual(c.before(event),{});
  const result=c.headers(event);
  assert.deepEqual(result.requestHeaders,[{name:'Proxy-Authorization',value:'Basic '+btoa(p.username+':'+p.password)}]);
  for(const patch of [{requestId:'missing'},{tabId:7},{method:'POST'},{type:'image'},
    {cookieStoreId:'B'},{url:'https://elsewhere.test/'},{proxyInfo:proxyFor(settings.profiles[1],model.epoch)[0]}])
    assert.deepEqual(c.headers({...event,...patch}),{cancel:true});
});

test('ROUTE-004 internal continuation keeps the selected route in either callback order',()=>{
  for (const order of ['lookup first','redirect first','metadata only']) {
    for (const kind of ['local','native','inherited','once']) {
      const {c,event,model,effects}=setup();
      if (kind==='native') {
        event.url='https://b.test/topic';
        model.associations=[{site:'b.test',cookieStoreId:'A'}];
      }
      if (kind==='inherited') event.url='https://keep.test/topic';
      if (kind==='once') {
        event.url='https://b.test/topic';
        c.arm(1,{url:event.url,sourceId:'B',manual:'A'},'A');
      }
      preflight(c,event);
      assert.deepEqual(c.before(event),{});
      const original=c.nav.get(1);
      if (order==='lookup first') preflight(c,event);
      c.redirect({...event,statusCode:0,redirectUrl:event.url});
      if (order==='redirect first') preflight(c,event);
      assert.deepEqual(c.before(event),{},order+' '+kind);
      assert.deepEqual(c.headers(event),{});
      assert.equal(c.nav.get(1),original);
      assert.deepEqual(effects.routes,[]);
      assert.deepEqual(effects.messages,[]);
      c.end(event,true);
      assert.equal(original.pending,false);
    }
  }
});

test('ROUTE-004 real redirects still spend a manual choice and re-evaluate the next destination',()=>{
  for(const [statusCode,redirectUrl] of [[302,'https://b.test/topic'],[0,'https://b.test/other']]) {
    const {c,event,effects}=setup();
    event.url='https://b.test/topic';
    c.arm(1,{url:event.url,sourceId:'B',manual:'A'},'A');
    preflight(c,event);
    assert.deepEqual(c.before(event),{});
    const token=c.nav.get(1).token;
    c.redirect({...event,statusCode,redirectUrl});
    assert.notEqual(c.nav.get(1).token,token);
    const next={...event,url:redirectUrl};
    assert.deepEqual(c.proxy(next),quarantine());
    assert.ok(c.before(next).cancel);
    assert.equal(effects.routes[0].record.target,'B');
  }
});

test('NET-006 browser fallback is blocked even after a correct selection or redirect',()=>{
  for (const stage of ['request','headers','redirect']) {
    for (const fallback of [undefined,{type:'direct'},{type:'http',host:'global.test',port:8080},
      {type:'socks',host:'proxy.test',port:8080,proxyDNS:true}]) {
      const {c,event}=setup();
      const [,tail]=preflight(c,event);
      assert.equal(tail,null);
      if(stage!=='request') assert.deepEqual(c.before(event),{});
      if(stage==='redirect') {
        preflight(c,event);
        c.redirect({...event,statusCode:0,redirectUrl:event.url});
      }
      const changed={...event,proxyInfo:fallback};
      if(stage!=='headers') assert.deepEqual(c.before(changed),{cancel:true});
      assert.deepEqual(c.headers(changed),{cancel:true});
    }
  }
});
