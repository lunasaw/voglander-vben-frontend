import { Buffer } from 'node:buffer';
import { isDeepStrictEqual } from 'node:util';

import { digest } from '../page-suite.mjs';

export const origin = 'https://client-contract.invalid';

export function verifyPath(row, method, address) {
  const url = new URL(address, origin);
  const issues = [];
  if (url.origin !== origin || url.username || url.password)
    issues.push('origin');
  if (method !== row.method) issues.push('method');
  const segments = (path) =>
    path.split('/').map((part) => decodeURIComponent(part));
  if (
    !isDeepStrictEqual(
      segments(url.pathname),
      segments(`/api${row.input.pathname}`),
    ) ||
    url.hash
  )
    issues.push('path');
  return issues;
}

export function verifyType(value, schema, field = '$') {
  if (!schema || Object.keys(schema).length === 0) return [];
  if (value === null && schema.nullable) return [];
  const issues = [];
  let actual = value === null ? 'null' : typeof value;
  if (Array.isArray(value)) actual = 'array';
  const accepted = [schema.type].flat().filter(Boolean);
  if (
    accepted.length > 0 &&
    !accepted.includes(actual) &&
    !(accepted.includes('integer') && Number.isInteger(value))
  ) {
    return [`${field}:type-${actual}-expected-${accepted.join('|')}`];
  }
  if (schema.enum && !schema.enum.includes(value)) issues.push(`${field}:enum`);
  if (actual === 'number') {
    if (!Number.isFinite(value)) issues.push(`${field}:finite`);
    if (value < schema.minimum || value > schema.maximum)
      issues.push(`${field}:range`);
  }
  if (
    actual === 'string' &&
    !value.includes('{{') &&
    (value.length < schema.minLength || value.length > schema.maxLength)
  )
    issues.push(`${field}:length`);
  if (actual === 'array') {
    if (value.length < schema.minItems || value.length > schema.maxItems)
      issues.push(`${field}:length`);
    if (
      schema.uniqueItems &&
      new Set(value.map((v) => JSON.stringify(v))).size !== value.length
    )
      issues.push(`${field}:unique`);
  }
  if (actual === 'object') {
    for (const key of Array.isArray(schema.required) ? schema.required : []) {
      if (!Object.hasOwn(value, key)) issues.push(`${field}.${key}:missing`);
    }
    for (const [name, descriptor] of Object.entries(schema.properties ?? {})) {
      if (Object.hasOwn(value, name))
        issues.push(...verifyType(value[name], descriptor, `${field}.${name}`));
    }
    if (
      schema.additionalProperties === false &&
      Object.keys(value).some(
        (name) => !Object.hasOwn(schema.properties ?? {}, name),
      )
    ) {
      issues.push(`${field}:additional-property`);
    }
  }
  if (actual === 'array' && schema.items) {
    for (const element of value)
      issues.push(...verifyType(element, schema.items, `${field}[]`));
  }
  return [...new Set(issues)];
}

function checkParameters(url, row) {
  const issues = [];
  if (row.caseId) {
    const expected = new URLSearchParams(row.requestContract.query);
    const actual = new URLSearchParams(url.search);
    // Sorting by key preserves the order and count of repeated values.
    expected.sort();
    actual.sort();
    if (expected.toString() !== actual.toString())
      issues.push('query:exact-mismatch');
  }
  for (const definition of row.endpoint.parameters.query) {
    const { name, required, schema } = definition;
    const values = url.searchParams.getAll(name);
    if (required && values.length === 0) issues.push(`query.${name}:missing`);
    for (const raw of values) {
      if (!raw || raw === 'undefined' || raw === 'null')
        issues.push(`query.${name}:empty`);
      let value = raw;
      if (['integer', 'number'].includes(schema?.type)) value = Number(raw);
      if (schema?.type === 'boolean' && /^(true|false)$/.test(raw))
        value = raw === 'true';
      if (schema?.type !== 'array')
        issues.push(...verifyType(value, schema, `query.${name}`));
    }
  }
  for (const [name, expected] of Object.entries(row.input.query)) {
    if (!url.searchParams.getAll(name).includes(String(expected)))
      issues.push(`query.${name}:changed`);
  }
  return issues;
}

export function verifyRequest(row, request) {
  const { endpoint, input } = row;
  const url = new URL(request.url());
  const issues = verifyPath(row, request.method(), request.url());
  for (const p of endpoint.parameters.path ?? []) {
    const field = input.fields[p.name];
    if (field) {
      const typed = ['integer', 'number'].includes(p.schema?.type)
        ? Number(field)
        : field;
      issues.push(...verifyType(typed, p.schema, `path.${p.name}`));
    } else {
      issues.push(`path.${p.name}:missing`);
    }
  }
  const headers = request.headers();
  const type = headers['content-type']?.split(';')[0];
  const spec = endpoint.requestBody;
  const bodyBytes = request.postDataBuffer();
  let json;
  for (const { name, required } of endpoint.parameters.header) {
    if (required && !headers[name.toLowerCase()])
      issues.push(`header.${name}:missing`);
  }
  const bearer = `Bearer ${input.token}`;
  if (row.caseId) {
    const { auth, body } = row.requestContract;
    if (auth === 'bearer' && !headers.authorization)
      issues.push('Authorization:missing');
    if (auth === 'noauth' && Object.hasOwn(headers, 'authorization'))
      issues.push('Authorization:unexpected');
    if (body === 'none' && bodyBytes?.length) issues.push('body:unexpected');
  }
  if (headers.authorization && headers.authorization !== bearer)
    issues.push('Authorization:changed');
  if (
    (row.fn === 'buildMediaPreviewUrls' || row.id === 547_581_539) &&
    headers.authorization !== bearer
  )
    issues.push('media:Authorization');
  if (row.fn === 'loginApi' && headers.authorization)
    issues.push('login:unexpected-bearer');
  if (input.key && input.key !== headers['idempotency-key'])
    issues.push('Idempotency-Key:changed');
  if (
    row.path.startsWith('/zlm/api/') &&
    (!headers['x-node-key'] || headers['x-node-key'] !== input.node)
  )
    issues.push('X-Node-Key:changed');
  if (input.lastEvent && headers['last-event-id'] !== input.lastEvent)
    issues.push('Last-Event-ID:changed');
  if (headers['x-voglander-scenario']) issues.push('Mock-selector-leaked');
  if (
    row.fn === 'useSseEvents' &&
    url.searchParams.get('token') !== input.token
  )
    issues.push('SSE-token');
  if (
    row.fn === 'createFeedConnection' &&
    (!headers['x-tianyan-consumer'] || url.searchParams.has('token'))
  )
    issues.push('SSE-consumer');
  issues.push(...checkParameters(url, row));
  if (spec.required && !bodyBytes?.length) issues.push('body:missing');
  if (
    bodyBytes?.length &&
    spec.type &&
    spec.type !== 'none' &&
    type !== spec.type
  )
    issues.push('content-type');
  if (bodyBytes?.length && type === 'application/json') {
    try {
      json = request.postDataJSON();
      issues.push(...verifyType(json, spec.jsonSchema, 'body'));
    } catch {
      issues.push('body:invalid-json');
    }
  }
  if (input.body !== undefined) {
    let expected = input.body;
    if (input.adaptation === 'optional-empty-object') expected = undefined;
    if (input.adaptation === 'positional-parameters')
      expected = Object.fromEntries(
        Object.entries(input.body).filter(([name]) => row.args.includes(name)),
      );
    if (!isDeepStrictEqual(expected, json)) issues.push('body:changed');
  }
  if (spec.type === 'multipart/form-data') {
    for (const name of Object.keys(input.form)) {
      if (
        !bodyBytes?.includes(`name="${name}"`) ||
        !bodyBytes.includes(input.form[name])
      )
        issues.push(`form.${name}`);
    }
  }
  if (input.audio && !bodyBytes?.equals(Buffer.from(input.audio, 'base64')))
    issues.push('audio:changed');
  return {
    issues,
    type,
    ...(row.caseId && {
      expectedBodyType: row.requestContract.body,
      transmittedBytes: bodyBytes?.length ?? 0,
      emptyJsonObject:
        type === 'application/json' &&
        bodyBytes?.length === 2 &&
        json !== null &&
        typeof json === 'object' &&
        !Array.isArray(json) &&
        Object.keys(json).length === 0,
      endpointBodyType: spec.type,
      endpointBodyRequired: spec.required === true,
      ...(row.requestContract.body === 'none' &&
        bodyBytes?.length && {
          endpointAcceptsEmptyObject:
            spec.type === 'application/json' &&
            !spec.required &&
            spec.jsonSchema?.type === 'object' &&
            verifyType(Object.create(null), spec.jsonSchema).length === 0,
        }),
    }),
    method: request.method(),
    authorized: headers.authorization === bearer,
    query: [...url.searchParams.keys()].toSorted(),
    bodyFields:
      json && typeof json === 'object' && !Array.isArray(json)
        ? Object.keys(json).toSorted()
        : undefined,
  };
}

export function responseBytes(row) {
  const { response: r, kind } = row;
  if (Object.hasOwn(r, 'body')) return Buffer.from(JSON.stringify(r.body));
  const base64 =
    r.base64 || (kind === 'binary' && !r.contentType?.includes('svg'));
  return Buffer.from(r.text, base64 ? 'base64' : 'utf8');
}

export function verifyResult(row, result) {
  const { response, kind, fn } = row;
  const { body, status } = response;
  if (result.missingExport) return ['export:missing'];
  if (
    result.rejected &&
    [
      'AbortError',
      'RangeError',
      'ReferenceError',
      'SyntaxError',
      'TypeError',
    ].includes(result.category)
  )
    return ['error:execution'];
  const wrapped = body !== undefined && Object.hasOwn(body ?? {}, 'code');
  if (row.id === 547_546_914) {
    return result.value?.status === status &&
      isDeepStrictEqual(result.value.payload, body)
      ? []
      : ['webrtc:transport'];
  }
  if (row.id === 547_581_539) {
    return result.value?.transportStatus === status &&
      result.value.bytes === responseBytes(row).length
      ? []
      : ['flv:transport'];
  }
  const fails = status >= 400 || (wrapped && body.code !== 0);
  if (fails) {
    if (!result.rejected) return ['error:swallowed'];
    if (result.status !== undefined && result.status !== status)
      return ['error:http-status'];
    if (
      result.code !== undefined &&
      wrapped &&
      String(result.code) !== String(body.code)
    )
      return ['error:business-code'];
    return [];
  }
  if (result.rejected) return ['unexpected-rejection'];
  if (fn === 'getRegionRulesCapability')
    return result.value ===
      (body.code === 0 && body.data?.schedulerEnabled === true)
      ? []
      : ['capability'];
  if (fn === 'logoutApi')
    return result.status === status && isDeepStrictEqual(body, result.value)
      ? []
      : ['logout-raw'];
  if (kind === 'empty')
    return result.status === status && !result.bytes ? [] : ['empty-status'];
  if (kind === 'binary') {
    if (fn === 'evidenceMediaUrl')
      return result.value?.image ? [] : ['image:decode'];
    if (fn === 'evidence' && !result.objectUrl) return ['evidence-object-url'];
    if (result.bytes !== responseBytes(row).length) return ['binary-size'];
    if (
      result.sha256 !== undefined &&
      result.sha256 !== digest(responseBytes(row))
    )
      return ['binary-content'];
    if (result.contentType && result.contentType !== response.contentType)
      return ['binary-content-type'];
    return [];
  }
  if (kind === 'sse') {
    if (fn === 'visionEventTransport.replay') {
      const expected = response.text
        .split(/\r?\n/)
        .filter((line) => line.startsWith('data:'))
        .map((line) => JSON.parse(line.slice(5)));
      if (!isDeepStrictEqual(result.value, expected)) return ['sse:frames'];
    }
    return [];
  }
  if (fn === 'getReplayLocator') {
    const grant = result.value;
    if (
      !grant ||
      grant.mediaPath !== `/api${body.mediaPath}` ||
      !['offsetMs', 'expiresAtMs', 'taskId', 'eventId'].every(
        (k) => grant[k] === body[k],
      )
    )
      return ['grant:projection'];
    return [];
  }
  let expected = wrapped ? body.data : body;
  if (fn === 'refreshTokenApi') expected = body.data?.data;
  if (!isDeepStrictEqual(result.value, expected)) return ['result:unpack'];
  return [];
}

export function verifyResponseSchema(row) {
  const { endpoint, response } = row;
  const descriptor = endpoint.responses.find(
    (r) => Number(r.code) === response.status,
  );
  if (!descriptor) return ['response:undeclared-status'];
  if (!Object.hasOwn(response, 'body')) return [];
  return verifyType(response.body, descriptor.jsonSchema, 'response');
}
