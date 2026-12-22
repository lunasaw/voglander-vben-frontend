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
  const item = snapshot.response(
    'page:Analytics:failed',
    'GET',
    '/business-settings/startup-analysis',
  );
  assert.equal(item.status, 503);
  assert.equal(item.apifox.replayOnly, 'history');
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
  const id = snapshot.bindings['page:Analytics:failed'];
  const original = snapshot.mocks.find((m) => m.id === id);
  assert.equal(original.replayOnly, 'history');
  const promoted = { ...original, replayOnly: undefined };
  assert.throws(
    () => checkMockStatuses(spec, endpoints, [promoted]),
    /Undeclared HTTP status/,
  );
});
