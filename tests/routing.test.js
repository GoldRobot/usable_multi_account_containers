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
  assert.equal(result.confirm, false);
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
  const rows = [
    ['unrelated page link', request('away.test'), DEFAULT, null, /No Container/],
    ['unassigned siblings', request('b.example.com'), W, 'A', /same site/],
    ['assigned source loses sibling retention', request('docs.example.com', 'page', 'app.example.com'),
      DEFAULT, null, /No Container/],
    ['typed unassigned inheritance-listed sibling', request('keep.example.com', 'typed'),
      W, 'A', /address bar inherits/i],
    ['typed unassigned sibling', request('b.example.com', 'typed'), DEFAULT, null, /No Container/],
    ['typed unrelated site', request('away.test', 'typed'), DEFAULT, null, /No Container/],
    ['typed assignment only', request('personal.test', 'typed'), P, 'B', /assignment/],
    ['ordinary Work link to Personal', request('personal.test'), P, 'B', /assignment/],
    ['typed inheritance beats local assignment', request('keep.personal.test', 'typed'), W, 'A', /inherits/],
    ['typed without a named source uses the assignment', request('keep.personal.test', 'typed', null, DEFAULT),
      P, 'B', /assignment/],
    ['typed with no source or assignment', request('keep.example.com', 'typed', null, null),
      DEFAULT, null, /No Container/],
    ['explicit Work selection on Personal', request('personal.test', 'page', 'a.example.com', W, W),
      limit ? P : W, limit ? 'B' : 'A', limit ? /unavailable/ : /explicit/],
    ['Personal assignment beats inheritance', request('deep.keep.personal.test'), P, 'B', /assignment/],
    ['unassigned destination inherits', request('keep.example.com'), W, 'A', /inherits/]
  ];
  for (const [title, input, target, profile, why] of rows) {
    test('Limit ' + (limit ? 'ON' : 'OFF') + ' • ' + title, () => {
      const decision = one(policy(limit), input, target, profile, why);
      assert.equal(decision.allowed.includes(W), !limit || target === W);
    });
  }
}

test('Explicit No Container beats inheritance and a source rule never supplies identity', () => {
  one(policy(), request('assigned.test', 'page', 'personal.test'), DEFAULT, null, /assignment/);
  one(policy(), request('off.personal.test'), P, 'B', /assignment/);
  one(policy(), request('keep.personal.test', 'page', 'app.example.com', DEFAULT), P, 'B', /assignment/);
  one(policy(), request('keep.personal.test', 'external'), P, 'B', /assignment/);
  one(policy(), request('keep.example.com', 'external'), DEFAULT, null, /no assignment/);
  one(policy(), request('keep.example.com', 'page', 'app.example.com', DEFAULT), DEFAULT, null, /No Container/);
  one(policy(), request('b.example.com', 'page', 'explicit.example.com'), DEFAULT, null, /No Container/);
  one(policy(), request('b.example.com', 'page', 'disabled.example.com'), W, 'A', /same site/);
});

test('An explicit target cannot manufacture inheritance or bypass its own limit', () => {
  const outcome = one(policy(), request('keep.personal.test', 'page', 'a.example.com', DEFAULT, W), P, 'B', /unavailable/);
  assert.deepEqual(outcome.allowed, [P]);
  one(policy(), request('keep.personal.test', 'page', 'a.example.com', W, W), P, 'B', /unavailable/);
  one(policy(), request('keep.example.com', 'page', 'a.example.com', W, W), W, 'A', /explicit/);
});

test('Same site uses registrable domains, private suffixes, wildcard exceptions and exact fallback', () => {
  const cases = [
    ['example.co.uk', 'deep.docs.example.co.uk', true],
    ['shop.example.co.uk', 'other.co.uk', false],
    ['a.github.io', 'b.github.io', false],
    ['a.github.io', 'b.a.github.io', true],
    ['a.blogspot.com', 'b.blogspot.com', false],
    ['a.foo.ck', 'b.foo.ck', false],
    ['a.www.ck', 'b.www.ck', true],
    ['co.uk', 'uk', false], ['co.uk', 'co.uk', true],
    ['127.0.0.1', '127.0.0.2', false], ['[::1]', '[0:0::1]', true],
    ['localhost', 'localhost', true], ['localhost', 'other', false]
  ];
  for (const [source, dest, retain] of cases) {
    const {routes} = decide(policy(), request(dest, 'page', source));
    assert.equal(routes[0].target, retain ? W : DEFAULT, source + ' → ' + dest);
  }
});

test('Unknown action offers precisely different valid outcomes, with no silent weaker route', () => {
  for (const limit of [true,false]) {
    const s = policy(limit);
    one(s, request('away.test', 'unknown'), DEFAULT, null, /No Container/);
    one(s, request('personal.test', 'unknown'), P, 'B', /assignment/);
    one(s, request('keep.example.com', 'unknown'), W, 'A', /inherits/);
    const conflict = decide(s, request('keep.personal.test', 'unknown'));
    assert.equal(conflict.confirm, true);
    assert.deepEqual(conflict.routes.map(r => [r.target, r.profileId]), [[P, 'B'], [W, 'A']]);
    assert.deepEqual(conflict.allowed, limit ? [] : [W]);
  }
  const ambiguous = decide(policy(), request('b.example.com', 'unknown'));
  assert.deepEqual(ambiguous.routes.map(r => r.target), [W, DEFAULT]);
  assert.deepEqual(ambiguous.allowed, []);
  assert.equal(ambiguous.confirm, true);
});

test('Missing opener or source URL preserves plausible routes, without arbitrary manual bypasses', () => {
  const missing = decide(policy(true), request('keep.example.com', 'unknown', null, null));
  assert.deepEqual(new Set(missing.routes.map(r => r.target)), new Set([W, P, DEFAULT]));
  const noURL = decide(policy(true), request('b.example.com', 'page', null));
  assert.deepEqual(new Set(noURL.routes.map(r => r.target)), new Set([W, DEFAULT]));
  assert.equal(noURL.confirm, true);
  one(policy(), request('personal.test', 'unknown', null, null), P, 'B', /assignment/);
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
      assert.equal(result.confirm, false);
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
