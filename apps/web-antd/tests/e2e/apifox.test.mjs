import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
// oxlint-disable-next-line vitest/no-import-node-test -- Frozen-export tests run with node --test.
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { bindComponent, bindPage, loadApifox } from './apifox.mjs';
import { digest, inspectPages } from './page-suite.mjs';
import { accessCases } from './pages/access.mjs';

const file = process.env.VOG_APIFOX_CONTRACT;
const snapshot = loadApifox();
const { projectId, branchId, version } = snapshot.source;
const data = {
  projectId,
  branchId,
  version,
  endpoints: snapshot.endpoints,
  mocks: snapshot.mocks,
  bindings: snapshot.bindings,
};
const directory = new URL('../../', import.meta.url);

await test('every bound response can be read on its declared endpoint', () => {
  const operations = new Map(data.endpoints.map((op) => [op.id, op]));
  const byRule = new Map(
    data.mocks.map((mock) => [mock.id, operations.get(mock.apiDetailId)]),
  );
  for (const [key, id] of Object.entries(data.bindings)) {
    const { method, path } = byRule.get(id);
    snapshot.response(key, method.toUpperCase(), path);
  }
});

await test('all registered page and component bindings resolve without reading legacy response values', () => {
  const cases = inspectPages(fileURLToPath(directory), accessCases, {
    readImages: false,
  }).pages;
  for (const page of cases) {
    for (const item of Object.values(page.contract.responses)) {
      if (Object.hasOwn(item, 'body')) item.body = undefined;
    }
    for (const scenario of page.cases) {
      const { contract, globalResponses } = bindPage(
        snapshot,
        page.route.id,
        scenario,
        page.contract,
      );
      for (const item of [
        ...Object.values(contract.responses),
        ...Object.values(globalResponses),
      ]) {
        if (Object.hasOwn(item, 'body')) {
          assert.ok(item.apifox?.mockId);
          assert.notEqual(item.body, undefined);
        }
      }
    }
  }
  const read = (path) =>
    JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
  for (const { id } of read('component-registry.json')) {
    const { contract } = read(`./components/${id}/scenarios.json`);
    if (!contract) continue;
    const input = read(`./components/${id}/${contract}`);
    for (const row of input.cases) delete row.response;
    for (const row of bindComponent(snapshot, id, input).cases)
      assert.ok(row.response.apifox.mockId);
  }
});

await test('SIP reuses the exact page bindings with no component fallback', () => {
  const contract = JSON.parse(
    readFileSync(
      new URL('components/SipServerSettings/contract.json', import.meta.url),
      'utf8',
    ),
  );
  const component = 'SipServerSettings';
  for (const entry of bindComponent(snapshot, component, contract).cases) {
    const key = `page:BusinessSettings:${entry.id}`;
    assert.equal(entry.response.apifox.key, key);
    assert.equal(entry.response.apifox.mockId, data.bindings[key]);
  }
  assert.throws(
    () =>
      bindComponent(snapshot, component, {
        ...contract,
        pageBinding: 'UnknownPage',
      }),
    /Missing Apifox binding/,
  );
  assert.throws(
    () =>
      bindComponent(snapshot, component, {
        ...contract,
        request: { ...contract.request, method: 'PUT' },
      }),
    /method mismatch/,
  );
});

await test('missing export, wrong digest, missing binding, method and path mismatches fail closed', () => {
  assert.throws(() => loadApifox(''), /VOG_APIFOX_CONTRACT/);
  assert.throws(() => loadApifox(file, 'invalid'), /SHA-256/);
  const key = 'page:VisionTasks:cap';
  const path = '/api/v1/vision/plugins/tasks/capabilities';
  assert.throws(
    () => snapshot.response('unregistered', 'GET', path),
    /Missing Apifox binding/,
  );
  assert.throws(() => snapshot.response(key, 'POST', path), /method mismatch/);
  assert.throws(
    () => snapshot.response(key, 'GET', `${path}/extra`),
    /path mismatch/,
  );
  assert.throws(
    () =>
      snapshot.response(
        'legacy:plugin-vision-integrated-browser:detail',
        'GET',
        path,
      ),
    /path mismatch/,
  );
});

await test('duplicate IDs and dangling references are rejected before launch', (t) => {
  const tmp = mkdtempSync(join(tmpdir(), 'apifox-validation-'));
  t.after(() => rmSync(tmp, { recursive: true, force: true }));
  const invalid = join(tmp, 'metadata.json');
  const write = (partial) => {
    writeFileSync(invalid, JSON.stringify({ ...data, ...partial }), {
      mode: 0o600,
    });
    return () => loadApifox(invalid, digest(readFileSync(invalid)));
  };
  assert.throws(
    write({ mocks: [...data.mocks, data.mocks[0]] }),
    /duplicate Mock/,
  );
  assert.throws(
    write({ endpoints: [...data.endpoints, data.endpoints[0]] }),
    /duplicate endpoint/,
  );
  assert.throws(
    write({ bindings: { unknown: -1 } }),
    /Missing Mock or endpoint/,
  );
});

await test('VisionPipeline menu and denial both bind only the declared Analytics landing request', () => {
  const page = inspectPages(fileURLToPath(directory), accessCases, {
    readImages: false,
  }).pages.find((p) => p.route.id === 'VisionPipeline');
  const access = page.cases.filter((s) => s.access);
  assert.equal(access.length, 2);
  const analytics = JSON.parse(
    readFileSync(
      new URL('pages/public/Analytics/contract.json', import.meta.url),
      'utf8',
    ),
  );
  const defaults = accessCases({
    ...page.route,
    menu: { ...page.route.menu, landing: undefined },
  });
  assert.deepEqual(defaults[0].responses, [
    'dashboard',
    ...page.route.menu.responses,
  ]);
  assert.equal(defaults[0].params.landing, '系统监控');
  assert.deepEqual(defaults[1].responses, ['dashboard']);
  for (const scenario of access) {
    const bound = bindPage(snapshot, page.route.id, scenario, page.contract);
    const { dashboard } = bound.contract.responses;
    assert.equal(scenario.params.landing, '系统监控');
    assert.deepEqual(dashboard.query, analytics.responses.dashboard.query);
    assert.equal(scenario.responses[0], 'dashboard');
    assert.equal(
      scenario.responses.filter((id) => id === 'dashboard').length,
      1,
    );
    assert.equal(dashboard.apifox.key, 'page:Analytics:dashboard');
    assert.equal(
      dashboard.apifox.mockId,
      snapshot.bindings['page:Analytics:dashboard'],
    );
    if (scenario.denied)
      assert.deepEqual(Object.keys(bound.contract.responses), ['dashboard']);
    assert.throws(
      () =>
        bindPage(
          snapshot,
          page.route.id,
          { ...scenario, extraPages: [] },
          page.contract,
        ),
      /Unregistered access page binding/,
    );
  }
});

await test('Analytics is consumed once on authorized landings and never leaks to unrelated scenarios', () => {
  const { pages } = inspectPages(fileURLToPath(directory), accessCases, {
    readImages: false,
  });
  const analytics = pages.find((p) => p.route.id === 'Analytics');
  const source = analytics.contract.responses.dashboard;
  const visits = [];
  for (const { route, cases, contract } of pages) {
    for (const scenario of cases) {
      const bound = bindPage(snapshot, route.id, scenario, contract);
      const { dashboard } = bound.contract.responses;
      if (route.id === 'Analytics') {
        if (scenario.access) {
          assert.equal(scenario.entry, '/workspace');
          assert.equal(scenario.params.landing, '快捷导航');
          assert.deepEqual(
            scenario.responses,
            scenario.denied ? [] : ['dashboard'],
          );
        }
        continue;
      }
      if (scenario.access) {
        assert.equal(scenario.entry, '/analytics');
        assert.deepEqual(scenario.extraPages, ['Analytics']);
        assert.equal(scenario.params.landing, '系统监控');
        assert.deepEqual(scenario.responses, [
          'dashboard',
          ...(scenario.denied ? [] : route.menu.responses),
        ]);
        assert.throws(
          () =>
            bindPage(snapshot, route.id, { ...scenario, params: {} }, contract),
          /Unregistered access page binding/,
        );
      } else if (scenario.extraPages?.includes('Analytics')) {
        visits.push(`${route.id}/${scenario.id}`);
      } else {
        assert.equal(dashboard, undefined);
        continue;
      }
      assert.equal(
        scenario.responses.filter((id) => id === 'dashboard').length,
        1,
      );
      assert.equal(dashboard.method, source.method);
      assert.equal(dashboard.path, source.path);
      assert.deepEqual(dashboard.query, source.query);
      assert.equal(dashboard.apifox.key, 'page:Analytics:dashboard');
      assert.equal(
        dashboard.apifox.mockId,
        snapshot.bindings['page:Analytics:dashboard'],
      );
      assert.throws(
        () =>
          bindPage(
            snapshot,
            route.id,
            { ...scenario, extraPages: [] },
            contract,
          ),
        /Unregistered access page binding/,
      );
    }
  }
  assert.deepEqual(visits.toSorted(), [
    'NotFound/home-action',
    'NotFound/return',
    'NotFound/revisit',
    'Workspace/quick',
  ]);
});
