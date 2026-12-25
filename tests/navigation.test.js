import test from 'node:test';
import assert from 'node:assert/strict';
import {DEFAULT, decide, winner} from '../src/routing.js';
import {Navigation, withAssignment} from '../src/navigation.js';

const W = 'firefox-container-1';
const P = 'firefox-container-2';
const url = 'https://login.example.com:8443/path?q=1#start';
const input = {url, sourceId: W, sourceUrl: 'https://work.test/', action: 'page'};
const broad = {kind: 'assign', host: 'example.com', mode: 'domain', target: W};
const once = {kind: 'once', target: W};
function policy(limit = true) {
  return {
    version: 1,
    containers: [
      {id: W, name: 'Work', profileId: 'A', limit},
      {id: P, name: 'Personal', profileId: 'B', limit: true}
    ],
    profiles: [{id: 'A', name: 'Alpha'}, {id: 'B', name: 'Beta'}],
    assignments: [
      {id: 'a', host: 'login.example.com', target: P, mode: 'exact', enabled: true},
      {id: 'b', host: 'callback.test', target: W, mode: 'exact', enabled: true}
    ],
    inheritance: []
  };
}

test('Both commands bind to the pending destination while the previous document remains committed', () => {
  const tabs = new Navigation();
  const prior = tabs.begin(1, 'old', {...input, url: 'https://old.test/'}, W);
  tabs.finish(1, 'old', true);
  const pending = tabs.begin(1, 'new', input, P);
  assert.equal(tabs.get(1, prior.token), null);
  const s = policy(false);
  const preview = tabs.plan(s, 1, pending.token, once);
  assert.equal(preview.input.url, url);
  assert.equal(preview.settings, s);
  assert.equal(preview.decision.routes[0].target, W);
  assert.equal(preview.decision.routes[0].profileId, 'A');
  assert.equal(preview.retry, true);
  const assign = tabs.plan(s, 1, pending.token, {kind: 'assign', mode: 'exact', target: W});
  assert.equal(assign.input.url, url);
  assert.equal(assign.decision.routes[0].target, W);
  assert.equal(winner(assign.settings.assignments, 'login.example.com').target, W);
  assert.equal(winner(assign.settings.assignments, 'old.test'), null);
  assert.equal(winner(s.assignments, 'login.example.com').target, P);
});

test('Broader rule saves while exact Personal remains the winner, retrying only while stalled', () => {
  const tabs = new Navigation();
  const record = tabs.begin(1, 'a', input, P);
  const s = policy();
  const pending = tabs.plan(s, 1, record.token, broad);
  assert.equal(pending.settings.assignments.length, 3);
  assert.equal(pending.decision.routes[0].rule.id, 'a');
  assert.equal(pending.decision.routes[0].profileId, 'B');
  assert.equal(winner(pending.settings.assignments, 'x.login.example.com').target, W);
  assert.equal(pending.retry, true);
  assert.equal(tabs.finish(1, 'a', true), true);
  const loaded = tabs.plan(s, 1, record.token, broad);
  assert.equal(loaded.retry, false);
  assert.equal(loaded.settings.assignments.length, 3);
  assert.equal(loaded.decision.routes[0].target, P);
  assert.deepEqual(s, policy());
});

test('Inheritance preserves the original source over an exact No Container assignment', () => {
  const tabs = new Navigation();
  const original = {...input, sourceId: P, manual: W};
  const {token} = tabs.begin(1, 'a', original, W);
  const s = policy(false);
  s.assignments[0].target = DEFAULT;
  const explicit = tabs.plan(s, 1, token, broad);
  assert.equal(explicit.decision.routes[0].target, DEFAULT);
  assert.equal(explicit.input.manual, undefined);
  s.inheritance.push({id: 'c', host: 'example.com', mode: 'domain', enabled: true});
  const inherited = tabs.plan(s, 1, token, broad);
  assert.equal(inherited.decision.routes[0].target, P);
  assert.equal(inherited.decision.routes[0].inheritance.id, 'c');
  assert.equal(inherited.decision.routes[0].rule.target, DEFAULT);
  assert.equal(inherited.retry, true);
  assert.deepEqual(tabs.get(1).input, original);
});

test('Reopen once rechecks the current limit and never silently substitutes the ordinary destination', () => {
  const s = policy(false);
  const tabs = new Navigation();
  const record = tabs.begin(1, 'a', input, P);
  assert.equal(tabs.plan(s, 1, record.token, once).decision.routes[0].target, W);
  s.containers[0].limit = true;
  const snapshot = structuredClone(record);
  assert.throws(() => tabs.plan(s, 1, record.token, once), /permitted/);
  assert.deepEqual(s, policy(true));
  assert.deepEqual(tabs.get(1), snapshot);
  assert.equal(tabs.plan(s, 1, record.token, {...once, target: P}).decision.routes[0].target, P);
});

for (const limit of [true, false]) {
  test('Both reopen commands exclude No Container and missing identities with limit ' + (limit ? 'ON' : 'OFF'), () => {
    const s = policy(limit);
    const tabs = new Navigation();
    const {token} = tabs.begin(1, 'a', input, P);
    for (const action of [once, broad]) {
      for (const target of [DEFAULT, null, 'firefox-private', 'missing']) {
        assert.throws(() => tabs.plan(s, 1, token, {...action, target}), /named/);
      }
    }
    const automatic = withAssignment(s, {...broad, target: DEFAULT});
    assert.equal(winner(automatic.assignments, 'shop.example.com').target, DEFAULT);
  });
}

test('Upserts preserve exact rule ID and stronger rules and reject unrelated hosts and path filters', () => {
  const s = policy();
  s.assignments[0].enabled = false;
  const changed = withAssignment(s, {host: 'LOGIN.Example.com.', mode: 'exact', target: W});
  assert.equal(changed.assignments.length, s.assignments.length);
  assert.equal(changed.assignments[0].id, 'a');
  assert.equal(changed.assignments[0].enabled, true);
  const tabs = new Navigation();
  const {token} = tabs.begin(1, 'a', input, P);
  for (const host of ['notexample.com', 'ample.com', 'login.example.com/path', '*.example.com']) {
    assert.throws(() => tabs.plan(s, 1, token, {...broad, host}));
  }
  assert.throws(() => tabs.plan(s, 1, token, {...broad, mode: 'exact'}), /covering/);
});

test('Rapid redirects invalidate old menus and route each intermediate host and callback from the previous hop', () => {
  for (const start of ['typed', 'page', 'external']) for (const explicit of [false, true]) {
    const s = policy(false);
    if (explicit) s.assignments.push({id:'c', host:'unrelated.test', mode:'exact', target:DEFAULT, enabled:true});
    const tabs = new Navigation();
    const first = tabs.begin(1, 'a', {...input, action: start, manual: W}, W);
    const hop = tabs.redirect(1, 'a', 'https://unrelated.test/continue');
    assert.equal(hop.input.sourceId, W);
    assert.equal(hop.input.manual, undefined);
    hop.target = decide(s, hop.input).routes[0].target;
    assert.equal(hop.target, explicit ? DEFAULT : W);
    const last = tabs.redirect(1, 'a', 'https://callback.test/success');
    assert.equal(last.input.sourceId, hop.target);
    const result = decide(s, last.input).routes[0];
    assert.deepEqual([result.target, result.profileId], [W, 'A']);
    assert.throws(() => tabs.plan(s, 1, first.token, broad), /changed/);
    assert.throws(() => tabs.plan(s, 1, hop.token, once), /changed/);
    assert.equal(tabs.finish(1, 'a', false, hop.token), false);
    assert.equal(tabs.get(1), last);
  }
});

test('Reopen once is spent on the initial attempt, preserves the fragment and cannot leak to unrelated requests', () => {
  const tabs = new Navigation();
  const first = {...input, manual: W};
  const wireURL = url.split('#')[0];
  tabs.arm(1, first, W);
  assert.equal(tabs.consume(2, wireURL), null);
  assert.deepEqual(tabs.consume(1, wireURL), {input: first, target: W});
  assert.equal(tabs.consume(1, wireURL), null);
  for (const changed of [url.replace('8443', '443'), url.replace('q=1', 'q=2'), 'about:blank', 'https://other.test/']) {
    tabs.arm(1, first, W);
    assert.equal(tabs.consume(1, changed), null);
    assert.equal(tabs.consume(1, wireURL), null);
  }
  tabs.arm(1, first, W);
  assert.equal(tabs.consume(1, wireURL, 'POST'), null);
  assert.equal(tabs.consume(1, wireURL), null);
  tabs.arm(1, first, W);
  tabs.clear(1);
  assert.equal(tabs.consume(1, wireURL), null);
});

test('Cancellation, terminal errors, supersession, completion and tab closure clear stale pending state', () => {
  const tabs = new Navigation();
  const first = tabs.begin(1, 'a', input, P);
  const second = tabs.begin(1, 'b', {...input, url: 'https://new.test/'}, DEFAULT);
  assert.equal(tabs.get(1, first.token), null);
  assert.equal(tabs.redirect(1, 'a', 'https://old.test/'), null);
  assert.equal(tabs.finish(1, 'a', false), false);
  assert.equal(tabs.get(1), second);
  assert.equal(tabs.finish(1, 'b', false), true);
  assert.equal(tabs.get(1), null);
  tabs.begin(1, 'c', input, P);
  assert.equal(tabs.finish(1, 'c', true), true);
  assert.equal(tabs.get(1).pending, false);
  assert.equal(tabs.redirect(1, 'c', 'https://late.test/'), null);
  tabs.clear(1);
  assert.equal(tabs.get(1), null);
});

test('Private, blank and internal navigations cannot be tracked or revive the previous site', () => {
  const tabs = new Navigation();
  for (const invalid of [{url: 'about:blank'}, {url: 'moz-extension://local/options.html'}, {incognito: true},
    {sourceId: 'firefox-private'}, {url: 'https://user@site.test/'}]) {
    tabs.begin(1, 'a', input, P);
    assert.throws(() => tabs.begin(1, 'b', {...input, ...invalid}, P));
    assert.equal(tabs.get(1), null);
    assert.throws(() => tabs.arm(1, {...input, ...invalid}, P));
  }
  assert.throws(() => tabs.begin(-1, 'a', input, P));
});

test('Form methods are never converted to GET by either command or an uncertain redirect', () => {
  const tabs = new Navigation();
  const s = policy(false);
  for (const method of ['POST', 'PUT', 'PATCH', 'HEAD', 'UNKNOWN', null]) {
    const first = tabs.begin(1, 'a', input, P, method);
    for (const command of [once, broad]) {
      assert.throws(() => tabs.plan(s, 1, first.token, command), /resubmit/);
    }
    const next = tabs.redirect(1, 'a', 'https://redirect.test/');
    assert.throws(() => tabs.plan(s, 1, next.token, once), /resubmit/);
    assert.deepEqual(s, policy(false));
  }
});

test('Both reopen commands use the live Firefox winner including for limited containers', () => {
  const tabs = new Navigation();
  const s = policy();
  s.assignments[0].target = W;
  const sites = [{site:'login.example.com', cookieStoreId:P}];
  const {token} = tabs.begin(1, 'a', input, W);
  assert.throws(() => tabs.plan(s,1,token,once,sites), /permitted/);
  assert.equal(tabs.plan(s,1,token,{...once,target:P},sites).decision.routes[0].target,P);
  const plan = tabs.plan(s,1,token,broad,sites);
  assert.equal(plan.decision.routes[0].target,P);
  assert.equal(plan.settings.assignments[0].target,W);
  assert.equal(tabs.plan(s,1,token,once,[]).decision.routes[0].target,W);
});
