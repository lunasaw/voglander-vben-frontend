import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import process from 'node:process';

import { digest, parseInput } from './page-suite.mjs';
import { indexRequestCases, indexScenarioSteps } from './request-cases.mjs';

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

// Promotions are an opt-in projection over a frozen export. Do not mutate
// legacy bindings, fall back to a similarly named rule, or follow chains.
export function validatePromotions(bindings, promotions, rules) {
  assert.ok(
    promotions &&
      typeof promotions === 'object' &&
      !Array.isArray(promotions) &&
      Object.keys(promotions).length > 0,
    'Missing Apifox promotions',
  );
  for (const [from, to] of Object.entries(promotions)) {
    assert.ok(
      typeof to === 'string' &&
        Object.hasOwn(bindings, from) &&
        Object.hasOwn(bindings, to),
      `Unknown Apifox promotion ${from}`,
    );
    assert.ok(
      !Object.hasOwn(promotions, to) && bindings[from] !== bindings[to],
      `Chained or self promotion ${from}`,
    );
    assert.equal(
      rules.get(bindings[from]).apiDetailId,
      rules.get(bindings[to]).apiDetailId,
      `Promotion changed operation ${from}`,
    );
  }
}

export function loadApifox(
  file = process.env.VOG_APIFOX_CONTRACT,
  expected = process.env.VOG_APIFOX_SHA256,
  { promote = false } = {},
) {
  assert.ok(file, 'Set VOG_APIFOX_CONTRACT to the frozen Voglander export');
  const bytes = readFileSync(file);
  const sha256 = digest(bytes);
  if (expected !== undefined)
    assert.equal(sha256, expected, 'Apifox SHA-256 mismatch');
  const {
    projectId,
    branchId,
    version,
    bindings,
    endpoints,
    schemas,
    mocks,
    preview,
    promotions,
    requestCases = [],
    pairedScenarios = [],
  } = parseInput(bytes, 'Apifox export');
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
  const cases = indexRequestCases(requestCases, bindings, rules);
  const steps = indexScenarioSteps(pairedScenarios, bindings, rules);
  if (promote) {
    assert.equal(expected, sha256, 'Set VOG_APIFOX_SHA256 for promotions');
    validatePromotions(bindings, promotions, rules);
  }
  function response(originalKey, method, path) {
    const mapped = promote && Object.hasOwn(promotions, originalKey);
    const key = mapped ? promotions[originalKey] : originalKey;
    assert.ok(Object.hasOwn(bindings, key), `Missing Apifox binding ${key}`);
    const mockId = bindings[key];
    const { apiDetailId, response: r } = rules.get(mockId);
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
    const apifox = {
      key,
      mockId,
      apiDetailId,
      ...(mapped && { originalKey, originalMockId: bindings[originalKey] }),
    };
    const meta = {
      status: r.code,
      contentType,
      apifox,
      ...(steps.has(mockId) && { scenarioSteps: steps.get(mockId) }),
      ...(cases.has(key) && { requestCases: cases.get(key) }),
    };
    if (r.bodyType === 'raw') return { ...meta, text: r.bodyData };
    assert.equal(r.bodyType, 'json', `Unsupported Apifox body ${key}`);
    return { ...meta, body: parseInput(r.bodyData, key) };
  }
  return {
    source: {
      projectId,
      branchId,
      version,
      sha256,
      ...(promote && { promotions }),
    },
    response,
    preview,
    endpoints,
    schemas,
    mocks,
    bindings,
    requestCases,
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
    const key = `page:${page}:${id}`;
    const record = snapshot.response(key, item.method, item.path.slice(4));
    assert.ok(
      Object.hasOwn(record, event ? 'text' : 'body'),
      `Wrong body type ${key}`,
    );
    responses[id] = { ...item, ...record };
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
