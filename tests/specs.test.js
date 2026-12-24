import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, readFileSync, readdirSync} from 'node:fs';
import {DEFAULT, decide} from '../src/routing.js';
import {empty} from '../src/settings.js';

const root = new URL('../specs/', import.meta.url);
const read = file => readFileSync(file, 'utf8').replaceAll('\r\n', '\n');
const links = line => line.matchAll(/\[([^\]]+)\]\(([^)]+)\)/g);

test('Contributor instructions and specs link to existing local files', () => {
  const files = readdirSync(root, {recursive: true}).filter(f => f.endsWith('.md'));
  for (const file of ['../AGENTS.md', ...files]) {
    const url = new URL(file, root);
    for (const [, , path] of links(read(url))) {
      const target = new URL(path, url);
      if (target.protocol === 'file:') assert.ok(existsSync(target), file + ' has a broken link to ' + path);
    }
  }
});

// Link text names a Python function or a unique prefix of a literal Node test.
// This checks traceability only. Browser trials run in the Firefox workflows.
function checkReference(id, name, path) {
  assert.match(path, /^\.\.\/tests\/[\w./-]+\.(?:test\.js|py)$/, id);
  const source = read(new URL(path, root));
  const python = path.endsWith('.py');
  const declarations = python
    ? source.matchAll(/^ *(?:async )?def (\w+)\(/gm)
    : source.matchAll(/^ *test\(['"](.+?)['"],/gm);
  const matches = [...declarations].filter(([, title]) =>
    python ? title === name : title.startsWith(name));
  assert.equal(matches.length, 1, id + ' needs one matching check for "' + name + '" in ' + path);
}

test('Current specs have unique IDs, scenarios and named checks', () => {
  const index = read(new URL('README.md', root));
  const ids = new Set();
  for (const file of readdirSync(root).filter(f => f.endsWith('.md') && f !== 'README.md')) {
    assert.ok(index.includes('](' + file + ')'), file + ' is missing from the index');
    const sections = read(new URL(file, root)).split(/^## /m).slice(1);
    let count = 0;
    for (const section of sections) {
      if (!/^[A-Z]+-/.test(section) && !section.includes('**Given**') && !section.includes('Checks ·')) continue;
      const id = section.split(/\s/)[0];
      assert.match(id, /^[A-Z]+-\d{3}$/, file);
      assert.ok(!ids.has(id), 'Duplicate requirement ' + id);
      ids.add(id);
      count++;
      assert.match(section, /\*\*Given\*\* .+\*\*when\*\* .+\*\*then\*\* .+/is, id + ' needs a scenario');
      const checks = section.match(/^Checks · (.+)$/m);
      assert.ok(checks, id + ' needs named checks');
      const refs = [...links(checks[1])];
      assert.equal(refs.length, checks[1].split(' · ').length, id + ' needs a test link for each check');
      for (const [, name, path] of refs) checkReference(id, name, path);
    }
    assert.ok(count, file + ' contains no requirements');
  }
  assert.ok(ids.size, 'Expected current specifications');
});

test('ROUTE-003 decision table', async t => {
  const spec = read(new URL('routing.md', root));
  const section = spec.split(/^## ROUTE-003 /m)[1].split(/^## /m)[0];
  const [header, , ...examples] = section.split('\n').filter(line => line.startsWith('|'));
  assert.equal(header, '| Source | Limit | Firefox | Inherit | Local | Destination | Winner |');
  assert.ok(examples.length, 'Missing routing examples');
  const stores = new Map([['Work', 'firefox-container-1'], ['Personal', 'firefox-container-2'], ['None', DEFAULT]]);
  const store = label => {
    assert.ok(stores.has(label), 'Unknown store ' + label);
    return stores.get(label);
  };
  const host = 'example.org';
  const rule = {id: 'site', host, mode: 'exact', enabled: true};
  const seen = new Set();
  for (const row of examples) {
    await t.test(row, () => {
      const cells = row.split('|').slice(1, -1).map(s => s.trim());
      assert.equal(cells.length, 7);
      const [source, limit, firefox, inherit, local, destination, winner] = cells;
      const key = cells.slice(0, 5).join('/');
      assert.ok(!seen.has(key), 'Repeated inputs ' + key);
      seen.add(key);
      assert.ok(['yes', 'no'].includes(inherit));
      const settings = empty();
      const names = ['Work', 'Personal'];
      assert.ok(names.includes(source) ? ['on', 'off'].includes(limit) : limit === '-');
      settings.containers = names.map(name => ({
        id: store(name), name, profileId: null, limit: name === source && limit === 'on'
      }));
      if (inherit === 'yes') settings.inheritance.push(rule);
      if (local !== '-') settings.assignments.push({...rule, target: store(local)});
      const associations = firefox === '-' ? [] : [{site: host, cookieStoreId: store(firefox)}];
      const input = {url: 'https://' + host + '/', sourceId: source === 'Unknown' ? undefined : store(source)};
      const {routes} = decide(settings, input, associations);
      assert.equal(routes.length, 1);
      const [route] = routes;
      assert.equal(route.blocked, null);
      assert.equal(route.target, store(destination));
      assert.equal(route.native ? 'Firefox' : route.inherited ? 'Inheritance' : route.rule ? 'Local' :
        route.target === DEFAULT ? 'Default' : 'Source', winner);
    });
  }
});
