import assert from 'node:assert/strict';
// oxlint-disable-next-line vitest/no-import-node-test
import test from 'node:test';

import { loadApifox } from '../apps/web-antd/tests/e2e/apifox.mjs';
import { offlineRouter } from './offline.mjs';

const fixture = loadApifox();
const router = () => offlineRouter();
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
    if (key === 'metricKey') return 'device.online_rate';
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

await test('device export and the downloaded CSV come from the shared Apifox release', () => {
  const { dispatch } = router();
  const submit = dispatch('POST', '/api/v1/device-exports');
  assert.equal(submit?.status, 200);
  assert.equal(submit.body.code, 0);
  const file = dispatch('GET', '/api/v1/device-exports/1/file');
  assert.equal(file?.status, 200);
  assert.match(file.contentType, /^text\/csv/);
  assert.ok(file.text.endsWith('\r\n'));
  assert.equal(dispatch('POST', '/api/v1/device-exports/1/file'), undefined);
});

await test('new recording and region operations have offline responses', () => {
  const { dispatch } = router();
  for (const path of [
    '/api/v1/recording-plans',
    '/api/v1/recording-archives/list',
    '/api/v1/recording-storage/1/policy',
    '/api/v1/administrative-regions/coverage',
  ]) {
    assert.equal(dispatch('GET', path)?.status, 200, path);
  }
});
