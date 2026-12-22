// Build the private handoff from the native export. Native mocks have no IDs.
// Join against the CLI inventory by endpoint AND name, never by array offset.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { loadBundledApifox } from '../apps/web-antd/tests/e2e/apifox.mjs';
import { digest, parseInput } from '../apps/web-antd/tests/e2e/page-suite.mjs';

const modules = new Set([5_669_278, 7_957_716]); // Voglander and its existing ZLM definitions
const read = (path) => parseInput(readFileSync(path), 'private Apifox input');
const byId = (a, b) => a.id - b.id;

function* leaves(items, key) {
  for (const item of items) {
    if (item[key]) yield item;
    else yield* leaves(item.items, key);
  }
}

// Keep the structural schema, including names that happen to be schema keywords.
// Never publish example values, request data, processors or variable bindings.
const keywords = new Set([
  '$ref',
  'additionalProperties',
  'allOf',
  'anyOf',
  'const',
  'default',
  'enum',
  'exclusiveMaximum',
  'exclusiveMinimum',
  'format',
  'items',
  'maximum',
  'maxItems',
  'maxLength',
  'maxProperties',
  'minimum',
  'minItems',
  'minLength',
  'minProperties',
  'multipleOf',
  'not',
  'nullable',
  'oneOf',
  'pattern',
  'properties',
  'readOnly',
  'required',
  'type',
  'uniqueItems',
  'writeOnly',
]);

export function schema(value) {
  if (Array.isArray(value)) return value.map((item) => schema(item));
  if (!value || typeof value !== 'object') return value;
  const result = {};
  for (const [key, v] of Object.entries(value)) {
    if (!keywords.has(key)) continue;
    if (key === 'properties') {
      result[key] = Object.fromEntries(
        Object.entries(v).map(([name, s]) => [name, schema(s)]),
      );
    } else if (['const', 'default', 'enum'].includes(key)) {
      result[key] = v;
    } else result[key] = schema(v);
  }
  return result;
}

function parameters(rows = []) {
  return rows.map(({ name, required, type, schema: s }) => ({
    name,
    required,
    type,
    schema: schema(s),
  }));
}

// These #287 steps compare a subset of rows against pre-existing system data.
// Their total is asserted separately by the scenario and cannot be replayed as a page.
const partialPages = new Set([
  17_900_694, 17_900_696, 17_900_698, 17_900_700, 17_900_702, 17_900_704,
  17_900_706, 17_900_860, 17_900_861, 17_900_862, 17_900_863, 17_900_864,
  17_900_971, 17_900_972, 17_900_973, 17_900_974, 17_900_975, 17_900_976,
  17_900_977, 17_900_979, 17_901_037,
]);

// Preserve Apifox provenance without publishing names, conditions or scripts.
// Negative UI fixtures and unavailable media placeholders are never backend evidence.
function replayKind(id, name, status, path) {
  if (partialPages.has(id)) return 'projection';
  if (
    /\/(?:synthetic-vision|vision|vision-evidence|tianyan)(?:\/|$)/.test(
      path,
    ) ||
    /(?:page|component):(?:SyntheticFaceRoute|TianyanWorkbench|Vision\w+):/.test(
      name,
    )
  )
    return undefined;
  if (name.includes(' · 历史差异 · ')) return 'history';
  if (/ · (?:前端防御|前端容错|容错注入)/u.test(name)) return 'fault';
  if (name.startsWith('FE 离线 · 脚本回放 · ')) return 'legacy';
  if (status === 503 && name.startsWith('FE 离线 · 手动预览 · '))
    return 'preview';
  return undefined;
}

function describe(api) {
  const { type, required, jsonSchema, parameters: parts } = api.requestBody;
  return {
    moduleId: api.moduleId,
    status: api.status,
    auth: api.auth?.type,
    parameters: Object.fromEntries(
      Object.entries(api.parameters).map(([where, rows]) => [
        where,
        parameters(rows),
      ]),
    ),
    requestBody: {
      type,
      required,
      schema: schema(jsonSchema),
      parameters: parameters(parts),
    },
    responses: api.responses.map(
      ({ code, contentType, mediaType, headers, jsonSchema, itemSchema }) => ({
        code,
        contentType,
        mediaType,
        headers: parameters(headers),
        schema: schema(jsonSchema),
        itemSchema: schema(itemSchema),
      }),
    ),
  };
}

export function freeze(project, inventory, prior, selections = {}) {
  assert.ok(inventory.success && inventory.context.projectId === 6_629_203);
  assert.equal(inventory.meta.total, inventory.data.length);
  const lookup = new Map(
    inventory.data.map((m) => [`${m.apiDetailId}:${m.name}`, m.id]),
  );
  assert.equal(
    lookup.size,
    inventory.data.length,
    'Ambiguous Apifox Mock names',
  );
  const { projectId, branchId } = prior.source;
  assert.deepEqual(
    new Set(
      project.apiCollection
        .filter((g) => modules.has(g.moduleId))
        .map((g) => g.moduleId),
    ),
    modules,
  );
  const definitions = {};
  const operations = {};
  const endpoints = [];
  const mocks = [];
  for (const group of project.schemaCollection.filter((g) =>
    modules.has(g.moduleId),
  )) {
    for (const row of leaves(group.items, 'schema')) {
      assert.match(row.id, /^#\/definitions\/\d+$/);
      const id = row.id.split('/').at(-1);
      assert.ok(!Object.hasOwn(definitions, id));
      definitions[id] = schema(row.schema.jsonSchema);
    }
  }
  for (const group of project.apiCollection.filter((g) =>
    modules.has(g.moduleId),
  )) {
    for (const { api } of leaves(group.items, 'api')) {
      const id = Number(api.id);
      assert.equal(api.moduleId, group.moduleId);
      assert.ok(!Object.hasOwn(operations, id));
      operations[id] = describe(api);
      endpoints.push({
        id,
        method: api.method,
        path: api.path,
        parameters: { path: parameters(api.parameters.path) },
      });
      for (const { name, conditions, response, ipCondition } of api.mocks) {
        const mockId = lookup.get(`${id}:${name}`);
        assert.ok(
          Number.isSafeInteger(mockId),
          `Missing Apifox Mock ID on ${id}`,
        );
        mocks.push({
          id: mockId,
          replayOnly: replayKind(mockId, name, response.code, api.path),
          apiDetailId: id,
          conditions,
          response,
          ipCondition,
        });
      }
    }
  }
  endpoints.sort(byId);
  mocks.sort(byId);
  const rules = new Map(mocks.map((m) => [m.id, m]));
  assert.equal(rules.size, mocks.length);
  assert.ok(
    inventory.data.every((m) => !operations[m.apiDetailId] || rules.has(m.id)),
    'Native export and Mock inventory differ',
  );
  for (const op of prior.endpoints) {
    assert.ok(operations[op.id], `Missing previous endpoint ${op.id}`);
  }
  // Selections contain IDs only. Preview defaults must be chosen explicitly.
  const bindings = { ...prior.bindings };
  for (const [key, id] of Object.entries(selections)) {
    const original = bindings[key];
    if (original !== undefined && original !== id) {
      const next = rules.get(id);
      assert.ok(next && !next.replayOnly, `Not a contract response for ${key}`);
      assert.equal(next.apiDetailId, rules.get(original)?.apiDetailId, key);
      // Retain each original binding for explicit historical reproduction.
      bindings[`history:${original}:${key}`] = original;
    }
    bindings[key] = id;
  }
  // Superseded preview and synthetic media responses stay available for replay.
  for (const [key, id] of Object.entries(bindings)) {
    if (/^history:\d+:(?:preview|sample):/.test(key)) {
      const rule = rules.get(id);
      assert.ok(rule && key.startsWith(`history:${id}:`));
      if (!rule.replayOnly) rule.replayOnly = 'history';
    }
  }
  const routes = [...prior.preview.routes];
  const existing = new Set(routes.map((r) => r.id));
  for (const { id, method, path } of endpoints) {
    const key = `preview:${id}`;
    if (existing.has(id) || !Object.hasOwn(bindings, key)) continue;
    assert.equal(rules.get(bindings[key])?.apiDetailId, id, key);
    routes.push({ method: method.toUpperCase(), path, id, key });
  }
  for (const [key, id] of Object.entries(bindings)) {
    assert.ok(rules.has(id), `Missing selected Mock for ${key}`);
    if (key.startsWith('preview:'))
      assert.equal(key, `preview:${rules.get(id).apiDetailId}`);
  }
  const bound = new Set(Object.values(bindings));
  for (const { id } of mocks) {
    if (!bound.has(id)) bindings[`mock:${id}`] = id;
  }
  const preview = { ...prior.preview, routes };
  const data = {
    projectId,
    branchId,
    endpoints,
    mocks,
    bindings,
    preview,
    spec: { definitions, operations },
  };
  return { version: versionOf(data), ...data };
}

export function versionOf(data) {
  return `vog-shared-${digest(JSON.stringify(data)).slice(0, 16)}`;
}

if (resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [project, inventory, output, selections] = process.argv.slice(2);
  assert.ok(
    output,
    'Usage: freeze-apifox.mjs project.json mocks.json review.json [bindings.json]',
  );
  const data = freeze(
    read(project),
    read(inventory),
    loadBundledApifox(),
    selections ? read(selections) : {},
  );
  const bytes = `${JSON.stringify(data)}\n`;
  writeFileSync(output, bytes, { flag: 'wx', mode: 0o600 });
  console.log(
    data.version,
    data.endpoints.length,
    'operations,',
    data.mocks.length,
    'Mocks, review SHA-256',
    digest(bytes),
  );
}
