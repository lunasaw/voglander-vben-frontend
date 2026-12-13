import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
// oxlint-disable-next-line vitest/no-import-node-test -- Run these checks with node --test.
import test from 'node:test';

import { canonical, checkHit, project, validate } from './apifox-cloud.mjs';

const text = readFileSync(
  new URL('apifox-cloud-index.json', import.meta.url),
  'utf8',
);
const index = JSON.parse(text);

test('the SystemDept index contains only its frozen references and fingerprints', () => {
  validate(index);
  assert.match(index.sourceSha256, /^[a-f0-9]{64}$/);
  assert.match(index.projectionSha256, /^[a-f0-9]{64}$/);
  assert.doesNotMatch(
    text,
    /bodyData|accessToken|username|password|authorization/i,
  );
  assert.ok(
    Object.keys(index.bindings).every((k) =>
      /^(?:page|bootstrap):SystemDept:/.test(k),
    ),
  );
  assert.throws(() => project(index, new Map()), /JSON mismatch/);
});

test('reject drift in project, selection conditions and operation identity', () => {
  for (const change of [
    (x) => {
      x.branchId++;
    },
    (x) => {
      x.endpoints[0].path = '//invalid';
    },
    (x) => {
      x.endpoints[1].method = 'delete';
    },
    (x) => {
      x.rules.pop();
    },
    (x) => {
      x.rules[0].scenario = x.rules[1].scenario;
    },
    (x) => {
      delete x.rules[0].scenario;
    },
    (x) => {
      delete x.rules.find((r) => r.requestSha256).requestSha256;
    },
  ]) {
    const copy = structuredClone(index);
    change(copy);
    assert.throws(() => validate(copy));
  }
});

test('JSON fingerprints preserve array order and reject duplicate keys', () => {
  const original = canonical(text);
  assert.equal(
    canonical(
      JSON.stringify(Object.fromEntries(Object.entries(index).toReversed())),
    ),
    original,
  );
  assert.notEqual(
    canonical(JSON.stringify({ ...index, rules: index.rules.toReversed() })),
    original,
  );
  assert.throws(
    () => canonical(text.replace('{', '{"projectId":0,')),
    /Duplicate/,
  );
});

test('status, content and a distinct default are required for every rule', () => {
  for (const rule of index.rules) {
    const { code, sha256 } = rule;
    const control = { status: code, hash: index.projectionSha256 };
    checkHit(rule, code, sha256, control);
    assert.throws(
      () => checkHit(rule, code + 1, sha256, control),
      /response mismatch/,
    );
    assert.throws(
      () => checkHit(rule, code, control.hash, control),
      /response mismatch/,
    );
    assert.throws(
      () => checkHit(rule, code, sha256, { status: code, hash: sha256 }),
      /ambiguous default/,
    );
  }
});
