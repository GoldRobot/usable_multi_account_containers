import test from "node:test";
import assert from "node:assert/strict";
import {named, targets, DEFAULT, profileOf, profileFromFields, searchRules, patchRules,
        routeDetails, credentialNeeded, users} from "../src/ui/model.js";

const endpoint = {name:"Two",host:"proxy.test",port:9876,auth:"password",type:"socks5",proxyDNS:true};
const s = {
  containers: [{id:"A",name:"Work",profileId:"p"},{id:"B",name:"Study",profileId:"p"},{id:"C",name:"Old",missing:true}],
  profiles: [{id:"p",...endpoint}],
  assignments:[
    {id:"1",host:"a.example.org",target:"A",mode:"exact",enabled:false},
    {id:"2",host:"b.example.org",target:DEFAULT,mode:"domain",enabled:true}
  ]
};
test("Reopen choices exclude No Container and missing IDs while editor allows explicit default",()=>{
  assert.deepEqual(named(s),[["A","Work"],["B","Study"]]);
  assert.deepEqual(targets(s).at(-1),[DEFAULT,"No Container"]);
});
test("Bulk editing changes only visible selected rows and preserves previous settings",()=>{
  const visible = searchRules(s,"assignments",{search:"work",status:"off",mode:"exact"});
  assert.deepEqual(visible,[s.assignments[0]]);
  const ids = new Set(visible.map(r=>r.id));
  const result = patchRules(s.assignments,ids,{target:"B",enabled:true});
  assert.equal(result[0].target,"B");
  assert.equal(result[0].enabled,true);
  assert.equal(result[1],s.assignments[1]);
  assert.equal(s.assignments[0].enabled,false);
  assert.deepEqual(patchRules(result,ids,null),[s.assignments[1]]);
});
test("Offline result explains copied mode, target, proxy and direct risk without credentials",()=>{
  const text = routeDetails(s,{reason:"More specific rule",rule:s.assignments[1]}).join(" ");
  assert.match(text,/More specific rule Domain and subdomains · b.example.org → No Container/);
  assert.equal(profileOf(s,"p"),"Two");
  assert.match(profileOf(s,null),/may be direct/);
  assert.match(profileOf(s,"gone"),/blocked/);
});
test("Profiles show all affected containers and disabled authentication after restore",()=>{
  assert.deepEqual(users(s,"p"),["Work","Study"]);
  assert.ok(credentialNeeded(s.profiles[0]));
});
test("Renaming preserves the specific profile login. Cloning and switching endpoints require fresh credentials",()=>{
  const old = {...s.profiles[0],username:crypto.randomUUID(),password:crypto.randomUUID()};
  assert.deepEqual(profileFromFields(old,{...endpoint,name:"Renamed"},"p"),{...old,name:"Renamed"});
  assert.throws(()=>profileFromFields(old,endpoint,"clone"),/fresh/);
  assert.throws(()=>profileFromFields(old,{...endpoint,port:3128},"p"),/fresh/);
  const updated = profileFromFields(old,{...endpoint,auth:"none"},"p");
  assert.ok(!("username" in updated || "password" in updated));
  const socks4 = profileFromFields(null,{...old,type:"socks4",auth:"user"},"new");
  assert.ok(!("password" in socks4));
  assert.equal(socks4.username,old.username);
});

test("Rule tester identifies the Firefox winner and the saved local assignment",()=>{
  const text=routeDetails(s,{reason:"Firefox assignment overrides the local assignment.",
    native:{site:"a.example.org"},target:"B",rule:{...s.assignments[0],enabled:true}}).join(" ");
  assert.match(text,/Firefox · a.example.org → Study/);
  assert.match(text,/Saved local rule · Exact host · a.example.org → Work/);
  assert.doesNotMatch(text,/No matching rule/);
});

test("Rule tester shows the inherited target and the local assignment it supersedes",()=>{
  const text=routeDetails(s,{reason:"The address bar inherits the current container.",target:"A",
    rule:{...s.assignments[1],target:"B"},inherited:true,inheritance:s.assignments[1]}).join(" ");
  assert.match(text,/Saved local rule · Domain and subdomains · b.example.org → Study/);
  assert.match(text,/Inheritance · Domain and subdomains · b.example.org/);
  assert.doesNotMatch(text,/skipped/);
});
