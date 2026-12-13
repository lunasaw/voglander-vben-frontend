import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import process from 'node:process';
// oxlint-disable-next-line vitest/no-import-node-test -- Frozen-export checks use node --test.
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { bindPage, loadApifox, validatePromotions } from '../apifox.mjs';
import {
  describePage,
  inspectPages,
  planJobs,
  viewports,
} from '../page-suite.mjs';
import { accessCases } from '../pages/access.mjs';
import { sameBindings } from '../pages/runtime.mjs';
import {
  indexRequestCases,
  matchingCaseIds,
  receipt,
} from '../request-cases.mjs';
import { fromApifox } from './bindings.mjs';
import { projection } from './projections.mjs';
import { pairedSuite } from './suite.mjs';

const snapshot = loadApifox();
const { bindings, mocks, requestCases } = snapshot;
const rules = new Map(mocks.map((r) => [r.id, r]));
const suite = inspectPages(
  fileURLToPath(new URL('../../../', import.meta.url)),
  accessCases,
  { readImages: true },
);
const exportData = JSON.parse(
  readFileSync(process.env.VOG_APIFOX_CONTRACT, 'utf8'),
);

await test('each mode has unique jobs, complete viewport pairs and bound payloads', () => {
  const visited = new Set();
  for (const compatibility of [true, false]) {
    const { pages } = pairedSuite(suite, snapshot, compatibility);
    const jobs = planJobs(pages, false);
    assert.ok(jobs.length);
    for (const p of pages) {
      assert.ok(
        !JSON.stringify(describePage(p)).includes(suite.shared.auth.password),
      );
      for (const c of p.cases) {
        const name = `${p.route.id}/${c.id}`;
        assert.ok(!visited.has(name), name);
        visited.add(name);
        const planned = jobs.filter((j) => j.p === p && j.scenario === c);
        assert.equal(planned.length, viewports.length);
        assert.equal(Boolean(c.compatibility), compatibility);
        const input = p.bound.get(c.id);
        const records = [
          ...Object.values(input.contract.responses),
          ...Object.values(input.globalResponses),
        ];
        for (const item of records) {
          if (!Object.hasOwn(item, 'body')) continue;
          assert.ok(item.apifox?.mockId);
          assert.equal(item.apifox.mockId, bindings[item.apifox.key]);
          assert.equal(item.apifox.originalKey, undefined);
        }
      }
    }
  }
});

await test('reject absent bindings, incorrect selector, status, business code and digest', () => {
  const key = 'pair:role:list';
  const wrong = { ...snapshot, mocks: structuredClone(mocks) };
  const role = wrong.mocks.find((m) => m.id === bindings[key]);
  role.conditions = [];
  const args = [key, 'GET', '/api/system/role/list'];
  assert.throws(() => fromApifox(wrong, ...args), /Missing selector/);
  assert.throws(() => fromApifox(snapshot, ...args, 403), /status mismatch/);
  assert.throws(() => fromApifox(snapshot, ...args, 200, 403), /code mismatch/);
  assert.throws(
    () => fromApifox(snapshot, `${key}-absent`, ...args.slice(1)),
    /Missing Apifox/,
  );
  assert.throws(() => loadApifox(undefined, ''), /SHA-256 mismatch/);
});

await test('projections are opt-in, same-operation and unchained', () => {
  const projected = loadApifox(undefined, undefined, { promote: true });
  const map = exportData.promotions;
  const source = 'page:SystemRole:list';
  const target = map[source];
  assert.ok(target);
  const params = [source, 'GET', '/system/role/list'];
  const selected = projected.response(...params).apifox;
  assert.equal(selected.key, target);
  assert.equal(selected.mockId, bindings[target]);
  const original = snapshot.response(...params).apifox;
  assert.equal(original.key, source);
  assert.equal(selected.originalMockId, original.mockId);
  assert.equal(selected.originalKey, original.key);
  for (const [to, msg] of [
    [source, /self/],
    [`${source}-absent`, /Unknown/],
    ['pair:role:menus', /operation/],
  ]) {
    assert.throws(
      () => validatePromotions(bindings, { [source]: to }, rules),
      msg,
    );
  }
  assert.throws(
    () =>
      validatePromotions(
        bindings,
        { [source]: target, [target]: source },
        rules,
      ),
    /Chained/,
  );
});

await test('receipt verification preserves multiplicity, operation and projection origin', () => {
  const first = snapshot.response(
    'pair:role:list',
    'GET',
    '/system/role/list',
  ).apifox;
  const second = snapshot.response(
    'pair:role:menus',
    'GET',
    '/system/menu/list',
  ).apifox;
  const expected = [first, first, second];
  assert.ok(sameBindings(expected, [second, first, first]));
  for (const changed of [
    [first, second],
    [first, second, second],
    [...expected, second],
    [first, first, { ...second, originalKey: first.key }],
    [first, first, { ...second, apiDetailId: first.apiDetailId }],
  ]) {
    assert.ok(!sameBindings(expected, changed));
  }
});

await test('case IDs require the right payload, URL, auth, and idempotency semantics', () => {
  const bodyCase = requestCases.find(
    (c) => c.binding === 'pair:vision:created',
  );
  const { customHttpRequest: r, id, binding } = bodyCase;
  const url = new URL(`/api${r.path}`, suite.shared.origin);
  const method = r.method.toUpperCase();
  const item = snapshot.response(
    binding,
    method,
    new URL(r.path, suite.shared.origin).pathname,
  );
  const body = JSON.parse(r.requestBody.data);
  const auth = {
    authorization: `Bearer ${suite.shared.auth.accessToken}`,
    'idempotency-key': randomUUID(),
  };
  const match = (data, headers) =>
    matchingCaseIds(item.requestCases, method, url, data, headers).includes(id);
  assert.ok(match(body, auth));
  assert.ok(match(body, { ...auth, 'idempotency-key': randomUUID() }));
  assert.ok(!match(undefined, auth));
  assert.ok(!match(body, {}));
  assert.ok(!match(body, { ...auth, 'idempotency-key': '' }));
  const event = receipt(item, method, url, body, auth);
  assert.ok(event.requestCaseIds.includes(id));
  assert.ok(!JSON.stringify(event).includes(auth.authorization));
  assert.ok(!JSON.stringify(event).includes(auth['idempotency-key']));
  url.searchParams.append('extra', '1');
  assert.ok(!match(body, auth));
  const other = requestCases.find((c) => c.mockId !== bodyCase.mockId);
  assert.throws(
    () => indexRequestCases([bodyCase, bodyCase], bindings, rules),
    /duplicate/,
  );
  assert.throws(
    () =>
      indexRequestCases(
        [{ ...bodyCase, mockId: other.mockId }],
        bindings,
        rules,
      ),
    /binding mismatch/,
  );
});

await test('scenario steps only match the same role ID and submitted grant set', () => {
  const role = snapshot.response('pair:role:list', 'GET', '/system/role/list')
    .body.data.items[0];
  const path = `/system/role/${role.id}`;
  const response = snapshot.response('pair:role:updated', 'PUT', path);
  const target = snapshot.response(
    'pair:role:added',
    'GET',
    '/system/role/list',
  ).body.data.items[0];
  const request = response.scenarioSteps.find(
    (c) =>
      c.body.name === target.name &&
      c.body.permissions.length === target.permissions.length,
  );
  assert.ok(request);
  const headers = { authorization: `Bearer ${suite.shared.auth.accessToken}` };
  const url = new URL(`/api${path}`, suite.shared.origin);
  const record = receipt(response, 'PUT', url, request.body, headers);
  assert.deepEqual(record.matchingSteps, [request.id]);
  assert.deepEqual(record.requestCaseIds, []);
  url.pathname += String(role.id);
  assert.deepEqual(
    receipt(response, 'PUT', url, request.body, headers).matchingSteps,
    [],
  );
  assert.deepEqual(
    receipt(response, 'PUT', url, undefined, headers).matchingSteps,
    [],
  );
});

await test('a missing request definition blocks paired registration before launching Chrome', () => {
  const incomplete = {
    ...snapshot,
    response(...args) {
      const item = snapshot.response(...args);
      if (args[0] === 'pair:role:menus') {
        delete item.requestCases;
        delete item.scenarioSteps;
      }
      return item;
    },
  };
  assert.throws(
    () => pairedSuite(suite, incomplete),
    /Missing Apifox request definition/,
  );
});

await test('only projected cases enforce the new role and department formats', () => {
  const current = loadApifox(undefined, undefined, { promote: true });
  const originalRun = () => undefined;
  function select(source, name, id) {
    const page = suite.pages.find((p) => p.route.id === name);
    const scenario = page.cases.find((item) => item.id === id);
    const bound = bindPage(source, name, scenario, page.contract);
    const run = projection(source, name, scenario, bound, originalRun);
    return { run, inputs: bound.contract.responses };
  }
  for (const id of ['readback', 'write']) {
    const historical = select(snapshot, 'SystemRole', id);
    const projected = select(current, 'SystemRole', id);
    assert.equal(historical.run, originalRun);
    assert.notEqual(projected.run, originalRun);
    const source = id === 'readback' ? 'list' : 'unassigned';
    const role = (inputs) => inputs[source].body.data.items[0];
    assert.equal(typeof role(historical.inputs).id, 'string');
    assert.equal(typeof role(projected.inputs).id, 'number');
    assert.equal(
      role(projected.inputs).permissions.every(Number.isSafeInteger),
      true,
    );
  }
  assert.equal(select(current, 'SystemRole', 'paging').run, originalRun);
  for (const id of ['create', 'append']) {
    const historical = select(snapshot, 'SystemDept', id);
    const projected = select(current, 'SystemDept', id);
    assert.equal(historical.run, originalRun);
    assert.notEqual(projected.run, originalRun);
    const parent = projected.inputs.list.body.data[0];
    for (const key of id === 'create' ? ['save'] : ['save', 'reject']) {
      const legacy = historical.inputs[key].request;
      const request = projected.inputs[key].request;
      assert.ok(Number.isSafeInteger(legacy.pid));
      assert.equal(request.parentId, parent.id);
      assert.equal(typeof request.parentId, 'string');
      assert.ok(!Object.hasOwn(request, 'pid'));
      assert.equal(request.name, legacy.name);
      assert.equal(request.status, legacy.status);
    }
  }
});
