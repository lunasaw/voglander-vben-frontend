import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { existsSync, realpathSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

import { receipt, uuidV4 } from '../request-cases.mjs';

export const launchOptions = {
  args: [
    '--disable-background-networking',
    // Use one software raster thread and sRGB in development and QA.
    // Running animations and scrolling on the main thread keeps the final
    // paint aligned with the application state. Native controls remain real.
    // Partial tile reuse can give a rounded border different pixels after a
    // transition. Finish compositing the frame before a strict comparison.
    '--disable-partial-raster',
    '--run-all-compositor-stages-before-draw',
    '--num-raster-threads=1',
    '--disable-gpu',
    '--disable-gpu-compositing',
    '--disable-skia-runtime-opts',
    '--force-color-profile=srgb',
    '--disable-raster-dynamic-scale',
    '--disable-features=PaintHolding',
    '--disable-threaded-animation',
    '--disable-threaded-scrolling',
    '--no-proxy-server',
    '--host-resolver-rules=MAP * ~NOTFOUND',
    '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
  ],
  channel: 'chrome',
  timeout: 30_000,
  chromiumSandbox: true,
};

function contains(actual, expected) {
  if (expected === undefined) return true;
  if (expected && typeof expected === 'object' && !Array.isArray(expected)) {
    return Boolean(
      actual &&
      typeof actual === 'object' &&
      Object.keys(expected).every(
        (key) =>
          Object.hasOwn(actual, key) && contains(actual[key], expected[key]),
      ),
    );
  }
  return isDeepStrictEqual(actual, expected);
}

function queryValues(url) {
  return Object.fromEntries(
    [...new Set(url.searchParams.keys())].map((k) => {
      const items = url.searchParams.getAll(k);
      return [k, items.length === 1 ? items[0] : items];
    }),
  );
}

function payload(request) {
  if (request.postData() === null) return undefined;
  try {
    return request.postDataJSON();
  } catch {
    return request.postData();
  }
}

function matches(item, call) {
  return (
    item.method === call.method &&
    item.path === call.path &&
    item.host === call.host &&
    (item.nodeKey === undefined || item.nodeKey === call.nodeKey) &&
    contains(call.query, item.query) &&
    contains(call.body, item.request) &&
    (!Object.hasOwn(item, 'exactRequest') ||
      isDeepStrictEqual(call.body, item.exactRequest))
  );
}

// Only serve files present inside the selected build. No request falls through to the network.
function localAsset(dist, path) {
  const file = resolve(
    dist,
    path === '/' ? 'index.html' : decodeURIComponent(path.slice(1)),
  );
  if (
    !file.startsWith(dist + sep) ||
    !existsSync(file) ||
    !statSync(file).isFile()
  )
    return undefined;
  const actual = realpathSync(file);
  if (actual.startsWith(dist + sep)) return actual;
  return undefined;
}

// Use the icon collection pinned by the existing design package, never a live CDN.
function iconsFrom(root, prefix, names) {
  const fromDesign = createRequire(
    resolve(root, 'packages/@core/base/design/package.json'),
  );
  const set = fromDesign(`@iconify/json/json/${prefix}.json`);
  if (!names) {
    const list = Object.keys(set.icons);
    return {
      prefix,
      title: set.info?.name ?? prefix,
      total: list.length,
      uncategorized: list,
    };
  }
  const icons = {};
  const aliases = {};
  function add(name) {
    if (Object.hasOwn(icons, name) || Object.hasOwn(aliases, name)) return;
    if (Object.hasOwn(set.icons, name)) {
      icons[name] = set.icons[name];
    } else {
      assert.ok(
        set.aliases && Object.hasOwn(set.aliases, name),
        `Unknown icon ${prefix}/${name}`,
      );
      aliases[name] = set.aliases[name];
      add(set.aliases[name].parent);
    }
  }
  for (const name of names) add(name);
  return { prefix, icons, aliases, width: set.width, height: set.height };
}

function remoteAsset(url, shared, root) {
  const asset = shared.static[url.origin + url.pathname];
  if (asset === 'analytics')
    return { contentType: 'text/javascript', body: '' };
  if (asset && shared.placeholder[asset]) {
    return { contentType: 'image/svg+xml', body: shared.placeholder[asset] };
  }
  if (
    url.origin === 'https://api.iconify.design' &&
    url.pathname === '/collection'
  ) {
    const prefix = url.searchParams.get('prefix');
    if (
      url.searchParams.size === 1 &&
      typeof prefix === 'string' &&
      /^[a-z0-9-]+$/.test(prefix)
    ) {
      return { json: iconsFrom(root, prefix) };
    }
  }
  if (
    url.protocol === 'https:' &&
    shared.iconHosts.includes(url.host) &&
    /^\/[\da-z-]+\.json$/i.test(url.pathname) &&
    url.searchParams.has('icons')
  ) {
    const names = url.searchParams.get('icons').split(',');
    return { json: iconsFrom(root, url.pathname.slice(1, -5), names) };
  }
  return undefined;
}

// A concurrent response may finish out of order. Every request must still
// contribute its own binding (including repeated reads and sign-in).
export function sameBindings(expected, actual) {
  const ids = (items) =>
    items
      .map(({ key, mockId, apiDetailId, originalKey, originalMockId }) =>
        JSON.stringify([key, mockId, apiDetailId, originalKey, originalMockId]),
      )
      .toSorted();
  return isDeepStrictEqual(ids(expected), ids(actual));
}

export function createBroker({
  contract,
  scenario,
  dist,
  globalResponses,
  shared,
  result,
  root,
  route,
  now = () => performance.now(),
}) {
  const pending = scenario.responses.map((id) => {
    const item = contract.responses[id];
    assert.ok(item, `Unregistered response ${id}`);
    if (item.pollIntervalMs !== undefined) {
      assert.ok(
        item.method === 'GET' &&
          item.repeat === true &&
          !item.hold &&
          Number.isSafeInteger(item.pollIntervalMs) &&
          item.pollIntervalMs > 0 &&
          scenario.responses.filter((key) => key === id).length === 1,
        `Invalid polling response ${id}`,
      );
    }
    return { id, item };
  });
  const calls = [];
  // A reset must restore the original filter parameters, even for APIs
  // where other responses only bind a subset of a larger request object.
  if (scenario.resetTo !== undefined) {
    assert.ok(
      typeof scenario.resetTo === 'string' &&
        scenario.responses.filter((id) => id === scenario.resetTo).length === 2,
      'Reset response must occur exactly twice',
    );
  }
  const topics = (!scenario.denied && shared.eventTopics?.[route?.id]) || [];
  const held = new Map();
  const repeats = [];
  const idempotencyKeys = [];
  const streams = new Set();
  const served = new Set();
  const completed = new Set();
  const headers = {
    'access-control-allow-origin': '*',
    'cache-control': 'no-store',
  };
  const errors = result.errors;
  const supplied = new Set(
    pending.map(({ item }) => `${item.method} ${item.path}`),
  );
  let closing = false;
  // A final poll can begin just before the last screenshot. Wait for HTTP
  // deliveries already started before comparing receipts, excluding holds
  // and subscriptions that intentionally have no completed HTTP response.
  const inFlight = new Set();
  async function fulfill(intercept, response) {
    const delivery = intercept.fulfill(response);
    inFlight.add(delivery);
    try {
      await delivery;
    } finally {
      inFlight.delete(delivery);
    }
  }
  async function deliver(intercept) {
    const request = intercept.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();
    const key = `${method} ${path}`;
    const map =
      url.origin === 'https://webapi.amap.com' &&
      path === '/maps' &&
      method === 'GET';
    if (url.origin === shared.origin || map) {
      const call = {
        method,
        path,
        ...(map && { host: url.host }),
        nodeKey: request.headers()['x-node-key'],
        query: queryValues(url),
        body: payload(request),
      };
      const isStream = !map && method === 'GET' && shared.events.includes(path);
      if (
        isStream &&
        (!topics.includes(call.query.topics) ||
          !shared.auth?.accessToken ||
          !isDeepStrictEqual(call.query, {
            topics: call.query.topics,
            token: shared.auth.accessToken,
          }))
      ) {
        errors.push('Unexpected event stream parameters');
        return intercept.abort();
      }
      const index = pending.findIndex(
        ({ item }) =>
          (!item.after || completed.has(item.after)) && matches(item, call),
      );
      const time = now();
      // The grid and its drawer can each mount a node selector on the same
      // endpoint. Each completed initial GET starts one independent cadence.
      // Keep every poll in the evidence, including the elapsed monotonic time.
      const due = repeats.find(
        ({ item, poll, id }) =>
          poll &&
          completed.has(id) &&
          matches(item, call) &&
          isDeepStrictEqual(call.query, poll.query) &&
          isDeepStrictEqual(call.body, poll.body) &&
          time - poll.start >= (poll.count + 1) * item.pollIntervalMs,
      );
      const scheduled = Boolean(
        due && (index === -1 || pending[index].item.pollIntervalMs),
      );
      let match;
      if (scheduled) match = due;
      else if (index === -1)
        match = repeats.findLast(
          ({ item, poll }) => !poll && matches(item, call),
        );
      else [match] = pending.splice(index, 1);
      if (!match) {
        const early = repeats.find(
          ({ item, poll }) => poll && matches(item, call),
        );
        if (early) {
          errors.push(`Unexpected poll request ${early.id}`);
          return intercept.abort();
        }
      }
      if (match) {
        const { id, item } = match;
        if (id === scenario.resetTo) {
          const first = calls.find((previous) => previous.id === id);
          if (
            first &&
            (!isDeepStrictEqual(call.query, first.query) ||
              !isDeepStrictEqual(call.body, first.body) ||
              call.nodeKey !== first.nodeKey)
          ) {
            errors.push(`Reset did not restore the initial request for ${id}`);
            return intercept.abort();
          }
        }
        const timing = {};
        if (scheduled) {
          match.poll.count++;
          timing.pollElapsedMs = Math.floor(time - match.poll.start);
        } else if (item.repeat && index !== -1) {
          assert.equal(item.method, 'GET', 'Only reads may repeat');
          if (item.pollIntervalMs)
            match.poll = {
              start: time,
              count: 0,
              query: call.query,
              body: call.body,
            };
          repeats.push(match);
        }
        if (scenario.paired && item.apifox && path !== '/api/auth/login') {
          const token =
            globalResponses['POST /api/auth/login']?.body?.data?.accessToken;
          const ticket = path.startsWith('/api/tianyan/v1/media/');
          if (
            !token ||
            (ticket
              ? request.headers().authorization !== undefined ||
                request.headers().referer !== undefined
              : request.headers().authorization !== `Bearer ${token}`)
          )
            errors.push('Unexpected session authorization');
          if (item.idempotent) {
            const key = request.headers()['idempotency-key'];
            call.uuid = uuidV4.test(key);
            if (!idempotencyKeys.includes(key)) idempotencyKeys.push(key);
            call.keyIndex = idempotencyKeys.indexOf(key);
          }
        }
        calls.push({ id, ...call, ...timing });
        result.requests.push({ id, method, path, ...timing });
        if (item.hold === 'stream') {
          await new Promise((resume) => streams.add(resume));
          return undefined;
        }
        if (item.hold) {
          assert.ok(!held.has(id), `Duplicate pending hold ${id}`);
          await new Promise((resume) => held.set(id, resume));
          if (closing) return undefined;
        }
        let data;
        if (item.base64 !== undefined)
          data = { body: Buffer.from(item.base64, 'base64') };
        else if (Object.hasOwn(item, 'text')) data = { body: item.text };
        else data = { json: item.body };
        await fulfill(intercept, {
          status: item.status ?? 200,
          ...data,
          ...(item.contentType && { contentType: item.contentType }),
          headers,
        });
        if (item.apifox) {
          const record = receipt(
            item,
            method,
            url,
            call.body,
            request.headers(),
          );
          result.apifox.push({ ...record, id });
          if (
            item.requireRequest &&
            record.matchingSteps.length === 0 &&
            record.requestCaseIds.length === 0
          )
            errors.push('Unexpected Apifox request variant');
        }
        completed.add(id);
        return undefined;
      }
      // Explicit custom auth responses, even when exhausted, supersede defaults.
      if (
        !map &&
        !supplied.has(key) &&
        Object.hasOwn(globalResponses, key) &&
        !served.has(key)
      ) {
        if (
          key === 'POST /api/auth/login' &&
          !contains(call.body, {
            username: shared.auth.username,
            password: shared.auth.password,
          })
        ) {
          errors.push('Incorrect synthetic login payload');
          return intercept.abort();
        }
        served.add(key);
        result.bootstrap.push(key);
        const { status, body, contentType } = globalResponses[key];
        await fulfill(intercept, { status, json: body, contentType, headers });
        result.apifox.push(
          receipt(
            globalResponses[key],
            method,
            url,
            call.body,
            request.headers(),
          ),
        );
        return undefined;
      }
      // The browser may reconnect a closed EventSource. A declared stream
      // must have been consumed, with exactly the same topic and token.
      if (
        isStream &&
        !pending.some(({ item }) => item.path === path) &&
        (!supplied.has(key) ||
          calls.some(
            (previous) =>
              previous.path === path &&
              isDeepStrictEqual(previous.query, call.query),
          ))
      ) {
        result.subscriptions ??= [];
        result.subscriptions.push({
          path,
          topics: call.query.topics,
          reconnect: supplied.has(key),
        });
        await new Promise((resume) => streams.add(resume));
        return undefined;
      }
      if (!map && method === 'GET' && !path.startsWith('/api/')) {
        const file = localAsset(dist, path);
        if (file) return intercept.fulfill({ path: file });
      }
    } else if (method === 'GET') {
      const asset = remoteAsset(url, shared, root);
      if (asset) {
        const label = url.host + path;
        if (!result.blocked.includes(label)) result.blocked.push(label);
        return intercept.fulfill({ ...asset, headers });
      }
    }
    const expected = pending
      .filter(({ item }) => item.method === method && item.path === path)
      .map(({ id }) => id);
    errors.push(
      `Unexpected request ${method} ${url.host}${path}${
        expected.length > 0
          ? ` (verify parameters for ${expected.join(', ')})`
          : ''
      }`,
    );
    return intercept.abort();
  }
  return {
    calls,
    get lastNonPollId() {
      return calls.findLast((call) => call.pollElapsedMs === undefined)?.id;
    },
    async drain() {
      closing = true;
      await Promise.allSettled([...inFlight]);
    },
    async handle(intercept) {
      if (closing) {
        await intercept.abort().catch(() => {});
        return;
      }
      try {
        await deliver(intercept);
      } catch (error) {
        if (!closing)
          errors.push(`Route handler failed ${error.message.split('\n')[0]}`);
        await intercept.abort().catch(() => {});
      }
    },
    async release(id) {
      const resume = held.get(id);
      assert.ok(resume, `Response not currently held ${id}`);
      held.delete(id);
      resume();
    },
    finish() {
      closing = true;
      if (pending.length > 0)
        errors.push(
          `Unused responses ${pending.map(({ id }) => id).join(', ')}`,
        );
      if (
        scenario.requirePoll !== undefined &&
        !calls.some(
          (c) =>
            c.id === scenario.requirePoll &&
            Number.isSafeInteger(c.pollElapsedMs),
        )
      ) {
        errors.push(`Missing required poll ${scenario.requirePoll}`);
      }
      if (result.apifox && result.bootstrap) {
        const expected = [
          ...result.bootstrap.map((key) => globalResponses[key]?.apifox),
          ...calls
            .filter((call) => contract.responses[call.id].hold !== 'stream')
            .map((call) => contract.responses[call.id].apifox),
        ].filter(Boolean);
        if (!sameBindings(expected, result.apifox))
          errors.push('Missing or incorrect Apifox binding');
      }
      if (held.size > 0)
        errors.push(`Unreleased responses ${[...held.keys()].join(', ')}`);
      for (const resume of held.values()) resume();
      held.clear();
      for (const resume of streams) resume();
      streams.clear();
    },
  };
}

// Known failures are classified only after all other assertions, captures and HTTP checks.
export function classify(scenario, result, width) {
  if (result.errors.length > 0) return 'failed';
  if (scenario.kind !== 'defect') {
    assert.ok(
      !result.checkpoint,
      'Unexpected defect assertion on a regular case',
    );
    return 'passed';
  }
  const check = result.checkpoint;
  assert.ok(check, 'Missing defect checkpoint');
  assert.equal(check.id, scenario.checkpoint, 'Different checkpoint');
  assert.equal(check.step, scenario.step, 'Different defect step');
  assert.equal(check.subject, scenario.subject, 'Different assertion target');
  assert.equal(check.expected, scenario.expected, 'Changed expected value');
  assert.notEqual(
    scenario.observed,
    scenario.expected,
    'Missing known difference',
  );
  assert.ok(result.snapshots.length > 0, 'Missing defect evidence');
  assert.ok(
    ['boolean', 'number', 'string'].includes(typeof check.actual),
    'Not a scalar observation',
  );
  if (!scenario.widths.includes(width)) {
    assert.equal(
      check.actual,
      check.expected,
      'New failure on control viewport',
    );
    return 'control';
  }
  if (scenario.manual) return 'pending-review';
  if (check.actual === check.expected) return 'unexpected-recovery';
  assert.equal(
    check.actual,
    scenario.observed,
    'Different failure at known checkpoint',
  );
  return 'reproduced';
}

// A locator screenshot can scroll the page and pad the part outside it.
// Check the real box after that scroll. Defect evidence may show overflow.
export async function verifyCaptureBounds(locator, kind, width, height) {
  if (!locator || kind === 'defect') return;
  const box = await locator.boundingBox();
  assert.ok(
    box &&
      [box.x, box.y, box.width, box.height].every((value) =>
        Number.isFinite(value),
      ) &&
      box.x >= 0 &&
      box.y >= 0 &&
      box.width > 0 &&
      box.height > 0 &&
      Math.ceil(box.x + box.width) <= width &&
      Math.ceil(box.y + box.height) <= height &&
      (await locator.isVisible()),
    'Locator capture hidden or outside viewport',
  );
}

// Tracked permission cases depend on the ordering of Chrome's layout,
// ResizeObserver and timers. Never silently change an ordinary case's clock.
export function validTimerMode({ timers, timingIssue, kind, resolvedDefect }) {
  if (timingIssue !== undefined) {
    return (
      timers === 'native' &&
      kind === 'permission' &&
      resolvedDefect === undefined &&
      typeof timingIssue === 'string' &&
      /^https:\/\/github\.com\/lunasaw\/voglander\/issues\/[1-9]\d*$/.test(
        timingIssue,
      )
    );
  }
  return (
    timers === undefined ||
    (timers === 'native' && (kind === 'defect' || Boolean(resolvedDefect)))
  );
}

// Playwright's Clock also replaces timers, performance and animation frames.
// For input and layout races, advance Date on Chrome's real timeline.
export function setDateOrigin(epoch, scope = globalThis) {
  const start = scope.performance.now();
  const now = () => epoch + Math.floor(scope.performance.now() - start);
  const Original = scope.Date;
  scope.Date = new Proxy(Original, {
    apply: () => new Original(now()).toString(),
    construct: (target, args, ctor) =>
      Reflect.construct(target, args.length > 0 ? args : [now()], ctor),
    get: (target, key, receiver) =>
      key === 'now' ? now : Reflect.get(target, key, receiver),
  });
}

async function paint(page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    const animations = document.getAnimations().filter((animation) => {
      const timing = animation.effect?.getComputedTiming();
      return (
        animation.playState === 'running' && timing && timing.endTime < 1800
      );
    });
    await Promise.all(
      animations.map((animation) => animation.finished.catch(() => null)),
    );
    await new Promise((done) =>
      requestAnimationFrame(() => requestAnimationFrame(done)),
    );
  });
}

// Capture matcher outcomes when they settle, including errors caught by the
// flow. A pending promise cannot satisfy a step or leak into the next test.
export function createAssertions(source, currentStep, result) {
  function matchers(target) {
    return new Proxy(target, {
      get(object, key) {
        const value = Reflect.get(object, key);
        if (['not', 'rejects', 'resolves'].includes(key))
          return matchers(value);
        if (
          typeof key !== 'string' ||
          !/^to[A-Z]/.test(key) ||
          typeof value !== 'function'
        )
          return value;
        return (...args) => {
          const assertion = {
            step: currentStep() ?? null,
            matcher: key,
            status: 'pending',
          };
          result.assertions.push(assertion);
          try {
            const response = value.apply(object, args);
            if (response && typeof response.then === 'function') {
              response.then(
                () => {
                  assertion.status = 'passed';
                },
                () => {
                  assertion.status = 'rejected';
                },
              );
            } else {
              assertion.status = 'passed';
            }
            return response;
          } catch (error) {
            assertion.status = 'rejected';
            throw error;
          }
        };
      },
    });
  }
  return new Proxy(source, {
    apply(target, _self, args) {
      return matchers(target(...args));
    },
    get(target, key) {
      if (key === 'poll') return (...args) => matchers(target.poll(...args));
      if (key === 'soft' || key === 'configure' || key === 'extend')
        throw new Error('Use a hard assertion in the current step');
      return Reflect.get(target, key);
    },
  });
}

export function verifySteps(scenario, result) {
  assert.ok(result.steps.length, 'No business steps executed');
  assert.equal(
    new Set(result.steps).size,
    result.steps.length,
    'Duplicate business step',
  );
  assert.deepEqual(
    result.steps,
    scenario.steps,
    'Executed steps differ from the scenario',
  );
  assert.ok(
    result.assertions.every((item) => item.status === 'passed'),
    'Rejected or pending assertion',
  );
  assert.ok(
    result.assertions.some((item) => result.steps.includes(item.step)),
    'No business matcher inside a step',
  );
}

// Bound startup and teardown as well as UI actions. A lost renderer must never
// reserve a browser worker indefinitely or be recorded as a product failure.
export async function runCase(options) {
  let watchdog;
  try {
    return await Promise.race([
      execute(options),
      new Promise((_, reject) => {
        watchdog = setTimeout(() => {
          reject(new Error('Browser session timed out'));
          void options.browser.close().catch(() => {});
        }, 120_000);
      }),
    ]);
  } finally {
    clearTimeout(watchdog);
  }
}

async function execute({
  browser,
  expect,
  route,
  globalResponses,
  shared,
  contract,
  scenario,
  run,
  width,
  height,
  dist,
  onCapture,
  onViewport,
  onFailure,
  root = fileURLToPath(new URL('../../../../../', import.meta.url)),
}) {
  const result = {
    status: 'failed',
    assertions: [],
    steps: [],
    requests: [],
    snapshots: [],
    blocked: [],
    bootstrap: [],
    apifox: [],
    errors: [],
  };
  const origin = shared.origin;
  assert.equal(new URL(origin).hostname, '127.0.0.1');
  const entry =
    scenario.entry ??
    (route.kind === 'fallback' ? '/missing-ui-page' : route.path);
  assert.ok(
    /^\/(?!\/)/.test(entry) && !entry.includes('/:'),
    'Use a concrete entry',
  );
  const broker = createBroker({
    contract,
    scenario,
    dist: realpathSync(dist),
    globalResponses,
    shared,
    result,
    root,
    route,
  });
  const context = await browser.newContext({
    viewport: { width, height },
    colorScheme: 'light',
    deviceScaleFactor: 1,
    locale: shared.language,
    reducedMotion: 'reduce',
    serviceWorkers: 'block',
    timezoneId: shared.timezone,
    acceptDownloads: false,
  });
  const page = await context.newPage();
  let current;
  let failure;
  let rejectionErrors = 0;
  result.rejections = [];
  result.measurements = [];
  let end;
  try {
    page.setDefaultTimeout(8000);
    if (scenario.rejection) {
      assert.equal(scenario.kind, 'defect');
      const { id, step } = scenario.rejection;
      const response = contract.responses[id];
      assert.ok(
        response && response.body && scenario.responses.includes(id) && step,
        'Undeclared rejection source',
      );
      await page.exposeBinding(
        'recordFixtureRejection',
        ({ frame }, reason) => {
          if (
            frame === page.mainFrame() &&
            current === step &&
            broker.lastNonPollId === id &&
            isDeepStrictEqual(reason, response.body)
          ) {
            result.rejections.push(id);
          } else {
            result.errors.push('Unrelated unhandled rejection');
          }
        },
      );
      await page.addInitScript(() => {
        window.addEventListener('unhandledrejection', (event) => {
          void window.recordFixtureRejection(event.reason);
        });
      });
    }
    context.on('weberror', (event) => {
      const error = event.error();
      if (
        scenario.rejection &&
        event.page() === page &&
        current === scenario.rejection.step &&
        error.message === 'Object' &&
        !error.name
      ) {
        rejectionErrors++;
      } else {
        result.errors.push(
          `Page error ${error.name} ${error.message
            .split('\n')[0]
            .slice(0, 120)}`,
        );
      }
    });
    await context.routeWebSocket('**/*', (socket) => {
      result.errors.push('Unexpected WebSocket');
      return socket.close();
    });
    await context.route('**/*', (intercept) => broker.handle(intercept));
    // No native peer negotiation in an offline page replay. HTTP and WebSocket
    // interception alone does not stop a WebRTC peer from connecting over UDP.
    assert.ok(
      ['offer-only', undefined].includes(scenario.webrtc),
      'Unsupported offline peer mode',
    );
    await context.addInitScript((offerOnly) => {
      // A closed-over substitute, with no native peer, network, ICE or media.
      // It can only stage a receive-only offer for a held synthetic response.
      class OfflinePeer {
        constructor() {
          if (!offerOnly)
            throw new Error(
              'Native WebRTC is unavailable in an offline replay',
            );
          this.tracks = [];
          this.connectionState = 'new';
        }
        addTransceiver(kind, init) {
          if (
            !['audio', 'video'].includes(kind) ||
            init?.direction !== 'recvonly'
          ) {
            throw new Error('Unsupported synthetic transceiver');
          }
          this.tracks.push(kind);
        }
        close() {
          this.connectionState = 'closed';
        }
        async createOffer() {
          if (this.connectionState !== 'new' || this.tracks.length === 0)
            throw new Error('Invalid synthetic peer state');
          const media = this.tracks.map(
            (kind) =>
              `m=${kind} 9 UDP/TLS/RTP/SAVPF ${
                kind === 'video' ? '96' : '111'
              }`,
          );
          return { type: 'offer', sdp: ['v=0', ...media, ''].join('\r\n') };
        }
        async setLocalDescription(value) {
          if (value?.type !== 'offer' || this.connectionState !== 'new')
            throw new Error('Invalid offline offer');
          this.localDescription = value;
        }
      }
      for (const name of ['RTCPeerConnection', 'webkitRTCPeerConnection']) {
        if (name in window)
          Object.defineProperty(window, name, {
            value: OfflinePeer,
            configurable: false,
            writable: false,
          });
      }
    }, scenario.webrtc === 'offer-only');
    // Reproducible wall-clock origin, but allow time to advance. Vue compares
    // bubbled key timestamps to listener attachment times. Freezing Date.now()
    // can discard real Enter and Escape events in nested controls.
    assert.ok(validTimerMode(scenario), 'unsupported timer mode');
    if (scenario.paired && scenario.fixedTime)
      await page.clock.setFixedTime(new Date(shared.now));
    else
      await (scenario.timers === 'native'
        ? page.addInitScript(setDateOrigin, Date.parse(shared.now))
        : page.clock.install({ time: new Date(shared.now) }));
    await page.goto(`${origin}/#${entry}`, { waitUntil: 'domcontentloaded' });
    const anonymous = scenario.anonymous ?? route.kind === 'auth';
    if (!anonymous) {
      await page
        .getByRole('textbox', { name: '请输入用户名' })
        .fill(shared.auth.username);
      await page.locator('input[type=password]').fill(shared.auth.password);
      await page.getByRole('button', { name: 'login', exact: true }).click();
    }
    const target = scenario.redirectLogin ? '/auth/login' : entry.split('?')[0];
    await page.waitForURL(
      (url) =>
        url.origin === origin &&
        decodeURI(url.hash.split('?')[0]) === `#${decodeURI(target)}`,
    );
    if (!anonymous) {
      const seen = new Set([
        ...result.bootstrap,
        ...result.requests.map((call) => `${call.method} ${call.path}`),
      ]);
      for (const key of Object.keys(globalResponses))
        assert.ok(seen.has(key), `Missing login request ${key}`);
    }
    const businessExpect = createAssertions(expect, () => current, result);
    const measure = (name, value) => {
      assert.ok(
        current && typeof name === 'string' && name.length > 0,
        'Missing measurement step',
      );
      assert.ok(
        Number.isFinite(value) || typeof value === 'boolean',
        'Measurements are numeric or boolean',
      );
      result.measurements.push({ step: current, name, value });
    };
    const step = async (name, fn) => {
      assert.ok(typeof name === 'string' && name.trim(), 'Missing step name');
      assert.ok(!current, 'Nested or unawaited step');
      assert.ok(!result.checkpoint, 'Defect must be the last checkpoint');
      current = name;
      result.steps.push(name);
      const output = await fn();
      assert.ok(
        result.assertions.every((item) => item.status === 'passed'),
        'Rejected or pending assertion',
      );
      current = undefined;
      return output;
    };
    const capture = async (name, locator) => {
      assert.ok(
        !result.checkpoint,
        'Take evidence before the defect checkpoint',
      );
      assert.equal(
        name,
        scenario.snapshots[result.snapshots.length],
        'Snapshot out of order',
      );
      assert.ok(!result.snapshots.includes(name), `Duplicate capture ${name}`);
      // Vben loads its menu once per login. Let that specific toast exit before
      // capturing the viewport. Leave business errors and feedback untouched.
      await page
        .getByText('加载菜单中...', { exact: true })
        .waitFor({ state: 'hidden' });
      if (locator) await expect(locator).toBeVisible();
      await page.mouse.move(0, 0);
      await paint(page);
      const options = { animations: 'disabled', caret: 'hide' };
      const buffer = await (locator ?? page).screenshot(options);
      await verifyCaptureBounds(locator, scenario.kind, width, height);
      const viewport = locator ? await page.screenshot(options) : buffer;
      await onViewport({ name, buffer: viewport });
      await onCapture({
        name,
        buffer,
        scope: locator ? 'locator' : 'viewport',
      });
      result.snapshots.push(name);
    };
    const defect = async (id, actual, expected) => {
      assert.equal(scenario.kind, 'defect');
      assert.ok(current, 'Defect assertion must be inside a step');
      assert.ok(!result.checkpoint, 'Multiple defect checkpoints');
      assert.deepEqual(
        result.snapshots,
        scenario.snapshots,
        'Capture all evidence first',
      );
      result.checkpoint = {
        id,
        step: current,
        subject: scenario.subject,
        actual,
        expected,
      };
    };
    const timer = new Promise((_, reject) => {
      end = setTimeout(
        () => reject(new Error('Scenario exceeded 90 seconds')),
        90_000,
      );
    });
    // Read back only the synthetic data for an actual request in this job.
    // This can establish defect preconditions without exposing auth secrets.
    const readFixture = (id) => {
      assert.ok(
        broker.calls.some((call) => call.id === id),
        'Fixture not requested',
      );
      return structuredClone(contract.responses[id].body?.data);
    };
    await Promise.race([
      timer,
      run({
        page,
        expect: businessExpect,
        measure,
        readFixture,
        scenario,
        width,
        height,
        capture,
        step,
        origin,
        defect,
        groups: (route.groups ?? []).map((key) => shared.groups[key]),
        release: (id) => broker.release(id),
        calls: broker.calls,
        rejections: result.rejections,
      }),
    ]);
    assert.ok(!current, 'Unfinished step');
    verifySteps(scenario, result);
    assert.ok(result.snapshots.length, 'Missing screenshots');
    assert.deepEqual(result.snapshots, scenario.snapshots, 'Missing captures');
    await paint(page);
  } catch (error) {
    failure = error;
    result.failedStep = current ?? 'entry / capture';
    result.errors.push(error.message.split('\n')[0].slice(0, 220));
    if (onFailure) await onFailure(page, result).catch(() => {});
  } finally {
    clearTimeout(end);
    await broker.drain();
    broker.finish();
    await context.close();
  }
  try {
    if (scenario.rejection) {
      assert.equal(
        rejectionErrors,
        result.rejections.length,
        'Unexpected page rejection',
      );
      assert.ok(result.rejections.length <= 1, 'Multiple rejections');
      assert.equal(
        result.checkpoint?.actual,
        result.rejections.length,
        'Mismatched rejection count',
      );
    }
    result.status = classify(scenario, result, width);
  } catch (error) {
    failure = error;
    result.errors.push(error.message.split('\n')[0].slice(0, 220));
  }
  if (failure || result.status === 'failed') {
    const error = failure ?? new Error(result.errors.join(', '));
    error.result = result;
    throw error;
  }
  return result;
}
