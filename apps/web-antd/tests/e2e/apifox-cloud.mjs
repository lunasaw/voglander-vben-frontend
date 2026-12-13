import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import process from 'node:process';
import { setTimeout as sleep } from 'node:timers/promises';

import { digest, parseInput } from './page-suite.mjs';

const indexFile = new URL('apifox-cloud-index.json', import.meta.url);
const base = 'https://m1.apifoxmock.com/m1/6629203-6336767-default';
const selector = 'X-Voglander-Scenario';
const jsonType = 'application/json';
const read = (file) => parseInput(readFileSync(file), 'Apifox input');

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

function loginBody() {
  const { username, password } = read(
    new URL('pages/shared.json', import.meta.url),
  ).auth;
  return canonical(JSON.stringify({ username, password }));
}

export function project(index, bodies) {
  const { projectId, branchId, version, endpoints, bindings } = index;
  const mocks = index.rules.map(({ id, apiDetailId, code, sha256 }) => {
    const bodyData = bodies.get(id);
    assert.ok(
      bodyData && digest(bodyData) === sha256,
      `Mock ${id}: JSON mismatch`,
    );
    return {
      id,
      apiDetailId,
      response: {
        code,
        bodyType: 'json',
        bodyData,
        headers: [{ key: 'Content-Type', value: jsonType }],
      },
    };
  });
  return JSON.stringify({
    projectId,
    branchId,
    version,
    endpoints,
    bindings,
    mocks,
  });
}

// Generate only the operation identities, rule selectors and fingerprints.
// Never persist the login fields or any response data in the public index.
export function makeIndex(bytes) {
  const source = parseInput(bytes, 'frozen export');
  const { projectId, branchId, version } = source;
  const bindings = Object.fromEntries(
    Object.entries(source.bindings).filter(([key]) =>
      /^(?:page|bootstrap):SystemDept:/.test(key),
    ),
  );
  const ids = new Set(Object.values(bindings));
  const bodies = new Map();
  const rules = source.mocks
    .filter((m) => ids.has(m.id))
    .map((m) => {
      const { id, apiDetailId, response } = m;
      assert.ok(!m.ipCondition?.enable && response.bodyType === 'json');
      assert.equal(
        response.headers.find((h) => h.key.toLowerCase() === 'content-type')
          ?.value,
        jsonType,
      );
      const enabled = m.conditions.filter((c) => c.enable);
      assert.ok(enabled.every((c) => c.comparison === 'equal'));
      const headers = enabled.filter(
        (c) => c.location === 'header' && c.name === selector,
      );
      const body = enabled.filter((c) => c.location === 'body');
      assert.ok(headers.length === 1 && enabled.length === 1 + body.length);
      const rule = {
        id,
        apiDetailId,
        scenario: headers[0].value,
        code: response.code,
      };
      if (body.length > 0) {
        const data = Object.fromEntries(body.map((c) => [c.name, c.value]));
        assert.ok(
          body.length === 2 && canonical(JSON.stringify(data)) === loginBody(),
        );
        rule.requestSha256 = digest(loginBody());
      }
      bodies.set(id, canonical(response.bodyData));
      return { ...rule, sha256: digest(bodies.get(id)) };
    });
  const operations = new Set(rules.map((r) => r.apiDetailId));
  const endpoints = source.endpoints
    .filter((e) => operations.has(e.id))
    .map(({ id, method, path }) => ({ id, method, path }));
  const index = {
    projectId,
    branchId,
    version,
    sourceSha256: digest(bytes),
    bindings,
    endpoints,
    rules,
  };
  validate(index);
  return { ...index, projectionSha256: digest(project(index, bodies)) };
}

export function validate(index) {
  const { projectId, branchId, endpoints, bindings, rules } = index;
  assert.ok(
    projectId === 6_629_203 && branchId === 6_336_767,
    'Wrong project or branch',
  );
  assert.ok(
    Object.keys(bindings).length === 33 &&
      rules.length === 13 &&
      endpoints.length === 6,
    'Unexpected SystemDept scope',
  );
  assert.ok(new Set(Object.values(bindings)).size === rules.length);
  assert.ok(new Set(rules.map((r) => r.id)).size === rules.length);
  assert.ok(new Set(rules.map((r) => r.apiDetailId)).size === endpoints.length);
  const seen = new Set();
  for (const r of rules) {
    const endpoint = endpoints.find((e) => e.id === r.apiDetailId);
    assert.ok(
      endpoint && Object.values(bindings).includes(r.id),
      'Unbound rule',
    );
    assert.ok(
      ['get', 'post'].includes(endpoint.method) &&
        /^\/[a-z]+(?:\/[a-z]+)*$/.test(endpoint.path),
      'Unexpected operation',
    );
    assert.ok(
      typeof r.scenario === 'string' &&
        /^(?:fe37:bootstrap:|fe-offline:page:SystemDept:)[-\w:]+$/.test(
          r.scenario,
        ) &&
        !seen.has(r.scenario),
      'Invalid or duplicate selector',
    );
    seen.add(r.scenario);
    if (endpoint.path === '/auth/login') {
      assert.ok(
        endpoint.method === 'post' && r.requestSha256 === digest(loginBody()),
        'Login conditions changed',
      );
    } else assert.ok(!r.requestSha256, 'Unexpected body conditions');
  }
}

async function download(endpoint, scenario) {
  const { method, path } = endpoint;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) await sleep(500 * attempt);
    try {
      const response = await fetch(base + path, {
        method,
        headers: { [selector]: scenario, 'Content-Type': jsonType },
        body: path === '/auth/login' ? loginBody() : undefined,
        redirect: 'error',
        signal: AbortSignal.timeout(12_000),
      });
      const { status, headers } = response;
      const text = await response.text();
      if (status === 408 || status === 429 || status >= 500) continue;
      assert.ok(
        headers.get('content-type')?.split(';')[0].trim().toLowerCase() ===
          jsonType,
      );
      return { status, data: canonical(text) };
    } catch (error) {
      if (!['AbortError', 'TimeoutError', 'TypeError'].includes(error.name))
        throw error;
    }
  }
  throw new Error('Cloud Mock unavailable');
}

export function checkHit(rule, status, hash, control) {
  const { id, code, sha256 } = rule;
  assert.ok(
    control.status !== code || control.hash !== sha256,
    `Mock ${id}: ambiguous default`,
  );
  assert.ok(
    status === code && hash === sha256,
    `Mock ${id}: response mismatch`,
  );
}

export async function fetchProjection(index) {
  validate(index);
  const bodies = new Map();
  for (const endpoint of index.endpoints) {
    const rules = index.rules.filter((r) => r.apiDetailId === endpoint.id);
    // Cloud returns HTTP 200 even for an unmatched selector. Reject any target
    // indistinguishable from the default response on this operation.
    const fallback = await download(endpoint, '__unmatched__');
    const control = { status: fallback.status, hash: digest(fallback.data) };
    for (const rule of rules) {
      const { id, scenario } = rule;
      const { status, data } = await download(endpoint, scenario);
      checkHit(rule, status, digest(data), control);
      bodies.set(id, data);
      process.stderr.write(`Verified Mock ${id} · HTTP ${status}\n`);
    }
  }
  const bytes = project(index, bodies);
  assert.equal(
    digest(bytes),
    index.projectionSha256,
    'Frozen projection mismatch',
  );
  return bytes;
}

if (import.meta.main) {
  const [command, path, ...extra] = process.argv.slice(2);
  try {
    assert.ok(path && extra.length === 0);
    if (command === 'index') {
      const index = makeIndex(readFileSync(path));
      writeFileSync(indexFile, `${JSON.stringify(index, null, 2)}\n`);
    } else {
      assert.equal(command, 'fetch');
      const bytes = await fetchProjection(read(indexFile));
      writeFileSync(path, bytes, { flag: 'wx', mode: 0o600 });
      process.stdout.write(`${digest(bytes)}\n`);
    }
  } catch (error) {
    // Do not echo API payloads, credentials, URLs, or output paths to CI.
    process.stderr.write(
      `Apifox ${command === 'index' ? 'index' : 'fetch'} failed (${error.code === 'EEXIST' ? 'output exists' : error.name}).\n`,
    );
    process.exitCode = 1;
  }
}
