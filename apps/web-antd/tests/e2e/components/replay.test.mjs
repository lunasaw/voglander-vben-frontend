import assert from 'node:assert/strict';
// oxlint-disable-next-line vitest/no-import-node-test -- Vitest excludes e2e. Run the replay guard with node --test.
import { test } from 'node:test';

import { createReplay, origin } from './replay.mjs';

const request = { path: '/status', method: 'GET' };
const contract = {
  request,
  cases: [
    { id: 'retry', response: { status: 503 } },
    { id: 'ready', response: { status: 200 } },
    {
      id: 'save',
      request: { ...request, method: 'PUT', body: { name: 'demo' } },
      response: { status: 204 },
    },
  ],
};
const get = { url: origin + request.path, method: 'GET' };

await test('consumes exactly the declared sequence', () => {
  const replay = createReplay(contract, ['retry', 'ready']);
  assert.equal(replay.consume(get).status, 503);
  assert.throws(() => replay.verify(), /Unused/);
  assert.equal(replay.consume(get).status, 200);
  replay.verify();
  assert.throws(() => replay.consume(get), /Unexpected/);
  assert.throws(() => createReplay(contract, ['other']), /Unknown/);
  assert.throws(
    () =>
      createReplay({ cases: [...contract.cases, ...contract.cases] }, [
        'ready',
      ]),
    /duplicate/,
  );
});

await test('rejects wrong origin, query, path, method and body without advancing', () => {
  const replay = createReplay(contract, ['ready', 'save']);
  for (const change of [
    { url: 'https://other.invalid/status' },
    { url: `${get.url}?id=1` },
    { url: `${get.url}/edit` },
    { method: 'DELETE' },
    { body: {} },
  ])
    assert.throws(() => replay.consume({ ...get, ...change }));
  assert.equal(replay.consume(get).status, 200);
  const put = { ...get, method: 'PUT' };
  assert.throws(() => replay.consume(put));
  assert.throws(() => replay.consume({ ...put, body: { name: 'wrong' } }));
  assert.equal(replay.consume({ ...put, body: { name: 'demo' } }).status, 204);
  replay.verify();
});
