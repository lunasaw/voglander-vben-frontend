import assert from 'node:assert/strict';
// oxlint-disable-next-line vitest/no-import-node-test -- This suite runs with node --test.
import { test } from 'node:test';

import { digest } from '../page-suite.mjs';
import {
  origin,
  responseBytes,
  verifyPath,
  verifyRequest,
  verifyResult,
  verifyType,
} from './check.mjs';
import { catalog, promoted, snapshot } from './input.mjs';

await test('contract identity is mandatory and the registry is bijective', () => {
  assert.throws(() => snapshot('0'.repeat(64)), /SHA-256/);
  assert.throws(() => snapshot(''), /SHA-256/);
  const source = snapshot();
  const rows = catalog(source).filter((row) => !row.caseId);
  assert.equal(rows.length, source.preview.routes.length);
  assert.equal(new Set(rows.map((row) => row.id)).size, rows.length);
  const repeated = [source.preview.routes[0], ...source.preview.routes];
  assert.throws(
    () => catalog({ ...source, preview: { routes: repeated } }),
    /duplicate/i,
  );
  assert.throws(
    () => catalog({ ...source, preview: { routes: repeated.slice(2) } }),
    /missing/i,
  );
});

await test('origin, verb, concrete route and template suffixes must all agree', () => {
  const entries = catalog(snapshot());
  const row = entries.find((r) => r.path.endsWith(':pause'));
  const address = `${origin}/api${row.input.pathname}`;
  assert.deepEqual(verifyPath(row, row.method, address), []);
  assert.ok(verifyPath(row, 'GET', address).includes('method'));
  assert.ok(
    verifyPath(
      row,
      row.method,
      address.replace(origin, 'https://example.invalid'),
    ).includes('origin'),
  );
  assert.ok(
    verifyPath(row, row.method, address.replace(':pause', ':resume')).includes(
      'path',
    ),
  );
  assert.ok(
    verifyPath(row, row.method, address.replace(':pause', '/x:pause')).includes(
      'path',
    ),
  );
});

await test('wrong response types, successful envelopes returned intact and swallowed failures are rejected', () => {
  const entries = catalog(snapshot());
  const row = entries.find((r) => r.id === 468_952_853);
  assert.deepEqual(verifyResult(row, { value: row.response.body.data }), []);
  assert.ok(verifyResult(row, { value: row.response.body }).length);
  assert.ok(verifyType(row.response.body, { type: 'array' }).length);
  const denied = entries.find((r) => r.response.status === 503);
  assert.ok(verifyResult(denied, { value: undefined }).length);
});
await test('case IDs stay distinct across repeated endpoints and cannot select a different Mock', () => {
  const source = snapshot();
  const rows = catalog(source).filter((row) => row.caseId);
  const cases = source.requestCases.filter((sample) =>
    source.preview.routes.some((row) => row.id === sample.endpointId),
  );
  assert.equal(rows.length, cases.length);
  assert.deepEqual(
    rows.map((row) => row.caseId),
    cases.map((item) => item.id),
  );
  const [first, second] = cases;
  assert.ok(first && second && first.mockId !== second.mockId);
  assert.throws(
    () => catalog({ ...source, requestCases: [first, first] }),
    /Duplicate request case/,
  );
  assert.throws(
    () =>
      catalog({
        ...source,
        requestCases: [{ ...first, mockId: second.mockId }],
      }),
    /Wrong request case binding/,
  );
  const media = rows.filter((row) => row.response.sha256);
  assert.ok(media.length > 0);
  for (const row of media)
    assert.equal(digest(responseBytes(row)), row.response.sha256);
});

await test('candidate selection preserves the original preview and validates operation identity', () => {
  const source = snapshot();
  const original = catalog(source);
  const candidates = promoted(source, original);
  const changed = candidates.find(
    (row) => row.promotedFrom && row.key !== row.promotedFrom,
  );
  assert.ok(changed);
  const before = original.find((row) => row.id === changed.id && !row.caseId);
  assert.equal(before.response.apifox.mockId, source.bindings[before.key]);
  assert.equal(
    changed.response.apifox.mockId,
    source.bindings[source.promotions[changed.promotedFrom]],
  );
  const other = candidates.find(
    (row) => row.id !== changed.id && row.method !== changed.method,
  );
  const promotions = {
    ...source.promotions,
    [changed.promotedFrom]: other.key,
  };
  assert.throws(
    () => promoted({ ...source, promotions }, original),
    /method mismatch/,
  );
});

await test('request constraints reject lost query, body and credentials', () => {
  const row = catalog(snapshot()).find(
    (item) =>
      item.caseId && item.input.key && item.endpoint.requestBody.required,
  );
  assert.ok(row);
  const request = {
    method: () => row.method,
    url: () => `${origin}/api${row.input.pathname}`,
    headers: () => Object.create(null),
    postDataBuffer: () => null,
  };
  const { issues } = verifyRequest(row, request);
  assert.ok(issues.includes('body:missing'));
  assert.ok(issues.includes('Idempotency-Key:changed'));
  const query = catalog(snapshot()).find(
    (item) => item.caseId && Object.keys(item.input.query).length > 0,
  );
  const changed = verifyRequest(query, {
    ...request,
    method: () => query.method,
    url: () => `${origin}/api${query.input.pathname}`,
  });
  assert.ok(changed.issues.some((issue) => issue.startsWith('query.')));
});

await test('the runner resolves schema references and never leaves password placeholders in client input', () => {
  const source = snapshot();
  const entries = catalog(source);
  const ref = source.endpoints.find(
    (endpoint) =>
      endpoint.requestBody.jsonSchema?.$ref &&
      entries.some((row) => row.id === endpoint.id),
  );
  assert.ok(ref);
  const typed = entries.find((row) => row.id === ref.id);
  assert.equal(typed.endpoint.requestBody.jsonSchema.$ref, undefined);
  const injected = entries.filter((row) => row.input.injected);
  assert.ok(injected.length > 0);
  for (const row of injected) {
    assert.ok(
      !/\{\{qa(?:Camera)?Password\}\}/.test(JSON.stringify(row.input.body)),
    );
  }
  const replay = entries.find(
    (row) => row.caseId && row.fn === 'visionEventTransport.replay',
  );
  assert.ok(replay);
  assert.ok(verifyResult(replay, { value: undefined }).includes('sse:frames'));
});

await test('every exported variable is sourced from a Mock field and used by a concrete request', () => {
  const source = snapshot();
  const rows = catalog(source);
  const names = new Set(rows.flatMap((row) => row.input.variables ?? []));
  assert.ok(source.requestVariables.length > 0);
  assert.ok(source.requestVariables.every((v) => names.has(v.name)));
  assert.equal(rows.filter((row) => row.input.symbolic).length, 0);
  const [first] = source.requestVariables;
  assert.throws(
    () => catalog({ ...source, requestVariables: [first, first] }),
    /Duplicate variable/,
  );
  assert.throws(
    () => catalog({ ...source, requestVariables: [{ ...first, mockId: -1 }] }),
    /Invalid variable source/,
  );
});
