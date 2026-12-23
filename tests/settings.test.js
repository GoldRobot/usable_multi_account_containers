import test from 'node:test';
import assert from 'node:assert/strict';
import {backup, empty, preview, profile, reconcile, restore, validate} from '../src/settings.js';
import {DEFAULT, decide} from '../src/routing.js';
import {network} from '../src/network.js';

const W = 'firefox-container-1';
const P = 'firefox-container-2';
const A = 'alpha';
const B = 'beta';

test('0.1.7 preferences and backups keep empty destination tabs by default and preserve original-tab choice',async()=>{
  const legacy={...empty(),keepOriginalTab:false};
  delete legacy.keepEmptyDestinationTabs;
  assert.deepEqual(validate(legacy),{...legacy,keepEmptyDestinationTabs:true});
  assert.equal(preview(empty(),legacy).backup.keepEmptyDestinationTabs,true);
  const saved=backup({...empty(),keepEmptyDestinationTabs:false});
  const plan=preview(empty(),saved);
  assert.ok(plan.changes.includes('Keep empty destination tabs open · off'));
  let restored;
  await restore(empty(),plan.backup,{}, {query:async()=>[]},async s=>{restored=s;});
  assert.deepEqual(restored,{...empty(),keepEmptyDestinationTabs:false});
  for (const value of [null,1,'false']) assert.throws(()=>validate({...legacy,keepEmptyDestinationTabs:value}));
});

test('Old settings and backups default to keeping the tab, an explicit off survives export',()=>{
  const legacy=empty();
  delete legacy.keepOriginalTab;
  assert.equal(validate(legacy).keepOriginalTab,true);
  assert.equal(preview(empty(),legacy).backup.keepOriginalTab,true);
  assert.equal(validate(backup({...legacy,keepOriginalTab:false}),true).keepOriginalTab,false);
  for (const bad of [null,1,'false']) assert.throws(()=>validate({...legacy,keepOriginalTab:bad}));
});

function fixture() {
  const account = id => ({
    id, name: id, host: 'Proxy.Example.', port: 1080, auth: 'password',
    type: 'socks5', proxyDNS: true, username: crypto.randomUUID(), password: crypto.randomUUID()
  });
  const container = (id, name, profileId) => ({id, name, color: 'blue', icon: 'circle', limit: true, profileId});
  return {
    ...empty(),
    containers: [container(W, 'Work', A), container(P, 'Personal', B)],
    profiles: [account(A), account(B)],
    assignments: [
      {id: 'login', host: 'BÜCHER.Example.', mode: 'domain', target: W, enabled: true},
      {id: 'outside', host: 'outside.test', mode: 'exact', target: DEFAULT, enabled: true}
    ],
    inheritance: [{id: 'same', host: 'bücher.example', mode: 'exact', enabled: false}]
  };
}

// A stateful stand-in lets us detect deletion or modification of an existing
// identity even during rollback. Neither generation nor mapping depends on names.
function identities(settings) {
  const rows = settings.containers.map(({id, name, color, icon}) =>
    ({cookieStoreId: id, name, color, icon}));
  const removed = [];
  let serial = 10;
  return {
    rows, removed,
    async create(fields) {
      const row = {...fields, cookieStoreId: 'firefox-container-' + ++serial};
      rows.push(row);
      return row;
    },
    async query() { return structuredClone(rows); },
    async remove(id) {
      const index = rows.findIndex(row => row.cookieStoreId === id);
      assert.ok(index >= 0);
      removed.push(id);
      rows.splice(index, 1);
    }
  };
}

test('Storage round trip preserves distinct local accounts on one endpoint, backup removes both', () => {
  const source = fixture();
  const local = validate(JSON.parse(JSON.stringify(validate(source))));
  assert.equal(local.profiles[0].host, 'proxy.example');
  assert.equal(local.assignments[0].host, 'xn--bcher-kva.example');
  assert.equal(local.inheritance[0].host, local.assignments[0].host);
  assert.notEqual(local.profiles[0].username, local.profiles[1].username);
  for (const [i, id] of [W, P].entries()) {
    assert.equal(network(local, id).profile.password, source.profiles[i].password);
  }
  const clean = backup(local);
  const review = preview(local, clean);
  for (const p of source.profiles) {
    for (const value of [p.username, p.password]) assert.ok(!JSON.stringify(review).includes(value));
  }
  for (const p of clean.profiles) {
    assert.ok(!Object.hasOwn(p, 'username') && !Object.hasOwn(p, 'password'));
    assert.equal(p.auth, 'password');
  }
  assert.equal(review.changes.filter(item => item.includes('fresh credentials')).length, 2);
  assert.ok(review.changes.some(item => item.includes('xn--bcher-kva.example')));
  assert.deepEqual(review.backup, clean);
});

test('Reject incompatible authentication, malformed endpoints, credentials in imported data and extra fields', () => {
  const s = fixture();
  const clean = backup(s);
  for (const patch of [
    {type: 'socks4', auth: 'password'}, {type: 'http', auth: 'user'}, {proxyDNS: false},
    {auth: 'none', username: crypto.randomUUID()}, {port: 0}, {port: 65536}, {port: '1080'},
    {host: crypto.randomUUID() + '@example.test'}, {host: 'http://example.test'},
    {username: crypto.randomUUID()}, {password: crypto.randomUUID()}, {authorization: crypto.randomUUID()}
  ]) {
    const data = structuredClone(clean);
    Object.assign(data.profiles[0], patch);
    assert.throws(() => preview(s, data));
  }
  for (const patch of [{username: 'a'.repeat(256)}, {password: '\n'}, {auth: 'none'}]) {
    assert.throws(() => profile({...s.profiles[0], ...patch}));
  }
  const socks4 = {...clean.profiles[0], type: 'socks4', auth: 'user', username: crypto.randomUUID()};
  assert.equal(profile(socks4).username, socks4.username);
  assert.throws(() => profile({...socks4, password: crypto.randomUUID()}));
  assert.throws(() => preview(s, s));
});

test('The entire backup is validated before any identity is created or settings change', async () => {
  const s = validate(fixture());
  const api = identities(s);
  const before = await api.query();
  let commits = 0;
  let creates = 0;
  api.create = async () => { creates++; throw new Error('Unexpected creation'); };
  for (const mutate of [
    d => d.version++, d => d.profiles[1].id = A, d => d.profiles[1].name = 'ALPHA',
    d => d.assignments[0].target = 'absent', d => d.assignments[1].mode = 'glob',
    d => d.inheritance[0].target = P, d => d.containers[0].limit = 'false',
    d => d.containers[0].id = 'constructor', d => d.containers[1].id = W,
    d => d.assignments.push({...d.assignments[0], id: 'other', host: 'BÜCHER.EXAMPLE.'}),
    d => d.inheritance.push({...d.inheritance[0], id: 'other', host: 'BÜCHER.EXAMPLE.'})
  ]) {
    const data = backup(s);
    mutate(data);
    await assert.rejects(restore(s, data, {[W]: 'create', [P]: 'create'}, api, () => { commits++; }));
  }
  assert.equal(creates, 0);
  assert.equal(commits, 0);
  assert.deepEqual(await api.query(), before);
});

test('A matching ID or name cannot authorize restore, duplicate and missing mappings fail', async () => {
  const s = validate(fixture());
  const api = identities(s);
  let commits = 0;
  for (const mapping of [{}, {[W]: W}, {[W]: W, [P]: W}, {[W]: W, [P]: 'missing'}, {[W]: W, [P]: P, extra: P}]) {
    await assert.rejects(restore(s, backup(s), mapping, api, () => { commits++; }));
  }
  assert.equal(commits, 0);
  assert.deepEqual(api.removed, []);
});

test('Explicit remapping preserves Firefox identities and blocks authenticated profiles until separately repaired', async () => {
  const s = validate(fixture());
  const api = identities(s);
  const before = await api.query();
  let next;
  await restore(s, backup(s), {[W]: P, [P]: W}, api, value => { next = value; });
  assert.equal(next.assignments[0].target, P);
  assert.equal(next.assignments[1].target, DEFAULT);
  assert.equal(next.containers.find(c => c.id === P).name, 'Personal');
  assert.equal(next.containers.find(c => c.id === P).profileId, A);
  for (const id of [P, W]) assert.match(network(next, id).blocked, /credentials/);
  next.profiles[0].username = crypto.randomUUID();
  next.profiles[0].password = crypto.randomUUID();
  assert.equal(network(next, P).profile.id, A);
  assert.match(network(next, W).blocked, /credentials/);
  assert.deepEqual(await api.query(), before);
  assert.deepEqual(api.removed, []);
});

test('Clean profile restore creates only requested identities and commits once after complete mapping', async () => {
  const old = empty();
  const api = identities(old);
  const commits = [];
  await restore(old, backup(fixture()), {[W]: 'create', [P]: 'create'}, api, value => { commits.push(value); });
  assert.equal(commits.length, 1);
  assert.equal(api.rows.length, 2);
  assert.equal(commits[0].assignments[0].target, api.rows[0].cookieStoreId);
  assert.match(network(commits[0], api.rows[0].cookieStoreId).blocked, /credentials/);
  assert.deepEqual(old, empty());
});

test('Creation, query and storage failures roll back only newly created identities', async () => {
  for (const stage of ['create', 'query', 'commit']) {
    const old = empty();
    old.containers.push({...fixture().containers[0], id: 'firefox-container-3', profileId: null});
    const api = identities(old);
    const before = structuredClone(api.rows);
    const create = api.create;
    if (stage === 'create') api.create = async fields => {
      if (api.rows.length > 1) throw Error(stage);
      return create(fields);
    };
    if (stage === 'query') api.query = async () => { throw Error(stage); };
    const commit = async () => { throw Error('commit'); };
    await assert.rejects(restore(old, backup(fixture()), {[W]: 'create', [P]: 'create'}, api, commit), new RegExp(stage));
    assert.deepEqual(api.rows, before);
    assert.equal(api.removed.length, stage === 'create' ? 1 : 2);
    assert.ok(!api.removed.includes(before[0].cookieStoreId));
  }
});

test('An unmapped local identity cannot silently inherit a same-ID or same-name imported proxy', async () => {
  const old = validate(fixture());
  const api = identities(old);
  const before = await api.query();
  let commits = 0;
  for (const conflict of ['id', 'name']) {
    const data = backup(fixture());
    if (conflict === 'name') {
      data.profiles[1].id = 'other-id';
      data.containers[1].profileId = 'other-id';
    } else data.profiles[1].name = 'Other name';
    await assert.rejects(restore(old, data, {[W]: W, [P]: 'create'}, api, () => { commits++; }), /conflicting/);
    assert.deepEqual(await api.query(), before);
  }
  assert.equal(commits, 0);
});

test('Disappearing identity or deleted profile leaves an unresolved assignment and never implies normal networking', () => {
  const s = validate(fixture());
  const api = identities(s);
  const missing = reconcile(s, api.rows.slice(1));
  assert.ok(missing.containers.find(c => c.id === W).missing);
  const deleted = validate({...s, profiles: s.profiles.slice(1)});
  assert.ok(preview(s, backup(deleted)).changes.some(item => item.includes('missing profile')));
  for (const state of [missing, deleted]) {
    const route = decide(state, {url: 'https://bücher.example/', action: 'external'}).routes[0];
    assert.equal(route.rule.id, 'login');
    assert.equal(route.profileId, A);
    assert.ok(route.blocked);
    assert.ok(network(state, W).blocked);
    assert.equal(network(state, P).profile.id, B);
  }
});

test('An unresolved import cannot borrow credentials from a retained profile by ID', async()=>{
  const old=validate(fixture());
  const incoming=backup(old);
  incoming.containers=incoming.containers.slice(0,1);
  incoming.profiles=[];
  let commits=0;
  await assert.rejects(restore(old,incoming,{[W]:P},identities(old),()=>{ commits++; }),/conflicting/);
  assert.equal(commits,0);
});
