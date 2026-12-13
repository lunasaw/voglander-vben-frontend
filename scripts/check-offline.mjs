import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import process from 'node:process';
// oxlint-disable-next-line vitest/no-import-node-test
import test from 'node:test';

import { offlineRouter } from './offline.mjs';

const file = process.env.VOG_APIFOX_CONTRACT;
const fixture = JSON.parse(readFileSync(file, 'utf8'));
const router = () => offlineRouter(file, process.env.VOG_APIFOX_SHA256);
const mock = (key) =>
  fixture.mocks.find((item) => item.id === fixture.bindings[key]);
const credentials = Object.fromEntries(
  mock(fixture.preview.login)
    .conditions.filter((c) => c.location === 'body' && c.enable)
    .map(({ name, value }) => [name, value]),
);

function concretePath(route) {
  const { parameters } = fixture.endpoints.find((op) => op.id === route.id);
  return route.path.replaceAll(/\{([\w-]+)\}/g, (_, key) => {
    const regex = parameters.path.find((p) => p.name === key)?.schema?.pattern;
    if (regex?.includes('64')) return 'a'.repeat(64);
    if (regex?.includes('32')) return 'b'.repeat(32);
    return regex?.includes('studio') ? 'studio' : '1';
  });
}

await test('every preview method and path reads a rule on its own endpoint', () => {
  const { dispatch } = router();
  for (const route of fixture.preview.routes) {
    const result = dispatch(route.method, concretePath(route));
    assert.ok(result, route.path);
    const encoded = mock(result.apifox.key).response.headers.some(
      (h) =>
        h.key.toLowerCase() === 'content-transfer-encoding' &&
        h.value === 'base64',
    );
    if (encoded) assert.equal(result.binary.toString('base64'), result.text);
    assert.equal(mock(result.apifox.key).apiDetailId, route.id, route.path);
  }
  assert.equal(dispatch('GET', '/unregistered'), undefined);
  assert.equal(dispatch('DELETE', '/auth/login'), undefined);
  assert.equal(
    dispatch('GET', '/api/v1/synthetic-vision/face/route'),
    undefined,
  );
});

await test('preview rejects invalid credentials and clears the refreshed session on logout', () => {
  const { dispatch } = router();
  assert.equal(dispatch('POST', '/auth/login').apifox.key, 'auth:login:denied');
  const login = dispatch('POST', '/auth/login', {}, credentials);
  const first = { authorization: `Bearer ${login.body.data.accessToken}` };
  assert.equal(dispatch('GET', '/user/info', first).status, 200);
  assert.equal(
    dispatch('POST', '/auth/refresh').apifox.key,
    'auth:refresh:revoked',
  );
  const refresh = dispatch('POST', '/auth/refresh', first);
  const second = { authorization: `Bearer ${refresh.body.data.data}` };
  assert.equal(dispatch('POST', '/auth/logout').status, 401);
  assert.equal(dispatch('POST', '/auth/logout', second).status, 200);
  assert.equal(dispatch('GET', '/user/info', first).status, 401);
  assert.equal(dispatch('GET', '/user/info', second).status, 401);
});

await test('declared writes select the exported readback in this preview only', () => {
  const operation = (key) =>
    fixture.preview.routes.find((r) => r.id === mock(key).apiDetailId);
  for (const [trigger, target] of fixture.preview.transitions) {
    const { dispatch } = router();
    const from = operation(trigger);
    const to = operation(target);
    dispatch(from.method, concretePath(from));
    assert.equal(dispatch(to.method, concretePath(to)).apifox.key, target);
  }
});

await test('an opened evidence ticket resolves to local media', () => {
  const { dispatch } = router();
  const route = fixture.preview.routes.find((r) =>
    r.path.endsWith('/evidence/{evidenceId}:open'),
  );
  const grant = dispatch(route.method, concretePath(route));
  const href = grant.body.data.mediaUrl;
  assert.ok(href.startsWith('/api/'));
  const media = dispatch('GET', href.slice(4));
  assert.equal(media.status, 200);
  assert.match(media.contentType, /^image\//);
});
