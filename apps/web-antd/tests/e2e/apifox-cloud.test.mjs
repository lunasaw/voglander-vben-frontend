import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
// oxlint-disable-next-line vitest/no-import-node-test -- Run these checks with node --test.
import test from 'node:test';

import { cloudPlan } from './apifox-cloud-plan.mjs';
import {
  canonical,
  checkHit,
  fetchProjection,
  project,
  requests,
  validate,
} from './apifox-cloud.mjs';

const text = readFileSync(
  new URL('apifox-cloud-index.json', import.meta.url),
  'utf8',
);
const index = JSON.parse(text);
const plan = cloudPlan();
const operations = requests(plan, index);
const body = ({ bodyType, bodyData }) =>
  bodyType === 'raw' ? bodyData : canonical(bodyData);

test('all active page and bootstrap rules have selectors and only their frozen references are published', () => {
  validate(index, plan.snapshot);
  assert.deepEqual(Object.keys(index), ['exportSha256', 'selectors']);
  assert.doesNotMatch(
    text,
    /bodyData|accessToken|username|password|authorization/i,
  );
  const active = new Set(
    [...plan.targets.keys()].map((key) => plan.snapshot.bindings[key]),
  );
  assert.deepEqual(new Set(operations.map((op) => op.rule.id)), active);
  assert.ok(operations.every(({ path }) => !path.includes('{')));
  assert.ok(
    operations.every(
      ({ rule }) =>
        rule.response.bodyType === 'json' || rule.response.bodyType === 'raw',
    ),
  );
  assert.throws(() => cloudPlan('UnknownPage'));
});

test('one page downloads only its selected operations and needs every body', () => {
  const single = cloudPlan('SystemDept');
  const ops = requests(single, index);
  assert.ok(ops.length < operations.length);
  const bodies = new Map(ops.map(({ rule }) => [rule.id, body(rule.response)]));
  const result = JSON.parse(project(single, bodies));
  assert.deepEqual(
    new Set(Object.keys(result.bindings)),
    new Set(single.targets.keys()),
  );
  assert.equal(result.mocks.length, ops.length);
  assert.equal(
    result.endpoints.length,
    new Set(ops.map(({ rule }) => rule.apiDetailId)).size,
  );
  bodies.delete(ops[0].rule.id);
  assert.throws(() => project(single, bodies));
});

test('reject mismatched freezes, missing and ambiguous selector mappings', () => {
  const [first, second] = Object.keys(index.selectors);
  for (const change of [
    (x) => {
      x.exportSha256 = '';
    },
    (x) => {
      Reflect.deleteProperty(x.selectors, first);
    },
    (x) => {
      x.selectors[first] = x.selectors[second];
    },
    (x) => {
      x.selectors[first] = '';
    },
  ]) {
    const copy = structuredClone(index);
    change(copy);
    assert.throws(() => validate(copy, plan.snapshot));
  }
});

test('use concrete operations and only the corresponding synthetic login conditions', () => {
  const logins = operations.filter((o) => o.path === '/auth/login');
  assert.ok(logins.every((o) => o.body && o.method === 'POST'));
  assert.ok(new Set(logins.map((o) => o.body)).size >= 3);
  assert.ok(
    operations
      .filter((o) => o.path !== '/auth/login')
      .every((o) => o.body === undefined),
  );
  const onvif = operations.filter((o) =>
    o.path.startsWith('/api/v1/onvif/devices/alpha'),
  );
  assert.deepEqual(
    new Set(onvif.map((o) => o.method)),
    new Set(['GET', 'POST', 'PUT']),
  );
  const [key, target] = plan.targets.entries().next().value;
  for (const path of [
    '//invalid',
    '/path/../invalid',
    '/path?unknown',
    '/path#unknown',
  ]) {
    const targets = new Map([[key, { ...target, path }]]);
    assert.throws(
      () => requests({ ...plan, targets }, index),
      /Invalid cloud path/,
    );
  }
});

test('JSON comparison ignores object key order, not array order or duplicate keys', () => {
  const original = canonical(text);
  assert.equal(
    canonical(
      JSON.stringify(Object.fromEntries(Object.entries(index).toReversed())),
    ),
    original,
  );
  const keys = Object.keys(index.selectors);
  assert.notEqual(
    canonical(JSON.stringify(keys)),
    canonical(JSON.stringify(keys.toReversed())),
  );
  assert.throws(
    () => canonical(text.replace('{', '{"selectors":null,')),
    /Duplicate/,
  );
});

test('verify exact status, media type and body, rejecting defaults even on HTTP 200', () => {
  const rawRule = plan.snapshot.mocks.find(
    (rule) => rule.response.bodyType === 'raw',
  );
  assert.ok(rawRule);
  const control = { status: 0, data: '' };
  for (const { rule } of [...operations, { rule: rawRule }]) {
    const response = rule.response;
    const result = {
      status: response.code,
      type: response.headers[0].value,
      data: body(response),
    };
    checkHit(rule, result, control);
    assert.throws(() =>
      checkHit(rule, { ...result, status: response.code + 1 }, control),
    );
    assert.throws(() => checkHit(rule, { ...result, type: '' }, control));
    assert.throws(() => checkHit(rule, { ...result, data: '' }, control));
    assert.throws(() => checkHit(rule, result, result), /Ambiguous default/);
    if (rule === rawRule)
      assert.throws(() =>
        checkHit(
          rule,
          { ...result, data: `${result.data.trimEnd()}\n\n\n` },
          control,
        ),
      );
  }
});

test('an unmatched non-JSON default cannot replace an expected error response', async (t) => {
  const failure = operations.find(({ rule }) => rule.response.code === 503);
  const stream = plan.snapshot.mocks.find(
    (rule) => rule.response.bodyType === 'raw',
  );
  assert.ok(failure && stream);
  const [key, target] = [...plan.targets].find(
    ([k]) => plan.snapshot.bindings[k] === failure.rule.id,
  );
  const single = { ...plan, targets: new Map([[key, target]]) };
  const calls = [];
  const expected = failure.rule.response;
  t.mock.method(globalThis, 'fetch', (url, options) => {
    const scenario = options.headers['X-Voglander-Scenario'];
    calls.push(scenario);
    assert.equal(options.redirect, 'error');
    assert.equal(options.method, failure.method);
    assert.equal(new URL(url).origin, 'https://m1.apifoxmock.com');
    // Reuse existing frozen bytes as a malformed default labelled JSON.
    const response = scenario === failure.scenario ? expected : stream.response;
    return new Response(response.bodyData, {
      status: response.code,
      headers: { 'content-type': expected.headers[0].value },
    });
  });
  const result = JSON.parse(await fetchProjection(single, index));
  assert.deepEqual(calls, ['__unmatched__', failure.scenario]);
  assert.equal(result.mocks.length, 1);
  assert.equal(result.mocks[0].response.code, expected.code);
  assert.ok(result.mocks[0].response.bodyData === body(expected));
});
