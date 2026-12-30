import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
// oxlint-disable-next-line vitest/no-import-node-test
import test from 'node:test';

import { cloudPlan } from '../apps/web-antd/tests/e2e/apifox-cloud-plan.mjs';
import { validate } from '../apps/web-antd/tests/e2e/apifox-cloud.mjs';
import {
  checkMockStatuses,
  checkSpec,
  loadBundledApifox,
} from '../apps/web-antd/tests/e2e/apifox.mjs';
import { freeze, schema, versionOf } from './freeze-apifox.mjs';

const snapshot = loadBundledApifox();
const { endpoints, spec, source } = snapshot;

test('the shared release carries request and response models for each operation', () => {
  const login = endpoints.find(
    (e) => e.path === '/auth/login' && e.method === 'post',
  );
  const op = spec.operations[login.id];
  assert.ok(op.requestBody.schema.properties.username);
  assert.ok(op.responses.some((r) => r.code === 200 && r.schema));
  assert.throws(() => checkSpec(spec, endpoints.slice(1)));
  const missing = structuredClone(spec);
  const id = JSON.stringify(spec.operations).match(/#\/definitions\/(\d+)/)[1];
  Reflect.deleteProperty(missing.definitions, id);
  assert.throws(() => checkSpec(missing, endpoints), /Unresolved/);
  const index = JSON.parse(
    readFileSync(
      new URL(
        '../apps/web-antd/tests/e2e/apifox-cloud-index.json',
        import.meta.url,
      ),
    ),
  );
  validate(index, snapshot);
  assert.equal(index.exportSha256, source.exportSha256);
});

test('a field change changes the release, examples and scripts are excluded', () => {
  const original = spec.operations[468_952_853].requestBody.schema;
  const changed = structuredClone(original);
  Reflect.deleteProperty(changed.properties, 'username');
  assert.notEqual(versionOf(original), versionOf(changed));
  assert.deepEqual(
    schema({ ...original, examples: [], preProcessors: [], data: 'private' }),
    original,
  );
});

test('a wrong project, partial inventory or ambiguous Mock name is rejected', () => {
  const context = { projectId: source.projectId };
  const inventory = { success: true, context, data: [], meta: { total: 1 } };
  assert.throws(() =>
    freeze({}, { ...inventory, context: { projectId: 1 } }, snapshot),
  );
  assert.throws(() => freeze({}, inventory, snapshot));
  const ref = { apiDetailId: endpoints[0].id, name: 'duplicate' };
  assert.throws(
    () =>
      freeze(
        {},
        { ...inventory, data: [ref, ref], meta: { total: 2 } },
        snapshot,
      ),
    /Ambiguous/,
  );
});

// Page replays cover runtime URL builders. Also check direct calls, including
// literal-prefix templates such as /system/dept/${id}, before a page exists.
test('direct requestClient calls target a current Apifox method and path', async (t) => {
  const { default: ts } = await import('typescript');
  const { readdirSync } = await import('node:fs');
  const root = new URL('../apps/web-antd/src/api/', import.meta.url);
  const routes = new Set(
    endpoints
      .filter((e) => spec.operations[e.id].status !== 'obsolete')
      .map(
        (e) =>
          `${e.method.toUpperCase()} ${e.path.replaceAll(/\{[\w-]+\}/g, '{}')}`,
      ),
  );
  const checked = new Set();
  let dynamic = 0;
  for (const file of readdirSync(root, { recursive: true })) {
    if (!file.endsWith('.ts') || file.endsWith('.test.ts')) continue;
    const tree = ts.createSourceFile(
      file,
      readFileSync(new URL(file, root), 'utf8'),
      ts.ScriptTarget.Latest,
    );
    function checkCall(node) {
      if (
        !ts.isCallExpression(node) ||
        !ts.isPropertyAccessExpression(node.expression)
      )
        return;
      const { expression: client, name } = node.expression;
      if (
        !ts.isIdentifier(client) ||
        !['baseRequestClient', 'requestClient'].includes(client.text)
      )
        return;
      if (!['delete', 'get', 'patch', 'post', 'put'].includes(name.text))
        return;
      const [url] = node.arguments;
      let path;
      if (url && ts.isStringLiteralLike(url)) path = url.text;
      else if (
        url &&
        ts.isTemplateExpression(url) &&
        url.head.text.startsWith('/')
      )
        path =
          url.head.text +
          url.templateSpans.map((s) => `{}${s.literal.text}`).join('');
      else {
        dynamic++;
        return;
      }
      const route = `${name.text.toUpperCase()} ${path.split('?')[0]}`;
      assert.ok(
        routes.has(route),
        `${file} needs an Apifox contract for ${route}`,
      );
      checked.add(route);
    }
    function visit(node) {
      checkCall(node);
      ts.forEachChild(node, visit);
    }
    visit(tree);
  }
  assert.ok(checked.size > 0);
  t.diagnostic(
    `${checked.size} static operations, ${
      dynamic
    } dynamic calls need scenario coverage`,
  );
});

test('GB commands use the acknowledged and rejected responses from the controller', () => {
  const path = '/api/v1/lab/client/platform/command';
  const command = (id) =>
    snapshot.response(`page:ProtocolLabGb28181:${id}`, 'POST', path);
  const rejected = command('reject');
  const accepted = command('retry');
  assert.equal(rejected.status, 409);
  assert.equal(rejected.body.code, 409);
  assert.equal(accepted.status, 202);
  assert.equal(accepted.body.code, 0);
  assert.equal(accepted.body.data.accepted, true);
  for (const row of [rejected, accepted])
    assert.equal(row.apifox.replayOnly, undefined);
  for (const id of [17_900_063, 17_900_064])
    assert.equal(snapshot.mocks.find((m) => m.id === id).replayOnly, 'history');
});

test('fault injection remains replayable but cannot validate the backend', () => {
  const historical = snapshot.response(
    'page:Analytics:failed',
    'GET',
    '/business-settings/startup-analysis',
  );
  assert.equal(historical.status, 503);
  assert.equal(historical.apifox.replayOnly, 'history');
  const item = snapshot.response(
    'page:Analytics:dashboardFailed',
    'GET',
    '/api/v1/monitoring/dashboard',
  );
  assert.equal(item.status, 503);
  assert.equal(item.apifox.replayOnly, undefined);
  const route = snapshot.response(
    'page:NationalDeviceMap:loaded',
    'GET',
    '/api/v1/device-map',
  );
  assert.equal(route.apifox.replayOnly, undefined);
  assert.ok(route.body.data.devices.length > 0);
  for (const pin of route.body.data.devices) {
    assert.equal(typeof pin.startupExample, 'boolean');
    assert.ok(pin.protocol);
  }
});

test('active pages have a formal response for every endpoint and no historical successes', () => {
  const { targets } = cloudPlan();
  const formal = new Set();
  const active = new Set();
  for (const [key, { method, path }] of targets) {
    if (
      /\/(?:synthetic-vision|vision|vision-evidence|tianyan)(?:\/|$)/.test(path)
    )
      continue;
    const entry = snapshot.response(key, method, path);
    const route = `${method} ${path}`;
    active.add(route);
    if (!entry.apifox.replayOnly) formal.add(route);
    else if (entry.apifox.replayOnly === 'history') {
      assert.ok(entry.status >= 400 || entry.body?.code > 0, key);
    }
  }
  assert.ok(active.size > 0);
  assert.deepEqual(formal, active);
});

test('undeclared responses cannot be promoted from replay to the contract', () => {
  const id = snapshot.bindings['page:StartupSamples:failed'];
  const original = snapshot.mocks.find((m) => m.id === id);
  assert.equal(original.replayOnly, 'history');
  const promoted = { ...original, replayOnly: undefined };
  assert.throws(
    () => checkMockStatuses(spec, endpoints, [promoted]),
    /Undeclared HTTP status/,
  );
});

test('complete pages are separate from partial backend projections', () => {
  const projection = snapshot.response(
    'pair:role:list',
    'GET',
    '/system/role/list',
  );
  assert.equal(projection.apifox.replayOnly, 'projection');
  const list = snapshot.response(
    'preview:468952829',
    'GET',
    '/system/role/list',
  );
  assert.equal(list.apifox.replayOnly, undefined);
  assert.equal(list.body.data.total, list.body.data.items.length);
  const filtered = snapshot.response(
    'filtered:role:list',
    'GET',
    '/system/role/list',
  );
  assert.equal(filtered.body.data.total, 1);
  assert.deepEqual(filtered.body.data.items, projection.body.data.items);
});

function checkFields(value, schema, path) {
  const model = schema.$ref
    ? spec.definitions[schema.$ref.split('/').at(-1)]
    : schema;
  assert.ok(model, path);
  if (value === null) {
    assert.ok(!model.type || model.nullable, path);
    return;
  }
  if (model.type === 'array') assert.ok(Array.isArray(value), path);
  else if (model.type === 'integer') assert.ok(Number.isInteger(value), path);
  else if (model.type) {
    assert.ok(!Array.isArray(value), path);
    assert.equal(typeof value, model.type, path);
  }
  if (model.enum) assert.ok(model.enum.includes(value), path);
  if (Array.isArray(value) && model.items)
    for (const row of value) checkFields(row, model.items, `${path}[]`);
  if (typeof value === 'object' && !Array.isArray(value)) {
    for (const key of model.required ?? [])
      assert.ok(Object.hasOwn(value, key), `${path}.${key}`);
    for (const [key, child] of Object.entries(model.properties ?? {}))
      if (Object.hasOwn(value, key))
        checkFields(value[key], child, `${path}.${key}`);
  }
}

test('vision pipeline operations have formal examples for every declared status', () => {
  const operations = endpoints.filter(({ path }) =>
    path.startsWith('/api/v1/vision/pipeline-'),
  );
  assert.equal(operations.length, 11);
  for (const { id, path } of operations) {
    const { auth, responses } = spec.operations[id];
    assert.equal(auth, 'bearer', path);
    const statuses = new Set();
    for (const mock of snapshot.mocks.filter((m) => m.apiDetailId === id)) {
      if (mock.replayOnly) continue;
      const { code, bodyType, bodyData } = mock.response;
      const declared = responses.find((r) => r.code === code);
      assert.ok(declared, `Unexpected HTTP ${code} for ${path}`);
      statuses.add(code);
      if (path.endsWith('/original') && code === 200) {
        assert.equal(declared.contentType, 'binary');
        assert.equal(bodyType, 'raw');
        assert.ok(bodyData.startsWith('/9j/'), 'Missing JPEG signature');
        continue;
      }
      assert.equal(bodyType, 'json', path);
      const body = JSON.parse(bodyData);
      checkFields(body, declared.schema, `Mock ${mock.id}`);
      assert.equal(body.code, code === 200 ? 0 : code, path);
      if (code !== 200) assert.ok(!Object.hasOwn(body, 'data'), path);
    }
    assert.deepEqual(statuses, new Set(responses.map((r) => r.code)), path);
    for (const code of [200, 401, 403, 503])
      assert.ok(statuses.has(code), path);
  }
});

test('formal JSON responses satisfy declared fields, types, enums and nullability', (t) => {
  const active = new Set(
    Object.entries(snapshot.bindings)
      .filter(
        ([key]) =>
          !/^(?:page:(?:SyntheticFaceRoute|Vision\w+|TianyanWorkbench)|legacy:vision-tasks-smoke):/.test(
            key,
          ),
      )
      .map(([, id]) => id),
  );
  const byId = new Map(endpoints.map((e) => [e.id, e]));
  let checked = 0;
  for (const { id, apiDetailId, response, replayOnly } of snapshot.mocks) {
    if (!active.has(id) || replayOnly || response.bodyType !== 'json') continue;
    if (
      /\/(?:synthetic-vision|vision|vision-evidence|tianyan)(?:\/|$)/.test(
        byId.get(apiDetailId).path,
      )
    )
      continue;
    const { responses } = spec.operations[apiDetailId];
    const { schema: model } = responses.find((r) => r.code === response.code);
    checkFields(JSON.parse(response.bodyData), model, `Mock ${id}`);
    checked++;
  }
  assert.ok(checked > 0);
  t.diagnostic(`${checked} formal JSON responses`);
});

test('successful component and preview bindings use complete contract responses', () => {
  const mocks = new Map(snapshot.mocks.map((m) => [m.id, m]));
  const routes = new Map(endpoints.map((e) => [e.id, e.path]));
  for (const [key, id] of Object.entries(snapshot.bindings)) {
    if (!/^(?:component|preview|sample):/.test(key)) continue;
    const { apiDetailId, response, replayOnly } = mocks.get(id);
    if (
      /\/(?:synthetic-vision|vision|vision-evidence|tianyan)(?:\/|$)/.test(
        routes.get(apiDetailId),
      )
    )
      continue;
    if (!replayOnly || response.code >= 400) continue;
    assert.ok(
      response.bodyType === 'json' && JSON.parse(response.bodyData).code > 0,
      key,
    );
  }
});
