import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import process from 'node:process';

import { digest, parseInput } from './page-suite.mjs';

function indexById(rows, label) {
  const map = new Map();
  for (const row of rows) {
    assert.ok(
      Number.isSafeInteger(row.id) && !map.has(row.id),
      `Invalid or duplicate ${label} ID`,
    );
    map.set(row.id, row);
  }
  return map;
}

// A binding selects one exact operation. A variable may have a literal suffix
// (e.g. /{evidenceId}:open), but cannot cross path segments or shadow a static operation.
function matchesPath(template, path) {
  const parts = template.split('/');
  const actual = path.split('/');
  return (
    parts.length === actual.length &&
    parts.every((part, i) => {
      const variable = part.match(/^\{[\w-]+\}(.*)$/);
      return variable
        ? actual[i].length > variable[1].length &&
            actual[i].endsWith(variable[1])
        : part === actual[i];
    })
  );
}

export function loadApifox(
  file = process.env.VOG_APIFOX_CONTRACT,
  expected = process.env.VOG_APIFOX_SHA256,
) {
  if (file === undefined) return loadBundledApifox(undefined, expected);
  assert.ok(file, 'VOG_APIFOX_CONTRACT must name a frozen Voglander export');
  return readSnapshot(file, expected);
}

export function loadBundledApifox(
  directory = new URL('apifox/', import.meta.url),
  expected,
) {
  const lock = parseInput(
    readFileSync(new URL('lock.json', directory)),
    'Apifox lock',
  );
  assert.ok(lock && typeof lock === 'object', 'Missing Apifox lock');
  return readSnapshot(new URL('contract.json', directory), expected, lock);
}

export function checkSpec(spec, endpoints) {
  const { definitions, operations } = spec;
  assert.ok(
    Object.keys(definitions).length,
    'Missing shared schema definitions',
  );
  assert.equal(Object.keys(operations).length, endpoints.length);
  const routes = new Set();
  for (const { id, method, path } of endpoints) {
    const op = operations[id];
    assert.ok(
      op?.requestBody && op.parameters && op.responses.length > 0,
      `Missing schema for endpoint ${id}`,
    );
    const route = `${method.toUpperCase()} ${path}`;
    assert.ok(!routes.has(route), `Duplicate operation ${route}`);
    routes.add(route);
  }
  function visit(item) {
    if (!item || typeof item !== 'object') return;
    if (typeof item.$ref === 'string') {
      const match = item.$ref.match(/^#\/definitions\/(\d+)$/);
      assert.ok(
        match && Object.hasOwn(definitions, match[1]),
        'Unresolved shared schema reference',
      );
    }
    for (const value of Object.values(item)) visit(value);
  }
  visit(spec);
}

export function checkMockStatuses(spec, endpoints, mocks) {
  const operations = indexById(endpoints, 'endpoint');
  for (const { id, apiDetailId, response, replayOnly } of mocks) {
    const op = operations.get(apiDetailId);
    assert.ok(op, `Unknown endpoint for Mock ${id}`);
    if (replayOnly !== undefined) {
      assert.ok(
        ['fault', 'history', 'legacy', 'preview', 'projection'].includes(
          replayOnly,
        ),
        `Unknown replay category for Mock ${id}`,
      );
      continue;
    }
    if (
      /\/(?:synthetic-vision|vision|vision-evidence|tianyan)(?:\/|$)/.test(
        op.path,
      )
    )
      continue;
    assert.ok(
      spec.operations[apiDetailId].responses.some(
        (r) => r.code === response.code,
      ),
      `Undeclared HTTP status for Mock ${id} on ${op.method} ${op.path}`,
    );
  }
}

function readSnapshot(file, expected, lock) {
  const bytes = readFileSync(file);
  const sha256 = digest(bytes);
  if (lock) assert.equal(sha256, lock.sha256, 'Apifox lock SHA-256 mismatch');
  if (expected !== undefined)
    assert.equal(sha256, expected, 'Apifox SHA-256 mismatch');
  const {
    projectId,
    branchId,
    version,
    bindings,
    endpoints,
    mocks,
    preview,
    exportSha256,
    spec,
  } = parseInput(bytes, 'Apifox export');
  if (lock) {
    assert.match(
      exportSha256,
      /^[a-f0-9]{64}$/,
      'Invalid Apifox export SHA-256',
    );
    assert.deepEqual(
      lock,
      { projectId, branchId, version, exportSha256, sha256 },
      'Apifox lock metadata mismatch',
    );
  }
  assert.equal(projectId, 6_629_203);
  assert.equal(branchId, 6_336_767);
  assert.ok(
    typeof version === 'string' &&
      version &&
      bindings &&
      typeof bindings === 'object' &&
      !Array.isArray(bindings),
    'Expected versioned Apifox bindings',
  );
  // A cloud page projection only contains the selected replay rules.
  if (lock) {
    assert.match(version, /^vog-shared-[a-f0-9]{16}$/);
    checkSpec(spec, endpoints);
    checkMockStatuses(spec, endpoints, mocks);
    assert.equal(
      new Set(Object.values(bindings)).size,
      mocks.length,
      'Unbound shared Mock',
    );
  }
  const operations = indexById(endpoints, 'endpoint');
  const rules = indexById(mocks, 'Mock');
  const literal = new Set(
    endpoints.map(({ method, path }) => `${method.toUpperCase()} ${path}`),
  );
  for (const [key, id] of Object.entries(bindings)) {
    assert.ok(
      rules.has(id) && operations.has(rules.get(id).apiDetailId),
      `Missing Mock or endpoint for ${key}`,
    );
  }
  function response(key, method, path) {
    assert.ok(Object.hasOwn(bindings, key), `Missing Apifox binding ${key}`);
    const mockId = bindings[key];
    const { apiDetailId, response: r, replayOnly } = rules.get(mockId);
    const operation = operations.get(apiDetailId);
    assert.equal(
      operation.method.toUpperCase(),
      method,
      `Apifox method mismatch ${key}`,
    );
    assert.ok(
      operation.path === path ||
        (!literal.has(`${method} ${path}`) &&
          matchesPath(operation.path, path)),
      `Apifox path mismatch ${key}`,
    );
    assert.ok(
      Number.isInteger(r.code) &&
        r.code >= 200 &&
        r.code <= 599 &&
        typeof r.bodyData === 'string',
      `Invalid Apifox response ${key}`,
    );
    const contentType = r.headers?.find(
      (h) => h.key.toLowerCase() === 'content-type',
    )?.value;
    const apifox = { key, mockId };
    if (replayOnly) apifox.replayOnly = replayOnly;
    const meta = { status: r.code, contentType, apifox };
    if (r.bodyType === 'raw') return { ...meta, text: r.bodyData };
    assert.equal(r.bodyType, 'json', `Unsupported Apifox body ${key}`);
    return { ...meta, body: parseInput(r.bodyData, key) };
  }
  return {
    spec,
    source: {
      projectId,
      branchId,
      version,
      sha256,
      origin: lock ? 'bundled' : 'external',
      exportSha256: lock ? exportSha256 : sha256,
    },
    response,
    preview,
    endpoints,
    mocks,
    bindings,
  };
}

export function bindPage(snapshot, page, scenario, input) {
  const responses = {};
  const supplied = new Set();
  for (const id of new Set(scenario.responses)) {
    const item = input.responses[id];
    supplied.add(`${item.method} ${item.path}`);
    // Binary evidence, static SDK stubs and connection holds remain local.
    const event =
      item.contentType === 'text/event-stream' && /^data:/m.test(item.text);
    if (!Object.hasOwn(item, 'body') && !event) {
      responses[id] = item;
      continue;
    }
    assert.ok(item.path.startsWith('/api/'));
    // Cross-page visits must explicitly include the authorized Analytics page.
    if (item.pageBinding !== undefined) {
      assert.ok(
        (scenario.access
          ? scenario.entry === '/analytics' &&
            scenario.params?.dashboard === true
          : page === 'Workspace' || page === 'NotFound') &&
          id === 'dashboard' &&
          item.pageBinding === 'Analytics' &&
          scenario.extraPages?.includes(item.pageBinding),
        'Unregistered access page binding',
      );
    }
    const key = `page:${item.pageBinding ?? page}:${id}`;
    const record = snapshot.response(key, item.method, item.path.slice(4));
    assert.ok(
      Object.hasOwn(record, event ? 'text' : 'body'),
      `Wrong body type ${key}`,
    );
    responses[id] = { ...item, ...record };
    // #296: retain the old fixture as evidence, but validate the current
    // DeptReq on both attempts, including when replaying historical IDs.
    if (
      page === 'SystemDept' &&
      item.method === 'POST' &&
      item.request?.pid !== undefined
    ) {
      const { pid, ...rest } = item.request;
      const [parent] = responses.list.body.data;
      assert.equal(String(parent.id), String(pid));
      responses[id].request = { ...rest, parentId: String(parent.id) };
    }
  }
  const globalResponses = {};
  for (const request of [
    'POST /api/auth/login',
    'GET /api/user/info',
    'GET /api/auth/codes',
    'GET /api/system/menu/permissions',
  ]) {
    if (supplied.has(request)) continue;
    const [method, path] = request.split(' ');
    const key = `bootstrap:${page}:${scenario.id}:${request}`;
    const record = snapshot.response(key, method, path.slice(4));
    assert.ok(Object.hasOwn(record, 'body'), `Expected JSON ${key}`);
    globalResponses[request] = record;
  }
  return { contract: { ...input, responses }, globalResponses };
}

export function bindComponent(snapshot, component, input) {
  const cases = input.cases.map((entry) => {
    const request = entry.request ?? input.request;
    // An explicit page binding shares a frozen response, never a fallback.
    const key =
      input.pageBinding === undefined
        ? `component:${component}:${entry.id}`
        : `page:${input.pageBinding}:${entry.id}`;
    const response = snapshot.response(key, request.method, request.path);
    assert.ok(Object.hasOwn(response, 'body'), `Expected JSON ${key}`);
    return { ...entry, response };
  });
  return { ...input, cases };
}
