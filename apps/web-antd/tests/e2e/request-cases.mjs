import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';

// Browser traffic is scoped to the API prefix by the broker. Only the IDs
// leave the matcher. Never persist the request template, headers or payload.
export function indexRequestCases(rows, bindings, rules) {
  const seen = new Set();
  const cases = new Map();
  for (const {
    id,
    binding,
    mockId,
    endpointId,
    customHttpRequest: r,
  } of rows) {
    assert.ok(
      Number.isSafeInteger(id) && !seen.has(id),
      'Invalid or duplicate request case ID',
    );
    seen.add(id);
    assert.ok(
      Object.hasOwn(bindings, binding) &&
        bindings[binding] === mockId &&
        rules.get(mockId)?.apiDetailId === endpointId,
      `Request case binding mismatch ${id}`,
    );
    const row = normalize(id, r);
    if (!cases.has(binding)) cases.set(binding, []);
    cases.get(binding).push(row);
  }
  return cases;
}

function normalize(id, r) {
  const url = new URL(r.path, 'http://127.0.0.1');
  assert.ok(
    r.path.startsWith('/') && !r.path.startsWith('//') && !url.hash,
    `Invalid case path ${id}`,
  );
  url.searchParams.sort();
  const { requestBody, auth } = r;
  assert.ok(
    ['application/json', 'none'].includes(requestBody.type),
    `Unsupported case body ${id}`,
  );
  assert.ok(
    ['bearer', 'noauth'].includes(auth.type),
    `Unsupported case auth ${id}`,
  );
  return {
    id,
    method: r.method.toUpperCase(),
    path: url.pathname,
    query: url.searchParams.toString(),
    body:
      requestBody.type === 'none' ? undefined : JSON.parse(requestBody.data),
    bearer:
      auth.type === 'bearer' ||
      r.parameters.header.some(
        (h) =>
          h.enable !== false &&
          h.name.toLowerCase() === 'authorization' &&
          h.value.startsWith('Bearer '),
      ),
    headers: r.parameters.header
      .filter(
        (h) => h.enable !== false && h.name.toLowerCase() !== 'authorization',
      )
      .map((h) => [h.name.toLowerCase(), h.value]),
  };
}

// Apifox scenarios may share the same HTTP exchange across multiple steps.
// Record the matching step IDs, without inferring that the browser executed
// the whole server-side scenario or replayed a request more than once.
export function indexScenarioSteps(scenarios, bindings, rules) {
  const steps = new Map();
  if (scenarios.length === 0) return steps;
  const data = (key) =>
    JSON.parse(rules.get(bindings[key]).response.bodyData).data;
  const variables = {
    p287RoleId: () => data('pair:role:list').items[0].id,
    p287Task: () => data('pair:vision:created').id,
  };
  for (const scenario of scenarios) {
    for (const step of scenario.steps) {
      if (step.disable || step.type !== 'customHttp') continue;
      const request = step.customHttpRequest;
      const suffix = request.name.match(/ · (\d+)$/);
      if (!suffix) continue;
      const mockId = Number(suffix[1]);
      assert.ok(rules.has(mockId), `Missing scenario Mock ${mockId}`);
      const path = request.path.replaceAll(/\{\{(\w+)\}\}/g, (all, key) =>
        Object.hasOwn(variables, key)
          ? encodeURIComponent(variables[key]())
          : all,
      );
      if (path.includes('{{') || request.requestBody.data?.includes('{{'))
        continue;
      const id = { scenarioId: scenario.id, stepId: step.id };
      const row = normalize(id, { ...request, path });
      if (!steps.has(mockId)) steps.set(mockId, []);
      steps.get(mockId).push(row);
    }
  }
  return steps;
}

export const uuidV4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// A shared response alone does not imply the same business request. Match
// each query value, field and header. A browser-generated idempotency key may
// vary per operation, while the UI flow also verifies its reuse on a retry.
export function matchingCaseIds(
  cases,
  method,
  url,
  body,
  headers,
  prefix = '/api',
) {
  if (!cases?.length || !url.pathname.startsWith(`${prefix}/`)) return [];
  const query = new URLSearchParams(url.search);
  query.sort();
  return cases
    .filter(
      (c) =>
        c.method === method &&
        c.path === url.pathname.slice(prefix.length) &&
        c.query === query.toString() &&
        isDeepStrictEqual(c.body, body) &&
        (c.bearer
          ? /^Bearer \S+$/.test(headers.authorization)
          : headers.authorization === undefined) &&
        c.headers.every(([name, value]) =>
          name === 'idempotency-key'
            ? uuidV4.test(headers[name])
            : headers[name] === value,
        ),
    )
    .map((c) => c.id);
}

export function receipt(item, method, url, body, headers, prefix) {
  const code = item.body?.code;
  return {
    ...item.apifox,
    status: item.status,
    ...(code !== undefined && { code }),
    matchingSteps: matchingCaseIds(
      item.scenarioSteps,
      method,
      url,
      body,
      headers,
      prefix,
    ),
    requestCaseIds: matchingCaseIds(
      item.requestCases,
      method,
      url,
      body,
      headers,
      prefix,
    ),
  };
}
