import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
// oxlint-disable-next-line vitest/no-import-node-test
import test from 'node:test';

import { validate } from '../apps/web-antd/tests/e2e/apifox-cloud.mjs';
import {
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
        !['requestClient', 'baseRequestClient'].includes(client.text)
      )
        return;
      if (!['get', 'post', 'put', 'delete', 'patch'].includes(name.text))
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
