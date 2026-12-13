import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import process from 'node:process';

import { loadApifox } from '../apifox.mjs';
import { digest } from '../page-suite.mjs';
import { origin, verifyType } from './check.mjs';
import { registry } from './registry.mjs';

export function snapshot(sha = process.env.VOG_APIFOX_SHA256) {
  assert.match(sha ?? '', /^[a-f0-9]{64}$/, 'A pinned SHA-256 is required');
  const file = process.env.VOG_APIFOX_CONTRACT;
  const frozen = loadApifox(file, sha);
  const bytes = readFileSync(file);
  assert.equal(digest(bytes), sha, 'Apifox SHA-256 changed while reading');
  const {
    scenarioIndex,
    schemas = [],
    pairedScenarios = [],
    requestCases = [],
    requestVariables = [],
    promotions = {},
    promotionSources = {},
  } = JSON.parse(bytes);
  const requests = new Map();
  for (const group of [...scenarioIndex, ...pairedScenarios]) {
    for (const {
      endpointId,
      number,
      disable,
      customHttpRequest: q,
      binding,
    } of group.steps) {
      if (disable || !q) continue;
      const entries = requests.get(endpointId) ?? [];
      entries.push({ q, binding, ref: [group.id, number] });
      requests.set(endpointId, entries);
    }
  }
  const definitions = new Map(
    schemas.map((s) => [`#/definitions/${s.id}`, s.jsonSchema]),
  );
  function expand(schema, active = new Set()) {
    if (!schema || typeof schema !== 'object') return schema;
    if (Array.isArray(schema)) return schema.map((s) => expand(s, active));
    if (schema.$ref) {
      const { $ref, ...local } = schema;
      assert.ok(definitions.has($ref), `Unknown Apifox definition ${$ref}`);
      if (active.has($ref)) return local;
      return expand(
        { ...definitions.get($ref), ...local },
        new Set([...active, $ref]),
      );
    }
    return Object.fromEntries(
      Object.entries(schema).map(([k, v]) => [k, expand(v, active)]),
    );
  }
  return {
    ...frozen,
    requests,
    requestCases,
    requestVariables,
    promotions,
    promotionSources,
    expand,
  };
}

function parseBody(q) {
  if (q.requestBody.type !== 'application/json' || !q.requestBody.data)
    return undefined;
  try {
    return JSON.parse(q.requestBody.data);
  } catch {
    // An unresolved numeric variable is not a JSON number. No script execution.
    return undefined;
  }
}

function parameters(items) {
  return Object.fromEntries(
    (items ?? [])
      .filter((x) => x.enable !== false)
      .map((x) => [x.name, x.value]),
  );
}

function split(template, path) {
  const parts = path.split('/');
  const fields = {};
  for (const [i, part] of template.split('/').entries()) {
    const variable = /^\{(\w+)\}(.*)$/.exec(part);
    if (!variable) continue;
    const value = parts[i]?.slice(0, parts[i].length - variable[2].length);
    if (value) fields[variable[1]] = decodeURIComponent(value);
  }
  return fields;
}

// Pick a reproducible request from this endpoint. Prefer populated JSON or
// form fields, a concrete URL and a step with business context. Never run
// pre/post processors and never forward a recorded platform token.
function choose(row, requests, operation) {
  const options = [];
  for (const { q, ref, binding } of requests.get(row.id) ?? []) {
    if (q.method.toUpperCase() !== row.method || !q.path.startsWith('/'))
      continue;
    const [path, search] = q.path.split('?');
    const fields = split(row.path, path);
    const query = {
      ...Object.fromEntries(new URLSearchParams(search)),
      ...parameters(q.parameters?.query),
    };
    const form = parameters(q.requestBody.parameters);
    const headers = parameters(q.parameters?.header);
    const body = parseBody(q);
    const payload = body ?? form;
    const keys = Object.keys(payload);
    const preferred =
      row.id === 547_546_682
        ? !body?.bindings?.length
        : row.id !== 547_546_683 || body?.bindings?.length;
    const affinity =
      (row.id === 547_546_941 && body?.configType !== undefined) ||
      (row.id === 547_546_676 &&
        fields.key === 'pythonPluginManagementEnabled');
    const schema = operation.requestBody.jsonSchema;
    const declared = Object.keys(schema?.properties ?? {});
    const unknown =
      declared.length > 0
        ? keys.filter((k) => !declared.includes(k)).length
        : 0;
    const required = Array.isArray(schema?.required) ? schema.required : [];
    const missing = required.filter((k) => !keys.includes(k)).length;
    const direct =
      row.id === 468_952_860 && keys.length === 1 && keys[0] === 'id';
    const populated = row.id === 547_546_685 && body?.password;
    const mismatch = body === undefined ? 0 : verifyType(body, schema).length;
    const score =
      -20 * mismatch +
      (direct || populated ? 15 : 0) -
      unknown * 10 -
      missing * 20 +
      (affinity ? 100 : 0) +
      (preferred ? 1000 : 0) +
      (body !== undefined || form.file ? 100 : 0) +
      (keys.length > 0 ? 50 : 0) +
      (headers['Idempotency-Key'] ? 20 : 0) +
      (q.path.includes('{{') ? 0 : 10) +
      (headers.Authorization ? 4 : 0) +
      20 * Object.keys(query).length +
      Math.min(keys.length, 8);
    options.push({
      ref,
      binding,
      fields,
      query,
      body,
      form,
      score,
      node: headers['X-Node-Key'],
      lastEvent: headers['Last-Event-ID'],
      key: headers['Idempotency-Key'],
    });
  }
  return (
    options.toSorted((a, b) => b.score - a.score)[0] ?? {
      fields: {},
      query: {},
      form: {},
    }
  );
}

function mediaHeaders(response, mock) {
  const headers = Object.fromEntries(
    mock.response.headers.map((h) => [h.key.toLowerCase(), h.value]),
  );
  if (
    headers['content-transfer-encoding'] === 'base64' ||
    headers['x-fixture-sha256']
  ) {
    assert.equal(headers['content-transfer-encoding'], 'base64');
    assert.match(headers['x-fixture-sha256'] ?? '', /^[a-f0-9]{64}$/);
    response.base64 = true;
    response.sha256 = headers['x-fixture-sha256'];
  }
}

function requestCase(row, item, source, mocks) {
  const {
    id: caseId,
    binding: key,
    mockId,
    endpointId,
    customHttpRequest: q,
  } = item;
  assert.ok(Number.isSafeInteger(caseId), 'Invalid request case ID');
  assert.equal(row.id, endpointId, 'Request case endpoint mismatch');
  assert.equal(
    source.bindings[key],
    mockId,
    `Wrong request case binding ${caseId}`,
  );
  const mock = mocks.get(mockId);
  assert.equal(
    mock?.apiDetailId,
    endpointId,
    `Wrong request case Mock ${caseId}`,
  );
  assert.equal(
    q.method.toUpperCase(),
    row.method,
    `Wrong request case method ${caseId}`,
  );
  assert.ok(
    ['bearer', 'noauth'].includes(q.auth?.type),
    'Unsupported case authorization',
  );
  assert.ok(
    ['application/json', 'none'].includes(q.requestBody?.type),
    'Unsupported case payload',
  );
  // Keep the case oracle separate from the client inputs. Object conversion
  // and parameter adaptation lose multiplicity and cannot define the check.
  const requestContract = {
    auth: q.auth.type,
    query: [...new URL(q.path, origin).searchParams],
    body: q.requestBody.type,
  };
  const response = source.response(key, row.method, q.path.split('?')[0]);
  mediaHeaders(response, mock);
  const input = choose(
    row,
    new Map([[row.id, [{ q, binding: key }]]]),
    row.endpoint,
  );
  assert.ok(input.binding, `Unusable request case ${caseId}`);
  if (q.requestBody?.type === 'application/json' && q.requestBody.data) {
    assert.notEqual(
      input.body,
      undefined,
      `Invalid request case JSON ${caseId}`,
    );
  }
  return {
    ...row,
    caseId,
    requestContract,
    key,
    response,
    input,
    provenance: provenance(mock.name),
  };
}

function indexRegistry() {
  const index = new Map();
  for (const [file, entries] of Object.entries(registry)) {
    for (const [id, entry] of Object.entries(entries)) {
      assert.ok(!index.has(+id), `Duplicate client registration ${id}`);
      const [fn, args] = String(entry).split(' ');
      index.set(+id, { file, entry, fn, args: args?.split(',') ?? [] });
    }
  }
  return index;
}

function provenance(name) {
  if (name.includes('合成请求来源')) return 'upstream';
  if (name.includes('候选·')) return 'candidate';
  if (name.includes('启用条件待验')) return 'conditional';
  if (name.includes('正式验收')) return 'paired';
  if (
    name.includes('前端防御') ||
    name.includes('历史差异') ||
    name.includes('历史复现')
  )
    return 'defensive';
  if (name.includes('手动预览')) return 'preview';
  if (name.includes('合成媒体')) return 'synthetic-media';
  return 'replay';
}

export function catalog(source) {
  const operations = new Map(source.endpoints.map((e) => [e.id, e]));
  const mocks = new Map(source.mocks.map((m) => [m.id, m]));
  const registryIndex = indexRegistry();
  const byId = new Map();
  for (const route of source.preview.routes) {
    const { id, key, method, path } = route;
    assert.ok(!byId.has(id), `Duplicate preview ID ${id}`);
    const client = registryIndex.get(id);
    assert.ok(client, `Missing client for endpoint ${id}`);
    const endpoint = source.expand(operations.get(id));
    const response = source.response(key, method, path);
    const mock = mocks.get(response.apifox.mockId);
    assert.equal(mock.apiDetailId, id);
    assert.equal(endpoint.path, path);
    const input = choose(route, source.requests, endpoint);
    byId.set(id, {
      ...route,
      ...client,
      endpoint,
      response,
      input,
      provenance: provenance(mock.name),
    });
  }
  assert.equal(
    byId.size,
    registryIndex.size,
    'Missing Apifox preview operations',
  );
  const resolve = resolver(source.requestVariables, mocks);
  const explicit = [];
  const seen = new Set();
  for (const item of source.requestCases) {
    const route = byId.get(item.endpointId);
    if (!route) continue; // Backend-only operations have no client registration.
    assert.ok(!seen.has(item.id), `Duplicate request case ID ${item.id}`);
    seen.add(item.id);
    const sample = requestCase(route, item, source, mocks);
    explicit.push(sample);
    // Concrete requests and scenario-backed previews have independent jobs.
    // Keep a scenario URL when its variables resolve against this snapshot.
    // Replacing it with the first literal case would silently drop the test
    // of the dynamic identifier, even when both URLs resolve to the same ID.
    if (route.input.caseSource) continue;
    const probe = structuredClone(route.input);
    resolve(probe);
    if (probe.variables?.length && !hasSymbolicInput(probe)) continue;
    route.input = {
      ...structuredClone(sample.input),
      caseSource: sample.caseId,
    };
  }
  const projected = new Map(
    explicit.map((item) => [item.id, item.response.body]),
  );
  const data = (id) => {
    const body = byId.get(id).response.body;
    return body?.data ?? body;
  };
  const token = data(468_952_853).accessToken;
  assert.ok(
    typeof token === 'string' && token.length > 0,
    'Missing Apifox login sample',
  );
  for (const row of [...byId.values(), ...explicit]) {
    fillInputs(row, data, byId, projected, explicit, resolve);
    row.input.token = row.fn === 'loginApi' ? undefined : token;
  }
  return [...byId.values(), ...explicit];
}

// These are projections of other fields in this same frozen export. References
// are kept separately in the report. They do not represent a business chain.
function fillInputs(row, data, byId, projected, explicit, resolve) {
  const { id, input: x, path } = row;
  const refs = [];
  const use = (sourceId, value) => {
    if (value !== undefined) refs.push(sourceId);
    return value;
  };
  if (!row.caseId && path.endsWith('/getPage')) {
    const { page, size } = byId.get(468_952_876).input.fields;
    x.query.page ??= use(468_952_876, page);
    x.query.size ??= use(468_952_876, size);
  }
  if (path.startsWith('/zlm/api'))
    x.node ??= use(468_965_169, byId.get(468_965_169).input.node);
  if (path.startsWith('/tianyan/v1/')) {
    if (path.includes('{taskId}'))
      x.fields.taskId ??= use(547_581_510, data(547_581_510).taskId);
    if (path.includes('{evidenceId}'))
      x.fields.evidenceId ??= use(
        547_579_769,
        data(547_579_769).items[0]?.evidenceId,
      );
    if (path.includes('{code}'))
      x.fields.code ??= use(547_579_768, data(547_579_768).items[0]?.code);
    if (id === 547_581_507)
      x.query.q ??= use(547_581_507, data(547_581_507).items[0]?.label);
    if (path.includes('{ticket}')) {
      const open = explicit.find(
        (candidate) =>
          candidate.id === 547_581_461 &&
          candidate.response.body?.data?.mediaUrl ===
            `/api${path.replace('{ticket}', x.fields.ticket)}`,
      );
      x.media = use(
        547_581_461,
        open?.response.body.data.mediaUrl ?? data(547_581_461).mediaUrl,
      );
      x.openCase = open?.caseId;
      x.fields.ticket ??= x.media?.split('/').at(-1);
    }
  }
  if (path.startsWith('/api/v1/vision/plugins/tasks/')) {
    if (path.includes('{task}'))
      x.fields.task ??= use(547_579_746, data(547_579_746).id);
    if (path.includes('/events')) {
      x.event = use(
        547_579_748,
        projected.get(547_579_748)?.events[0] ?? data(547_579_748).events[0],
      );
      if (id === 547_581_534)
        x.grant = use(547_581_533, projected.get(547_581_533));
      if (path.includes('{cursor}')) x.fields.cursor ??= x.event?.cursor;
    }
  }
  if (path.startsWith('/api/v1/synthetic-vision/')) {
    if (path.includes('/face/{id}')) {
      x.fields.id ??= use(547_581_468, data(547_581_468).id);
      if (path.includes('{camera}'))
        x.fields.camera ??= use(
          547_581_468,
          data(547_581_468).events[0]?.camera,
        );
    }
    if (path.includes('/tasks/{id}')) {
      x.fields.id ??= use(547_581_480, data(547_581_480).id);
      if (path.includes('{execution}'))
        x.fields.execution ??= use(
          547_581_528,
          data(547_581_528).items[0]?.executionId,
        );
      if (path.includes('{event}'))
        x.fields.event ??= use(
          547_581_481,
          data(547_581_481).items[0]?.eventId,
        );
    }
    if (path.includes('/evidence/{id}'))
      x.fields.id ??= use(547_581_468, data(547_581_468).events[0]?.evidence);
    if (/\/(?:offline|online)\/\{id\}$/.test(path))
      x.fields.id ??= use(id, data(id).id);
    if (id === 547_581_467)
      x.subject = use(547_581_468, data(547_581_468).subject);
    if (id === 547_581_474)
      x.enabled = use(547_581_475, data(547_581_475).enabled);
  }
  if (id === 468_952_922) x.topics = use(469_366_482, data(469_366_482).topics);
  if (id === 547_579_766) x.query.after ??= use(id, data(id).nextAfter);
  if (id === 547_546_925)
    x.upload = use(547_547_052, byId.get(547_547_052).response.text);
  if (id === 547_546_918)
    x.audio = use(547_546_917, byId.get(547_546_917).response.text);
  x.action = row.endpoint.requestBody.jsonSchema?.properties?.action?.enum?.[0];
  x.kind = row.endpoint.requestBody.jsonSchema?.properties?.kind?.enum?.[0];
  if (!row.caseId && !x.caseSource) {
    // Apifox scenarios may use {{id}} from an earlier create step. For an
    // isolated request take the typed ID from a matching same-version read.
    const entity = new Map([
      [468_952_822, 468_952_822],
      [468_952_824, 468_952_822],
      [468_952_825, 468_952_822],
      [468_952_842, 547_546_932],
      [468_952_845, 547_546_932],
      [468_952_858, 468_952_862],
      [468_952_860, 468_952_862],
      [468_952_880, 468_952_870],
      [468_952_881, 468_952_870],
      [468_952_885, 468_952_870],
      [468_952_898, 468_952_896],
      [468_952_900, 468_952_896],
      [468_952_904, 468_952_896],
      [468_952_906, 468_952_896],
      [468_952_909, 468_952_907],
      [468_952_911, 468_952_907],
      [468_952_916, 468_952_907],
      [468_952_918, 468_952_907],
      [547_546_724, 547_546_949],
      [547_546_727, 547_546_951],
      [547_546_751, 468_952_896],
    ]).get(id);
    if (entity) {
      const read = data(entity);
      const identifier = read?.items?.[0]?.id ?? read?.id;
      const replace = (value) =>
        typeof value === 'string' &&
        /^\{\{\w+\}\}$/.test(value) &&
        Number.isSafeInteger(identifier)
          ? use(entity, identifier)
          : value;
      const bindId = (item) =>
        item && typeof item === 'object' && Object.hasOwn(item, 'id')
          ? { ...item, id: replace(item.id) }
          : replace(item);
      x.body = Array.isArray(x.body) ? x.body.map(bindId) : bindId(x.body);
      if (x.fields.id) x.fields.id = String(replace(x.fields.id));
    }
    if (
      row.args.includes('deviceId') &&
      x.body?.channelId &&
      !row.endpoint.requestBody.jsonSchema?.properties?.channelId &&
      !row.args.includes('channelId')
    ) {
      x.adaptation = 'positional-parameters';
    }
    if (
      (row.fn === 'logoutApi' || row.fn === 'deleteImageAsset') &&
      x.body &&
      Object.keys(x.body).length === 0
    ) {
      x.adaptation = 'optional-empty-object';
    }
  }
  resolve(x);
  x.refs = [...new Set(refs)];
  x.pathname = path.replaceAll(/\{(\w+)\}/g, (whole, k) =>
    x.fields[k] ? encodeURIComponent(x.fields[k]) : whole,
  );
  x.symbolic = hasSymbolicInput(x);
}

function hasSymbolicInput(x) {
  return JSON.stringify([x.fields, x.query, x.body, x.key, x.node]).includes(
    '{{',
  );
}

// Accept field selectors, the two declared time conversions and literal
// values only. Never evaluate exported script text or log a resolved value.
function resolveVariable(item, mocks) {
  const mock = mocks.get(item.mockId);
  const valid = /^[a-zA-Z_]\w*(?:\[\d+\]|\.[a-zA-Z_]\w*)*$/;
  assert.ok(
    mock?.response.bodyType === 'json' && valid.test(item.selector),
    `Invalid variable source ${item.name}`,
  );
  let result = JSON.parse(mock.response.bodyData);
  for (const field of item.selector.match(/\w+/g)) {
    assert.ok(
      result && Object.hasOwn(result, field),
      `Missing variable source ${item.name}`,
    );
    result = result[field];
  }
  const offset = item.source.match(/ISO8601\(([+-]\d+)ms\)$/);
  if (offset) {
    assert.ok(Number.isSafeInteger(result), `Invalid source time ${item.name}`);
    result = new Date(result + Number(offset[1])).toISOString();
  } else if (item.source.endsWith('String(ms)')) {
    result = String(result);
  }
  assert.ok(
    Object.is(result, item.value),
    `Variable source mismatch ${item.name}`,
  );
  return result;
}

function resolver(variables, mocks) {
  const bindings = new Map();
  for (const item of variables) {
    const key = `${item.scenarioId ?? '*'}:${item.name}`;
    assert.ok(
      typeof item.name === 'string' && /^\w+$/.test(item.name),
      'Invalid variable name',
    );
    assert.ok(!bindings.has(key), `Duplicate variable ${key}`);
    assert.ok(
      item.source &&
        ['boolean', 'number', 'string'].includes(typeof item.value),
      `Missing variable value or provenance for ${key}`,
    );
    bindings.set(key, resolveVariable(item, mocks));
  }
  // Ephemeral placeholders model test-runner secret injection. These never
  // enter snapshots, generated bundle code, reports or environment variables.
  const runtime = new Map(
    ['qaPassword', 'qaCameraPassword'].map((name) => [
      name,
      randomBytes(16).toString('hex'),
    ]),
  );
  return (input) => {
    const resolved = new Set();
    const injected = new Set();
    function substitute(source) {
      if (typeof source === 'string') {
        return source.replaceAll(/\{\{(\w+)\}\}/g, (literal, name) => {
          if (runtime.has(name)) {
            injected.add(name);
            return runtime.get(name);
          }
          const scoped = `${input.ref?.[0]}:${name}`;
          const global = `*:${name}`;
          const key = bindings.has(scoped) ? scoped : global;
          if (!bindings.has(key)) return literal;
          resolved.add(name);
          return String(bindings.get(key));
        });
      }
      if (Array.isArray(source))
        return source.map((entry) => substitute(entry));
      if (source && typeof source === 'object')
        return Object.fromEntries(
          Object.entries(source).map(([k, v]) => [k, substitute(v)]),
        );
      return source;
    }
    for (const key of ['fields', 'query', 'body', 'key', 'node'])
      input[key] = substitute(input[key]);
    if (resolved.size > 0)
      input.variables = [...resolved].toSorted((a, b) => a.localeCompare(b));
    if (injected.size > 0)
      input.injected = [...injected].toSorted((a, b) => a.localeCompare(b));
  };
}

// A candidate is an additional independent replay. Keep the frozen preview
// untouched even where a page or sample alias shares the operation.
export function promoted(source, rows) {
  const mocks = new Map(source.mocks.map((m) => [m.id, m]));
  return rows
    .filter((row) => !row.caseId)
    .map((row) => {
      const canonical = `preview:${row.id}`;
      const previous = Object.hasOwn(source.promotions, canonical)
        ? canonical
        : row.key;
      const key = source.promotions[previous];
      const candidate = { ...row, promotionSuite: true };
      if (!key) return candidate;
      assert.equal(
        mocks.get(source.bindings[previous])?.apiDetailId,
        row.id,
        'Wrong original promotion endpoint',
      );
      const response = source.response(key, row.method, row.path);
      const mock = mocks.get(response.apifox.mockId);
      assert.equal(mock.apiDetailId, row.id, 'Wrong candidate endpoint');
      mediaHeaders(response, mock);
      assert.ok(
        source.promotionSources[previous],
        `Missing promotion source for ${previous}`,
      );
      return {
        ...candidate,
        key,
        response,
        promotedFrom: previous,
        provenance: provenance(mock.name),
      };
    });
}
