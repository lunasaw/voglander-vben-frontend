import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import process from 'node:process';
import { setTimeout as sleep } from 'node:timers/promises';

import { cloudPlan } from './apifox-cloud-plan.mjs';
import { loadBundledApifox } from './apifox.mjs';
import { digest, parseInput } from './page-suite.mjs';

const indexFile = new URL('apifox-cloud-index.json', import.meta.url);
const base = 'https://m1.apifoxmock.com/m1/6629203-6336767-default';
const selector = 'X-Voglander-Scenario';
const jsonType = 'application/json';
const streamType = 'text/event-stream';
const read = (file) => parseInput(readFileSync(file), 'Apifox input');
const pageKey = (key) => /^(?:page|bootstrap):/.test(key);
const pageRules = (bindings) =>
  new Set(
    Object.keys(bindings)
      .filter((key) => pageKey(key))
      .map((key) => bindings[key]),
  );

// Sort object keys recursively. Preserve array order, primitive types and nulls.
export function canonical(text) {
  return JSON.stringify(parseInput(text, 'Mock JSON'), (_, value) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(
          Object.keys(value)
            .toSorted((a, b) => Number(a > b) - Number(a < b))
            .map((k) => [k, value[k]]),
        )
      : value,
  );
}

// Only selectors are missing from the bundled snapshot. Never copy response
// bodies, login fields or executable metadata into the generated index.
export function makeIndex(bytes, snapshot = loadBundledApifox()) {
  const exportSha256 = digest(bytes);
  assert.equal(exportSha256, snapshot.source.exportSha256);
  const source = parseInput(bytes, 'frozen export');
  const ids = pageRules(snapshot.bindings);
  const selectors = {};
  for (const mock of source.mocks) {
    if (!ids.has(mock.id)) continue;
    const enabled = mock.conditions.filter((c) => c.enable);
    const headers = enabled.filter(
      (c) => c.location === 'header' && c.name === selector,
    );
    const body = enabled.filter((c) => c.location === 'body');
    assert.ok(
      !mock.ipCondition?.enable &&
        enabled.every((c) => c.comparison === 'equal'),
    );
    assert.ok(headers.length === 1 && enabled.length === 1 + body.length);
    // Do not silently lose new request conditions not retained by the lock.
    if (body.length > 0) {
      const rule = snapshot.mocks.find((m) => m.id === mock.id);
      assert.ok(rule?.conditions.length === body.length && body.length === 2);
      assert.ok(
        body.every(
          (c) =>
            ['password', 'username'].includes(c.name) &&
            rule.conditions.some(
              (k) => k.name === c.name && k.value === c.value,
            ),
        ),
      );
    }
    assert.ok(!Object.hasOwn(selectors, mock.id));
    selectors[mock.id] = headers[0].value;
  }
  const index = { exportSha256, selectors };
  validate(index, snapshot);
  return index;
}

export function validate(index, snapshot) {
  const { exportSha256, selectors } = index;
  assert.ok(
    snapshot.source.origin === 'bundled' &&
      exportSha256 === snapshot.source.exportSha256,
    'Wrong frozen export',
  );
  const ids = pageRules(snapshot.bindings);
  assert.equal(
    Object.keys(selectors).length,
    ids.size,
    'Incomplete selector index',
  );
  const seen = new Set();
  for (const id of ids) {
    const value = selectors[id];
    assert.ok(
      typeof value === 'string' &&
        (/^(?:fe37|fe-offline):[-\w:]+$/.test(value) ||
          (/^v287:pair:(?:align:\d+|gb:reject|role:(?:menus|updated))$/.test(
            value,
          ) &&
            snapshot.bindings[value.slice(5)] === id)) &&
        !seen.has(value),
      `Missing or duplicate selector for Mock ${id}`,
    );
    seen.add(value);
  }
}

function loginBody(rule, key, selected) {
  // The bootstrap rule has explicit equal conditions. Interactive login cases
  // have their own synthetic accepted/rejected inputs in the page contract.
  const [, page, id] = key.split(':');
  const values =
    rule.conditions.length > 0
      ? Object.fromEntries(rule.conditions.map((c) => [c.name, c.value]))
      : selected.find((p) => p.route.id === page)?.contract.responses[id]
          ?.exactRequest;
  assert.ok(
    typeof values?.username === 'string' && typeof values.password === 'string',
    'Missing synthetic login input',
  );
  return JSON.stringify({
    username: values.username,
    password: values.password,
  });
}

export function requests(plan, index) {
  const { snapshot, targets, selected } = plan;
  validate(index, snapshot);
  const rules = new Map(snapshot.mocks.map((m) => [m.id, m]));
  const operations = new Map();
  for (const [key, { method, path }] of targets) {
    assert.ok(
      pageKey(key) && ['DELETE', 'GET', 'POST', 'PUT'].includes(method),
    );
    assert.ok(
      /^\/[\w.-]+(?:\/[\w.-]+)*$/.test(path) &&
        !path.split('/').some((s) => s === '.' || s === '..'),
      'Invalid cloud path',
    );
    const {
      apifox: { mockId },
    } = snapshot.response(key, method, path);
    const rule = rules.get(mockId);
    const body =
      path === '/auth/login' ? loginBody(rule, key, selected) : undefined;
    const scenario = index.selectors[mockId];
    const operation = { rule, method, path, body, scenario };
    const prior = operations.get(mockId);
    if (prior)
      assert.ok(
        prior.method === method && prior.path === path && prior.body === body,
        `Conflicting operation for Mock ${mockId}`,
      );
    else operations.set(mockId, operation);
  }
  return [...operations.values()];
}

export function project(plan, bodies) {
  const { snapshot, targets } = plan;
  const { projectId, branchId, version } = snapshot.source;
  const bindings = Object.fromEntries(
    Object.entries(snapshot.bindings).filter(([k]) => targets.has(k)),
  );
  const ids = new Set(Object.values(bindings));
  assert.ok(
    ids.size > 0 &&
      bodies.size === ids.size &&
      Object.keys(bindings).length === targets.size,
  );
  const operations = new Set();
  const mocks = snapshot.mocks
    .filter((m) => ids.has(m.id))
    .map(({ id, apiDetailId, response, replayOnly }) => {
      operations.add(apiDetailId);
      const { code, bodyType, headers } = response;
      const bodyData = bodies.get(id);
      assert.ok(
        typeof bodyData === 'string' &&
          digest(bodyData) === expectedHash(response),
        `Missing or mismatched Mock ${id}`,
      );
      return {
        id,
        apiDetailId,
        replayOnly,
        response: { code, bodyType, bodyData, headers },
      };
    });
  const endpoints = snapshot.endpoints
    .filter((e) => operations.has(e.id))
    .map(({ id, method, path }) => ({ id, method, path }));
  return JSON.stringify({
    projectId,
    branchId,
    version,
    endpoints,
    bindings,
    mocks,
  });
}

function expectedHash({ bodyType, bodyData }) {
  assert.ok(['json', 'raw'].includes(bodyType));
  return digest(bodyType === 'raw' ? bodyData : canonical(bodyData));
}

export function checkHit(rule, result, control) {
  const { code, bodyType } = rule.response;
  const contentType = bodyType === 'raw' ? streamType : jsonType;
  const expected = expectedHash(rule.response);
  assert.ok(
    control.status !== code || digest(control.data) !== expected,
    'Ambiguous default',
  );
  assert.ok(
    result.status === code &&
      result.type === contentType &&
      digest(result.data) === expected,
    'Unexpected cloud response',
  );
}

let nextStart = 0;
async function download({ method, path, body, scenario, rule }, controls) {
  const expectedStatus = controls ? undefined : rule.response.code;
  for (let attempt = 0; attempt < 4; attempt++) {
    if (attempt) await sleep(1000 * 2 ** (attempt - 1));
    const slot = Math.max(Date.now(), nextStart);
    nextStart = slot + 120;
    await sleep(slot - Date.now());
    try {
      const r = await fetch(`${base}${path}`, {
        method,
        ...(body ? { body } : {}),
        headers: {
          [selector]: controls ? '__unmatched__' : scenario,
          'Content-Type': jsonType,
        },
        signal: AbortSignal.timeout(12_000),
        redirect: 'error',
      });
      const { status } = r;
      const bytes = await r.arrayBuffer();
      if (
        status !== expectedStatus &&
        (status === 408 || status === 429 || status >= 500)
      ) {
        if (status === 429) nextStart = Math.max(nextStart, Date.now() + 2000);
        continue;
      }
      // A fallback (e.g. image content) may not be JSON despite its type.
      // A different status already rules it out for every scenario here.
      if (controls && !controls.some((op) => op.rule.response.code === status))
        return { status };
      const text = new TextDecoder('utf-8', {
        fatal: true,
        ignoreBOM: true,
      }).decode(bytes);
      const type = r.headers
        .get('content-type')
        ?.split(';')[0]
        .trim()
        .toLowerCase();
      return { status, type, data: type === jsonType ? canonical(text) : text };
    } catch (error) {
      if (!['AbortError', 'TimeoutError', 'TypeError'].includes(error.name))
        throw error;
    }
  }
  throw new Error('Cloud request failed');
}

export async function fetchProjection(plan, index) {
  const ops = requests(plan, index);
  const groups = Map.groupBy(
    ops,
    ({ method, path, body }) => `${method} ${path} ${digest(body ?? '')}`,
  );
  const queue = [...groups.values()]
    .toSorted((a, b) => b.length - a.length)
    .values();
  const bodies = new Map();
  let failures = 0;
  async function worker() {
    for (const group of queue) {
      let control;
      try {
        control = await download(group[0], group);
      } catch {
        process.stderr.write(
          `Control failed for endpoint ${group[0].rule.apiDetailId}\n`,
        );
        failures += group.length;
        continue;
      }
      for (const op of group) {
        const { rule } = op;
        let result;
        try {
          result = await download(op);
          checkHit(rule, result, control);
          bodies.set(rule.id, result.data);
          if (bodies.size % 50 === 0)
            process.stderr.write(
              `Verified ${bodies.size}/${ops.length} rules\n`,
            );
        } catch {
          failures++;
          process.stderr.write(
            `Failed Mock ${rule.id} endpoint ${rule.apiDetailId} expected ${rule.response.code}, received ${result?.status ?? 'unavailable'}, default ${control.status}\n`,
          );
        }
      }
    }
  }
  await Promise.all(Array.from({ length: 4 }, worker));
  process.stderr.write(
    `Verified ${bodies.size}/${ops.length} rules across ${groups.size} controls; ${failures} failed\n`,
  );
  assert.equal(failures, 0);
  return project(plan, bodies);
}

if (import.meta.main) {
  const [command, path, pageId, ...extra] = process.argv.slice(2);
  try {
    assert.ok(path && extra.length === 0);
    if (command === 'index') {
      assert.ok(!pageId);
      writeFileSync(
        indexFile,
        `${JSON.stringify(makeIndex(readFileSync(path)), null, 2)}\n`,
      );
    } else {
      assert.equal(command, 'fetch');
      const bytes = await fetchProjection(cloudPlan(pageId), read(indexFile));
      writeFileSync(path, bytes, { flag: 'wx', mode: 0o600 });
      process.stdout.write(`${digest(bytes)}\n`);
    }
  } catch (error) {
    process.stderr.write(
      `Apifox ${command === 'index' ? 'index' : 'fetch'} failed (${error.code === 'EEXIST' ? 'output exists' : error.name}).\n`,
    );
    process.exitCode = 1;
  }
}
