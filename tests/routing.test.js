import test from 'node:test';
import assert from 'node:assert/strict';
import dns from 'node:dns';
import {DEFAULT, defaultRuleMode, normalizeHost, hostOf, winner, decide, validateRules} from '../src/routing.js';

test('New rules default to subdomains except for exact-only hosts',()=>{
  for (const host of ['', 'example.org', ' www.Example.org. ', 'bücher.example', 'foo..bar'])
    assert.equal(defaultRuleMode(host),'domain',host);
  for (const host of ['localhost','intranet.','127.0.0.1','[::1]','2001:db8::1'])
    assert.equal(defaultRuleMode(host),'exact',host);
});

const W = 'firefox-container-1';
const P = 'firefox-container-2';
const url = host => 'https://' + host + '/';
const rule = (host, target, mode = 'exact', enabled = true) => ({
  id: mode + '-' + host, host, target, mode, enabled
});
function policy(limit = true) {
  return {
    version: 1,
    containers: [
      {id: W, name: 'Work', profileId: 'A', limit},
      {id: P, name: 'Personal', profileId: 'B', limit: true}
    ],
    profiles: [{id: 'A', name: 'Alpha'}, {id: 'B', name: 'Beta'}],
    assignments: validateRules([
      rule('app.example.com', W), rule('explicit.example.com', DEFAULT),
      rule('personal.test', P, 'domain'), rule('assigned.test', DEFAULT),
      rule('disabled.example.com', W, 'exact', false)
    ]),
    inheritance: validateRules([
      rule('keep.personal.test', null, 'domain'), rule('keep.example.com'),
      rule('assigned.test'), rule('off.personal.test', null, 'exact', false)
    ], false)
  };
}

function request(host, action = 'page', from = 'a.example.com', sourceId = W, manual) {
  return {url: url(host), sourceId, sourceUrl: from ? url(from) : null, action, manual};
}

function one(settings, input, target, profileId, pattern) {
  const result = decide(settings, input);
  assert.equal(result.routes.length, 1);
  const route = result.routes[0];
  assert.equal(route.target, target);
  assert.equal(route.profileId, profileId);
  assert.equal(route.blocked, null);
  assert.match(route.reason, pattern);
  assert.ok(!result.allowed.includes(DEFAULT));
  return result;
}

const matching = [
  ['Exact accounts.google.com', 'accounts.google.com', 'exact',
    ['accounts.google.com'], ['one.accounts.google.com']],
  ['Nested domain accounts.google.com', 'accounts.google.com', 'domain',
    ['accounts.google.com', 'one.accounts.google.com', 'two.one.accounts.google.com'],
    ['account.google.com', 'defence.google.com', 'google.com']],
  ['Base domain google.com', 'google.com', 'domain',
    ['google.com', 'account.google.com', 'accounts.google.com', 'two.one.accounts.google.com'],
    ['badgoogle.com', 'google.com.attacker.net']]
];

for (const [label, host, mode, positive, negative] of matching) {
  test(label + ' matches only on label boundaries in both lists', () => {
    for (const assignment of [true, false]) {
      const list = validateRules([rule(host, W, mode)], assignment);
      for (const name of positive) assert.equal(winner(list, name), list[0]);
      for (const name of negative) assert.equal(winner(list, name), null);
    }
  });
}

test('ROUTE-001 youtube.com covers www.youtube.com but never asdyoutube.com with or without a www rule', () => {
  const settings = policy();
  const parent = rule('youtube.com', W, 'domain');
  const child = rule('www.youtube.com', W, 'domain');
  for (const list of [[parent, child], [parent]]) {
    settings.assignments = validateRules(list);
    const route = host => decide(settings, {url: url(host), sourceId: DEFAULT}).routes[0];
    for (const host of ['youtube.com', 'www.youtube.com', 'music.youtube.com', 'm.www.youtube.com']) {
      const {target, profileId} = route(host);
      assert.equal(target, W, host);
      assert.equal(profileId, 'A', host);
    }
    for (const host of ['asdyoutube.com', 'www.asdyoutube.com', 'youtube.com.example.org']) {
      const {rule: match, target} = route(host);
      assert.equal(match, null, host);
      assert.equal(target, DEFAULT, host);
    }
  }
});

test('Exact No Container overrides the most specific enabled domain only on the base host', () => {
  const rules = validateRules([
    rule('example.com', W, 'domain'), rule('shop.example.com', P, 'domain'),
    rule('login.shop.example.com', DEFAULT), rule('x.login.shop.example.com', W, 'exact', false)
  ]);
  for (const list of [rules, [...rules].reverse()]) {
    assert.equal(winner(list, 'example.com').target, W);
    assert.equal(winner(list, 'login.shop.example.com').target, DEFAULT);
    assert.equal(winner(list, 'x.login.shop.example.com').target, P);
  }
});

test('IDN, case and terminal separator normalize without rewriting path, port, query or fragment', () => {
  const settings = policy();
  settings.assignments = validateRules([rule('BÜCHER。Example.', W)]);
  const input = {url: 'http://XN--BCHER-KVA.Example.:8080/%2F?q=é#part', action: 'external'};
  const before = structuredClone(input);
  const result = one(settings, input, W, 'A', /assignment/);
  assert.equal(result.routes[0].rule.host, normalizeHost('bücher.example'));
  assert.equal(hostOf('https://Bücher.example/path'), 'xn--bcher-kva.example');
  assert.deepEqual(input, before);
});

test('Disabled normalized duplicates are rejected per list, while both modes and separate lists are legal', () => {
  for (const assignments of [true, false]) {
    assert.throws(() => validateRules([
      rule('BÜCHER.Example.', W), rule('xn--bcher-kva.example', P, 'exact', false)
    ], assignments), /Duplicate/);
    assert.equal(validateRules([rule('example.com', W), rule('EXAMPLE.com', P, 'domain')], assignments).length, 2);
  }
  assert.ok(policy().assignments.some(a => policy().inheritance.some(h => h.host === a.host)));
});

test('Malformed hosts, patterns, non-web URLs and credentials are rejected with generic messages', () => {
  for (const host of ['', null, 3, 'a..b', 'a.b..', '.example', '*.test', 'exa_mple', '-a', 'b-', 'xn--a.com',
    'example.com:443', 'example.com/abc', 'a?test', 'a#test', 'a@b', 'foo%2etest', '/x/i', 'a\\b',
    'host\nfoo', 'https://example.com', 'a'.repeat(64), ('abc.'.repeat(63)) + 'ab', '256.0.0.1']) {
    assert.throws(() => normalizeHost(host), /hostname/);
  }
  for (const value of ['about:blank', 'file:///local', 'blob:https://example.com/path', 'javascript:void 0',
    'https://[::', 'https://x:70000/', 'http:///example.com', 'https://private-value@site.test/']) {
    assert.throws(() => hostOf(value), e => !e.message.includes('private-value'));
  }
  const base = rule('example.com', W);
  for (const patch of [{enabled: 1}, {mode: 'glob'}, {target: ''}, {target: 'firefox-private'}, {id: null}]) {
    assert.throws(() => validateRules([{...base, ...patch}]));
  }
  assert.throws(() => validateRules([base, {...base, host: 'different.test'}]), /ID/);
});

test('IPv4, IPv6 and single-label hosts require Exact mode', () => {
  for (const h of ['127.0.0.1', '::1', '[2001:0db8::01]', 'localhost']) {
    assert.throws(() => validateRules([rule(h, W, 'domain')]), /Exact/);
    const list = validateRules([rule(h, W)]);
    assert.equal(winner(list, h).target, W);
  }
  assert.equal(normalizeHost('2001:0DB8::0001'), '[2001:db8::1]');
  assert.equal(winner([rule('localhost', W, 'domain')], 'x.localhost'), null);
});

for (const limit of [true, false]) {
  const unmatched = limit ? [DEFAULT, null, /No Container/] : [W, 'A', /limit.*off/i];
  const rows = [
    ['unrelated page link', request('away.test'), ...unmatched],
    ['unassigned siblings', request('b.example.com'), ...unmatched],
    ['unmatched sibling from assigned source', request('docs.example.com', 'page', 'app.example.com'), ...unmatched],
    ['disabled assignment', request('disabled.example.com'), ...unmatched],
    ['explicit No Container', request('explicit.example.com'), DEFAULT, null, /assignment/],
    ['typed unassigned inheritance-listed sibling', request('keep.example.com', 'typed'),
      W, 'A', /inherits/],
    ['typed unassigned sibling', request('b.example.com', 'typed'), ...unmatched],
    ['typed unrelated site', request('away.test', 'typed'), ...unmatched],
    ['typed assignment only', request('personal.test', 'typed'), P, 'B', /assignment/],
    ['ordinary Work link to Personal', request('personal.test'), P, 'B', /assignment/],
    ['typed inheritance beats local assignment', request('keep.personal.test', 'typed'), W, 'A', /inherits/],
    ['typed without a named source uses the assignment', request('keep.personal.test', 'typed', null, DEFAULT),
      P, 'B', /assignment/],
    ['typed with no source or assignment', request('keep.example.com', 'typed', null, null),
      DEFAULT, null, /No Container/],
    ['explicit Work selection on Personal', request('personal.test', 'page', 'a.example.com', W, W),
      limit ? P : W, limit ? 'B' : 'A', limit ? /unavailable/ : /explicit/],
    ['Inheritance beats Personal assignment on links', request('deep.keep.personal.test'), W, 'A', /inherits/],
    ['unassigned destination inherits', request('keep.example.com'), W, 'A', /inherits/]
  ];
  for (const [title, input, target, profile, why] of rows) {
    test('Limit ' + (limit ? 'ON' : 'OFF') + ' • ' + title, () => {
      const decision = one(policy(limit), input, target, profile, why);
      assert.equal(decision.allowed.includes(W), !limit || target === W);
    });
  }
}

test('Inheritance overrides a local No Container exception only with a named source', () => {
  one(policy(), request('assigned.test', 'page', 'personal.test'), W, 'A', /inherits/);
  one(policy(), request('off.personal.test'), P, 'B', /assignment/);
  one(policy(), request('keep.personal.test', 'page', 'app.example.com', DEFAULT), P, 'B', /assignment/);
  one(policy(), request('keep.personal.test', 'external', null, null), P, 'B', /assignment/);
  one(policy(), request('keep.example.com', 'external', null, null), DEFAULT, null, /No Container/);
  one(policy(), request('keep.example.com', 'page', 'app.example.com', DEFAULT), DEFAULT, null, /No Container/);
  one(policy(), request('b.example.com', 'page', 'explicit.example.com'), DEFAULT, null, /No Container/);
  one(policy(), request('b.example.com', 'page', 'disabled.example.com'), DEFAULT, null, /No Container/);
});

test('An explicit target cannot manufacture inheritance or bypass its own limit', () => {
  const outcome = one(policy(), request('keep.personal.test', 'page', 'a.example.com', DEFAULT, W), P, 'B', /unavailable/);
  assert.deepEqual(outcome.allowed, [P]);
  one(policy(), request('keep.personal.test', 'page', 'a.example.com', W, P), W, 'A', /unavailable/);
  one(policy(), request('keep.example.com', 'page', 'a.example.com', W, W), W, 'A', /explicit/);
});

test('A matching host or registrable domain never supplies implicit inheritance', () => {
  for (const [source, dest] of [
    ['example.co.uk', 'deep.docs.example.co.uk'], ['shop.example.com', 'docs.example.com'],
    ['a.github.io', 'b.a.github.io'], ['x.test', 'x.test'], ['127.0.0.1', '127.0.0.1'],
    ['[::1]', '[0:0::1]'], ['localhost', 'localhost']
  ]) {
    one(policy(), request(dest, 'page', source), DEFAULT, null, /No Container/);
  }
});

for (const action of ['page','typed','unknown','external',undefined]) {
  test('One priority order for ' + (action ?? 'unspecified actions'), () => {
    const s = policy();
    for (const id of [null, DEFAULT, 'unrecognized']) {
      one(s, request('keep.personal.test', action, null, id), P, 'B', /assignment/);
      one(s, request('keep.example.com', action, null, id), DEFAULT, null, /No Container/);
    }
    const input = {url:url('keep.personal.test'),sourceId:W,action};
    const inherited = one(s, input, W, 'A', /inherits/);
    assert.deepEqual(inherited.allowed,[W]);
    assert.ok(inherited.routes[0].inherited);
    assert.equal(inherited.routes[0].rule.target,P);
    s.inheritance.find(r=>r.host==='keep.personal.test').enabled=false;
    one(s, input, P, 'B', /assignment/);
    one(s, request('away.test', action, null), DEFAULT, null, /No Container/);
  });
}

test('ROUTE-003 only a known unrestricted source keeps unmatched sites without an inheritance rule',()=>{
  const s = policy(false);
  const input = request('away.test');
  const [route] = decide(s, input).routes;
  assert.equal(route.target, W);
  assert.equal(route.inherited, false);
  assert.equal(route.rule, null);
  assert.equal(route.inheritance, null);
  s.containers[0].missing = true;
  for (const sourceId of [W, DEFAULT, undefined, 'unknown'])
    one(s, {...input,sourceId}, DEFAULT, null, /No Container/);
});

test('A missing inherited proxy blocks the route instead of falling through to a local assignment',()=>{
  const s = policy();
  s.profiles.shift();
  const decision = decide(s, {url:url('keep.personal.test'),sourceId:W});
  assert.equal(decision.routes.length,1);
  assert.equal(decision.routes[0].target,W);
  assert.match(decision.routes[0].blocked,/missing/);
  assert.deepEqual(decision.allowed,[]);
});

test('The effective container selects its own profile or Firefox normal settings', () => {
  const s = policy();
  s.containers[0].profileId = null;
  one(s, request('keep.example.com'), W, null, /inherits/);
  s.containers[0].profileId = 'B';
  one(s, request('keep.example.com'), W, 'B', /inherits/);
  s.containers[0].profileId = 'A';
  one(s, request('personal.test'), P, 'B', /assignment/);
});

test('Missing assigned identities or profiles stay blocked, keeping their winning rule', () => {
  for (const failure of ['identity', 'profile']) {
    const s = policy();
    if (failure === 'identity') s.containers[1].missing = true;
    else s.profiles.pop();
    const result = decide(s, request('personal.test'));
    assert.equal(result.routes[0].target, P);
    assert.equal(result.routes[0].rule.host, 'personal.test');
    assert.match(result.routes[0].blocked, /missing/);
    assert.ok(!result.allowed.includes(P));
  }
});

test('Offline decision emits no DNS or fetch and excludes profile secrets, URLs and private contexts', t => {
  const fail = () => assert.fail('Unexpected network activity');
  for (const [api, method] of [[globalThis, 'fetch'], [dns, 'lookup'], [dns, 'resolve'], [dns.promises, 'lookup']]) {
    t.mock.method(api, method, fail);
  }
  const s = policy();
  const marker = crypto.randomUUID();
  s.profiles[1].username = marker;
  s.profiles[1].password = marker;
  const input = {...request('personal.test'), url: url('personal.test') + '?' + marker};
  const result = decide(s, input);
  assert.ok(!JSON.stringify(result).includes(marker));
  assert.throws(() => decide(s, {...input, incognito: true}), /Private/);
  assert.throws(() => decide(s, {...input, sourceId: 'firefox-private'}), /Private/);
});

test('Firefox wins for all launch types, even over local exact, No Container and inheritance', () => {
  const s = policy(false);
  const original = structuredClone(s);
  for (const host of ['app.example.com', 'assigned.test', 'keep.example.com', 'other.test']) {
    const associations = [{site:host, cookieStoreId:P}];
    for (const action of ['external','typed','page','unknown']) {
      const result = decide(s, request(host, action, 'a.example.com', W, W), associations);
      assert.equal(result.routes.length, 1);
      assert.deepEqual(result.allowed, [P]);
      const [route] = result.routes;
      assert.equal(route.native.site, host);
      assert.equal(route.target, P);
      assert.equal(route.profileId, 'B');
      assert.equal(route.blocked, null);
      assert.match(route.reason, /Firefox assignment/);
    }
  }
  assert.deepEqual(s, original);
  one(s, request('app.example.com'), W, 'A', /assignment/);
});

test('Firefox exact and longest eligible domain win independently of list order', () => {
  const s = policy();
  const sites = [{site:'example.com', includeSubdomains:true, cookieStoreId:P},
    {site:'Store.Example.com.', includeSubdomains:true, cookieStoreId:W},
    {site:'login.store.example.com', cookieStoreId:P}];
  for (const list of [sites, [...sites].reverse()]) {
    const target = host => decide(s, request(host, 'external'), list).routes[0].target;
    assert.equal(target('app.example.com'), P);
    assert.equal(target('login.store.example.com'), P);
    assert.equal(target('sub.login.store.example.com'), W);
    assert.equal(target('notexample.com'), DEFAULT);
    assert.equal(target('example.com.attacker.test'), DEFAULT);
  }
  const exact = [{site:'bücher.example', cookieStoreId:P}];
  assert.equal(decide(s, request('XN--BCHER-KVA.example.'), exact).routes[0].target, P);
  assert.equal(decide(s, request('sub.bücher.example'), exact).routes[0].target, DEFAULT);
});

test('A Firefox-assigned source is not an unassigned same-site sibling', () => {
  const result = decide(policy(), request('b.example.com'), [{site:'a.example.com',cookieStoreId:W}]);
  assert.equal(result.routes[0].target, DEFAULT);
});
