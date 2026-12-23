import assert from 'node:assert/strict';
import {
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
// oxlint-disable-next-line vitest/no-import-node-test -- This harness runs with node --test.
import test from 'node:test';

import {
  classify,
  createAssertions,
  createBroker,
  setDateOrigin,
  verifyCaptureBounds,
  verifySteps,
} from './pages/runtime.mjs';

test('date origin advances without installing timer or animation shims', () => {
  let elapsed = 0;
  const originals = {
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    performance: { now: () => elapsed },
    requestAnimationFrame: () => 1,
    cancelAnimationFrame: () => {},
  };
  const scope = { Date, ...originals };
  const epoch = Date.UTC(2026, 0, 15, 4);
  setDateOrigin(epoch, scope);
  const Clock = scope.Date;
  assert.equal(Clock.now(), epoch);
  elapsed = 41.75;
  assert.equal(Clock.now(), epoch + 41);
  assert.equal(new Clock().getTime(), epoch + 41);
  assert.equal(Clock(), new Date(epoch + 41).toString());
  assert.ok(new Clock(0) instanceof Date);
  assert.ok(new Clock() instanceof Clock);
  assert.equal(new Clock(0).getTime(), 0);
  assert.equal(
    new Clock('2020-03-04T00:00:00Z').getTime(),
    Date.UTC(2020, 2, 4),
  );
  assert.equal(Clock.parse, Date.parse);
  assert.equal(Clock.UTC, Date.UTC);
  for (const [key, method] of Object.entries(originals))
    assert.equal(scope[key], method);
});

const scenario = {
  kind: 'defect',
  step: '检查操作区',
  checkpoint: 'right-edge',
  subject: '最右按钮位于视口内',
  widths: [390],
  expected: true,
  observed: false,
};
function outcome(actual = false) {
  return {
    errors: [],
    snapshots: ['ready'],
    checkpoint: {
      id: scenario.checkpoint,
      step: scenario.step,
      subject: scenario.subject,
      actual,
      expected: true,
    },
  };
}

test('known defects require a precise checkpoint even without any approved baseline', () => {
  assert.equal(classify(scenario, outcome(), 390), 'reproduced');
  assert.equal(classify(scenario, outcome(true), 1440), 'control');
  assert.equal(classify(scenario, outcome(true), 390), 'unexpected-recovery');
  assert.equal(
    classify({ ...scenario, manual: true }, outcome(), 390),
    'pending-review',
  );
  assert.throws(() => classify(scenario, outcome(false), 1440));
  assert.throws(() => classify(scenario, outcome('different'), 390));
  for (const key of ['id', 'step', 'subject', 'expected']) {
    const result = outcome();
    result.checkpoint[key] = 'wrong';
    assert.throws(() => classify(scenario, result, 390), key);
  }
  assert.throws(() => classify(scenario, { ...outcome(), snapshots: [] }, 390));
  assert.throws(() =>
    classify(scenario, { ...outcome(), checkpoint: undefined }, 390),
  );
  assert.throws(() => classify({ kind: 'main' }, outcome(), 390));
  for (const error of [
    'Timeout',
    'Unused responses',
    'Unexpected request',
    'Page error',
  ]) {
    assert.equal(
      classify(scenario, { ...outcome(), errors: [error] }, 390),
      'failed',
    );
  }
});

const read = { method: 'GET', path: '/api/list', body: [] };
const write = {
  method: 'PUT',
  path: '/api/settings',
  body: { ok: true },
  exactRequest: { enabled: true },
};
function setup(t, responses = {}, options = {}) {
  const dist = realpathSync(mkdtempSync(join(tmpdir(), 'page-network-')));
  t.after(() => rmSync(dist, { recursive: true, force: true }));
  const origin = 'http://127.0.0.1:3210';
  const result = { requests: [], errors: [], bootstrap: [], blocked: [] };
  const shared = {
    origin,
    auth: {
      username: 'fixture',
      password: 'fixture-only',
      accessToken: 'fixture.events',
    },
    eventTopics: { Books: ['books', 'books,stock'] },
    events: ['/api/events'],
  };
  const broker = createBroker({
    contract: { responses },
    route: { id: 'Books' },
    scenario: { responses: Object.keys(responses) },
    dist,
    shared,
    result,
    globalResponses: {},
    ...options,
  });
  async function send(
    path,
    method = 'GET',
    body = null,
    nodeKey = '',
    beforeFulfill,
  ) {
    let answer;
    const request = {
      url: () => new URL(path, origin).href,
      method: () => method,
      headers: () => ({ 'x-node-key': nodeKey }),
      postData: () => body,
      postDataJSON: () => body,
    };
    await broker.handle({
      request: () => request,
      fulfill: async (data) => {
        if (beforeFulfill) await beforeFulfill();
        answer = data;
      },
      abort: async () => {
        answer = 'aborted';
      },
    });
    return answer;
  }
  return { broker, dist, result, send };
}

test('network matching checks keys, exact payloads, repeats and request ordering', async (t) => {
  const { broker, result, send } = setup(t, {
    first: { ...read, repeat: true },
    save: write,
    next: { ...read, after: 'save', repeat: true, body: [1] },
  });
  await send('/api/list');
  const again = await send('/api/list');
  assert.deepEqual(again.json, []);
  await send(write.path, 'PUT', { enabled: true });
  const next = await send('/api/list');
  const last = await send('/api/list');
  assert.deepEqual(next.json, [1]);
  assert.deepEqual(last.json, [1]);
  broker.finish();
  assert.deepEqual(
    result.requests.map((r) => r.id),
    ['first', 'first', 'save', 'next', 'next'],
  );
  assert.deepEqual(result.errors, []);
});

test('unexpected or unconsumed requests, repeated writes and pending holds fail', async (t) => {
  const { broker, result, send } = setup(t, {
    save: write,
    missing: { ...read, nodeKey: 'a', query: { id: ['1', '2'] } },
  });
  assert.equal(
    await send(write.path, 'PUT', { enabled: true, extra: 1 }),
    'aborted',
  );
  await send(write.path, 'PUT', { enabled: true });
  assert.equal(await send(write.path, 'PUT', { enabled: true }), 'aborted');
  assert.equal(await send('/api/list?id=1&id=2'), 'aborted');
  assert.equal(await send('/api/list?id=1', 'GET', null, 'a'), 'aborted');
  broker.finish();
  assert.match(result.errors.join('\n'), /Unused responses/);
  const pending = setup(t, { a: { ...read, hold: true } });
  const task = pending.send(read.path);
  pending.broker.finish();
  await task;
  assert.match(pending.result.errors.join('\n'), /Unreleased responses/);
});

test('only explicit offline assets are served and explicit auth responses cannot fall back', async (t) => {
  const key = 'GET /api/list';
  const { broker, dist, result, send } = setup(
    t,
    { a: { ...read, status: 403 } },
    { globalResponses: { [key]: {} } },
  );
  writeFileSync(join(dist, 'index.html'), 'local');
  const iconFile = join(dist, 'carbon-HASH.json');
  writeFileSync(iconFile, '');
  const icon = await send('/carbon-HASH.json');
  assert.equal(icon.path, iconFile);
  symlinkSync(import.meta.filename, join(dist, 'escape.js'));
  const home = await send('/');
  assert.ok(home.path.endsWith('index.html'));
  assert.equal(await send('/escape.js'), 'aborted');
  assert.equal(await send('https://another.invalid/track.svg'), 'aborted');
  assert.equal(await send('https://another.invalid/api/list'), 'aborted');
  const denied = await send('/api/list');
  assert.equal(denied.status, 403);
  assert.equal(await send('/api/list'), 'aborted');
  broker.finish();
  assert.equal(result.errors.length, 4);
  assert.deepEqual(result.blocked, ['another.invalid']);
  assert.deepEqual(result.bootstrap, []);
});

test('external icons, brand images and analytics must fail the offline replay', async (t) => {
  const shared = JSON.parse(
    readFileSync(new URL('pages/shared.json', import.meta.url), 'utf8'),
  );
  const { broker, result, send } = setup(t, {}, { shared });
  const urls = [
    'https://api.iconify.design/collection?prefix=carbon',
    'https://api.iconify.design/ep.json?icons=fold',
    'https://api.simplesvg.com/ep.json?icons=fold',
    'https://api.unisvg.com/ep.json?icons=fold',
    'https://unpkg.com/@vbenjs/static-source@0.1.7/source/logo-v1.webp',
    'https://unpkg.com/@vbenjs/static-source@0.1.7/source/avatar-v1.webp',
    'https://hm.baidu.com/hm.js',
    'https://avatar.vercel.sh/1',
  ];
  for (const url of urls) assert.equal(await send(url), 'aborted');
  broker.finish();
  assert.deepEqual(
    result.errors,
    urls.map((url) => {
      const { host, pathname } = new URL(url);
      return `Unexpected request GET ${host}${pathname}`;
    }),
  );
});

test('caught sync and async matcher failures and unsettled assertions cannot pass a step', async () => {
  const steps = ['submit'];
  const source = () => ({
    toPass() {
      return true;
    },
    toThrowSync() {
      throw new Error('sync');
    },
    async toReject() {
      throw new Error('async');
    },
    async toResolve() {
      return true;
    },
    toWait() {
      return new Promise(() => {});
    },
  });
  const run = () => {
    const result = { steps, assertions: [] };
    let current = steps[0];
    const expect = createAssertions(source, () => current, result);
    return {
      result,
      expect,
      outside: () => {
        current = null;
      },
      verify: () => verifySteps({ steps }, result),
    };
  };
  const sync = run();
  sync.expect().toPass();
  assert.throws(() => sync.expect().toThrowSync(), /sync/);
  assert.equal(sync.result.assertions[1].status, 'rejected');
  assert.throws(sync.verify, /pending assertion/);
  const rejected = run();
  await rejected
    .expect()
    .toReject()
    .catch(() => {});
  assert.deepEqual(rejected.result.assertions, [
    { step: 'submit', matcher: 'toReject', status: 'rejected' },
  ]);
  assert.throws(rejected.verify, /pending assertion/);
  const pending = run();
  void pending.expect().toWait();
  assert.equal(pending.result.assertions[0].status, 'pending');
  assert.throws(pending.verify, /pending assertion/);
  const valid = run();
  await valid.expect().toResolve();
  valid.outside();
  valid.expect().toPass();
  assert.doesNotThrow(valid.verify);
  const outside = run();
  outside.outside();
  outside.expect().toPass();
  assert.throws(outside.verify, /No business matcher/);
});

test('every declared step must be reached exactly once and in order', () => {
  const item = { steps: ['open', 'assert', 'submit'] };
  const assertions = [
    { step: 'open', matcher: 'toBeVisible', status: 'passed' },
  ];
  for (const steps of [
    ['open'],
    ['open', 'submit', 'assert'],
    ['open', 'open', 'assert', 'submit'],
  ]) {
    assert.throws(() => verifySteps(item, { steps, assertions }));
  }
  assert.doesNotThrow(() =>
    verifySteps(item, { steps: item.steps, assertions }),
  );
});

test('after blocks an early read until the held write is fulfilled', async (t) => {
  const { broker, result, send } = setup(t, {
    save: { ...write, hold: true },
    next: { ...read, after: 'save', body: [1] },
  });
  const inFlight = send(write.path, 'PUT', { enabled: true });
  assert.equal(await send(read.path), 'aborted');
  assert.deepEqual(
    result.requests.map((r) => r.id),
    ['save'],
  );
  assert.match(result.errors.join('\n'), /Unexpected request/);
  await broker.release('save');
  await inFlight;
  const response = await send(read.path);
  assert.deepEqual(response.json, [1]);
  broker.finish();
  assert.equal(result.errors.length, 1);
});

test('polling can see a repeatable old value during a hold, then the new value', async (t) => {
  const { broker, result, send } = setup(t, {
    old: { ...read, repeat: true },
    save: { ...write, hold: true },
    next: { ...read, after: 'save', body: [1], repeat: true },
  });
  await send(read.path);
  const inFlight = send(write.path, 'PUT', { enabled: true });
  const old = await send(read.path);
  assert.deepEqual(old.json, []);
  await broker.release('save');
  await inFlight;
  const latest = await send(read.path);
  assert.deepEqual(latest.json, [1]);
  await send(read.path);
  broker.finish();
  assert.deepEqual(
    result.requests.map((r) => r.id),
    ['old', 'save', 'old', 'next', 'next'],
  );
  assert.deepEqual(result.errors, []);
});

test('shared auth and event-stream fixtures reject unrecognized bootstrap requests', async (t) => {
  const { broker, result, send } = setup(
    t,
    {},
    { globalResponses: { 'POST /api/auth/login': {} } },
  );
  assert.equal(
    await send('/api/auth/login', 'POST', {
      username: 'fixture',
      password: 'invalid-value',
    }),
    'aborted',
  );
  assert.equal(await send('/api/events?unexpected=1'), 'aborted');
  broker.finish();
  assert.equal(result.errors.length, 2);
  assert.ok(!JSON.stringify(result).includes('invalid-value'));
});

test('release alone is insufficient until the write response reaches the browser', async (t) => {
  const { broker, result, send } = setup(t, {
    save: { ...write, hold: true },
    next: { ...read, after: 'save' },
  });
  const gate = Promise.withResolvers();
  const entered = Promise.withResolvers();
  const writing = send(write.path, 'PUT', { enabled: true }, '', async () => {
    entered.resolve();
    await gate.promise;
  });
  await broker.release('save');
  await entered.promise;
  const premature = await send(read.path);
  gate.resolve();
  await writing;
  assert.equal(premature, 'aborted');
  const next = await send(read.path);
  assert.deepEqual(next.json, []);
  broker.finish();
  assert.equal(result.errors.length, 1);
});

test('resetTo requires two matching queries, request bodies and node keys', async (t) => {
  const responses = { list: { ...read, method: 'POST' } };
  for (const ids of [['list'], ['list', 'list', 'list']]) {
    assert.throws(
      () =>
        setup(t, responses, { scenario: { responses: ids, resetTo: 'list' } }),
      /exactly twice/,
    );
  }
  const request = {
    path: '/api/list?page=1',
    body: { filter: { name: '' } },
    nodeKey: 'a',
  };
  for (const diff of [
    {},
    { path: '/api/list?page=1&stale=true' },
    { body: { filter: { name: 'stale' } } },
    { nodeKey: 'b' },
  ]) {
    const { broker, result, send } = setup(t, responses, {
      scenario: { responses: ['list', 'list'], resetTo: 'list' },
    });
    const submit = ({ path, body, nodeKey }) =>
      send(path, 'POST', body, nodeKey);
    await submit(request);
    const answer = await submit({ ...request, ...diff });
    broker.finish();
    if (Object.keys(diff).length > 0) {
      assert.equal(answer, 'aborted');
      assert.match(result.errors.join('\n'), /Reset did not restore/);
    } else {
      assert.deepEqual(answer.json, []);
      assert.deepEqual(result.errors, []);
    }
  }
});

test('events require the exact synthetic token, authorized page and exact topic combination', async (t) => {
  const query = '?topics=books&token=fixture.events';
  const attempts = [
    '',
    '?topics=books',
    '?token=fixture.events',
    '?topics=books&token=unexpected-secret',
    '?topics=stock&token=fixture.events',
    `${query}&extra=true`,
    `${query}&topics=books`,
  ].map((params) => ({ params, options: {} }));
  attempts.push(
    { params: query, options: { route: { id: 'Other' } } },
    { params: query, options: { scenario: { responses: [], denied: true } } },
  );
  for (const { params, options } of attempts) {
    const { send, broker, result } = setup(t, {}, options);
    const task = send(`/api/events${params}`);
    broker.finish();
    assert.equal(await task, 'aborted');
    assert.deepEqual(result.errors, ['Unexpected event stream parameters']);
    assert.doesNotMatch(
      JSON.stringify(result),
      /fixture\.events|unexpected-secret/,
    );
  }
  const { send, broker, result } = setup(t);
  const task = send(`/api/events${query}`);
  broker.finish();
  await task;
  assert.deepEqual(result.subscriptions, [
    { path: '/api/events', topics: 'books', reconnect: false },
  ]);
  assert.deepEqual(result.errors, []);
});

test('after a declared stream only its original topic can reconnect', async (t) => {
  const path = '/api/events';
  const { send, broker, result } = setup(t, {
    events: {
      method: 'GET',
      path,
      query: { topics: 'books' },
      text: 'event: notice\n\n',
    },
  });
  const url = `${path}?topics=books&token=fixture.events`;
  const first = await send(url);
  assert.match(first.body, /notice/);
  const switched = send(`${path}?topics=books,stock&token=fixture.events`);
  const reconnect = send(url);
  broker.finish();
  assert.equal(await switched, 'aborted');
  await reconnect;
  assert.deepEqual(result.subscriptions, [
    { path, topics: 'books', reconnect: true },
  ]);
  assert.match(result.errors.join('\n'), /Unexpected request/);
  assert.doesNotMatch(JSON.stringify(result), /fixture\.events|token=/);
});

test('a declared GET poll must finish its first response, wait its interval and preserve the exact query', async (t) => {
  const nodes = { ...read, repeat: true, pollIntervalMs: 10_000 };
  const url = `${read.path}?enabled=true`;
  for (const { elapsed, path, body } of [
    { elapsed: 9999, path: url },
    { elapsed: 10_000, path: `${url}&secret=private-value` },
    { elapsed: 10_000, path: url, body: { unexpected: 'private-value' } },
  ]) {
    let clock = 500;
    const { send, result, broker } = setup(t, { nodes }, { now: () => clock });
    await send(url);
    clock += elapsed;
    assert.equal(await send(path, 'GET', body), 'aborted');
    broker.finish();
    assert.deepEqual(result.errors, ['Unexpected poll request nodes']);
    assert.equal(result.requests.length, 1);
    assert.equal(broker.calls.length, 1);
    assert.doesNotMatch(JSON.stringify(result), /private-value/);
  }
  let clock = 0;
  const slow = setup(t, { nodes }, { now: () => clock });
  const gate = Promise.withResolvers();
  const entered = Promise.withResolvers();
  const first = slow.send(url, 'GET', null, '', async () => {
    entered.resolve();
    await gate.promise;
  });
  await entered.promise;
  clock = 10_000;
  const premature = await slow.send(url);
  gate.resolve();
  await first;
  slow.broker.finish();
  assert.equal(premature, 'aborted');
  assert.deepEqual(slow.result.errors, ['Unexpected poll request nodes']);
});

test('poll timings start at the first request, and only extra polls carry elapsed time', async (t) => {
  let clock = 100;
  const { send, result, broker } = setup(
    t,
    { nodes: { ...read, repeat: true, pollIntervalMs: 10_000 } },
    { now: () => clock },
  );
  for (const elapsed of [0, 10_000, 20_001]) {
    clock = 100 + elapsed;
    const answer = await send(read.path);
    assert.deepEqual(answer.json, []);
  }
  broker.finish();
  assert.deepEqual(result.errors, []);
  for (const log of [broker.calls, result.requests]) {
    assert.equal(Object.hasOwn(log[0], 'pollElapsedMs'), false);
    assert.deepEqual(
      log.map((r) => r.pollElapsedMs),
      [undefined, 10_000, 20_001],
    );
  }
});

test('a list and drawer on the same GET have separate mandatory responses and polling clocks', async (t) => {
  let clock = 0;
  const nodes = { ...read, repeat: true, pollIntervalMs: 10_000 };
  const api = () =>
    setup(t, { nodes, drawerNodes: nodes }, { now: () => clock });
  async function requestAt(client, at) {
    clock = at;
    return client.send(read.path);
  }
  const both = api();
  for (const at of [0, 500, 10_000, 10_500, 20_000, 20_500]) {
    const answer = await requestAt(both, at);
    assert.deepEqual(answer.json, []);
  }
  both.broker.finish();
  assert.deepEqual(both.result.errors, []);
  for (const log of [both.result.requests, both.broker.calls]) {
    assert.deepEqual(
      log.map((r) => [r.id, r.pollElapsedMs]),
      [
        ['nodes', undefined],
        ['drawerNodes', undefined],
        ['nodes', 10_000],
        ['drawerNodes', 10_000],
        ['nodes', 20_000],
        ['drawerNodes', 20_000],
      ],
    );
  }

  const missing = api();
  await requestAt(missing, 0);
  await requestAt(missing, 10_000);
  missing.broker.finish();
  assert.deepEqual(
    missing.result.requests.map((r) => r.id),
    ['nodes', 'nodes'],
  );
  assert.deepEqual(missing.result.errors, ['Unused responses drawerNodes']);

  const extra = api();
  for (const at of [0, 500, 10_000]) await requestAt(extra, at);
  assert.equal(await requestAt(extra, 10_001), 'aborted');
  await requestAt(extra, 10_500);
  extra.broker.finish();
  assert.deepEqual(extra.result.errors, ['Unexpected poll request nodes']);
  assert.equal(extra.result.requests.at(-1).id, 'drawerNodes');
  assert.equal(extra.result.requests.at(-1).pollElapsedMs, 10_000);
});

test('required polling needs an extra request, and a timer does not change a pending rejection source', async (t) => {
  const nodes = { ...read, repeat: true, pollIntervalMs: 10_000 };
  const absent = setup(
    t,
    { nodes },
    { scenario: { responses: ['nodes'], requirePoll: 'nodes' } },
  );
  await absent.send(nodes.path);
  absent.broker.finish();
  assert.deepEqual(absent.result.errors, ['Missing required poll nodes']);

  let clock = 0;
  const reject = {
    ...write,
    status: 403,
    body: { code: 'fixture-denied' },
    hold: true,
  };
  const next = { ...read, path: '/api/other' };
  const { send, broker, result } = setup(
    t,
    { nodes, reject, next },
    {
      scenario: {
        responses: ['nodes', 'reject', 'next'],
        requirePoll: 'nodes',
      },
      now: () => clock,
    },
  );
  await send(nodes.path);
  const held = send(reject.path, 'PUT', { enabled: true });
  assert.equal(broker.lastNonPollId, 'reject');
  clock = 10_000;
  await send(nodes.path);
  assert.equal(broker.calls.at(-1).pollElapsedMs, 10_000);
  assert.equal(broker.lastNonPollId, 'reject');
  await broker.release('reject');
  const denied = await held;
  assert.equal(denied.status, 403);
  assert.equal(broker.lastNonPollId, 'reject');
  await send(next.path);
  assert.equal(broker.lastNonPollId, 'next');
  broker.finish();
  assert.deepEqual(result.errors, []);
});

test('normal locator captures must be visible and fit the viewport after automatic scrolling', async () => {
  const edge = { x: 85, y: 824, width: 305, height: 20 };
  const check = (box, visible = true, kind = 'main') =>
    verifyCaptureBounds(
      { boundingBox: async () => box, isVisible: async () => visible },
      kind,
      390,
      844,
    );
  await check(edge);
  await check({ x: 0, y: 0, width: 390, height: 844 });
  await check({ ...edge, x: 84.75, y: 823.75 });
  for (const box of [
    null,
    { ...edge, width: 0 },
    { ...edge, height: 0 },
    { ...edge, height: -1 },
    { ...edge, x: -0.1 },
    { ...edge, y: -0.1 },
    { ...edge, x: 85.001 },
    { ...edge, y: 824.001 },
    { ...edge, y: 825, width: 220 },
    { ...edge, x: Number.NaN },
    { ...edge, height: Infinity },
  ])
    await assert.rejects(check(box), /hidden or outside viewport/);
  await assert.rejects(check(edge, false), /hidden or outside viewport/);
  await check({ ...edge, y: 825 }, true, 'defect');
  await verifyCaptureBounds(undefined, 'main', 390, 844);
});
