import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { crc32 } from 'node:zlib';

import { app } from './component-suite.mjs';
import { trackImports } from './page-imports.mjs';
import { validTimerMode } from './pages/runtime.mjs';

export const fixtures = 'tests/e2e/pages/';
export const viewports = [
  { width: 1440, height: 900 },
  { width: 390, height: 844 },
];
export const digest = (value) =>
  createHash('sha256').update(value).digest('hex');
export const fingerprint = (entries) =>
  digest(
    JSON.stringify(
      Object.keys(entries)
        .toSorted()
        .map((name) => [name, entries[name]]),
    ),
  );
export const fileName = (item, name, width, height) =>
  `${item.id}-${name}-${width}x${height}.png`;
const nonempty = (value) =>
  typeof value === 'string' && value.trim().length > 0;
export const identifier = (value) =>
  nonempty(value) && /^[a-zA-Z0-9][a-zA-Z0-9-]*$/.test(value);
const list = (values, valid = nonempty) =>
  Array.isArray(values) && values.every((v) => valid(v));
const unique = (values, key) =>
  assert.ok(
    values.length > 0 && new Set(values).size === values.length,
    `${key} empty or duplicate`,
  );
const object = (value) =>
  value && typeof value === 'object' && !Array.isArray(value);
const relativeSource = (path) =>
  nonempty(path) &&
  path.startsWith('src/') &&
  !path.includes('\\') &&
  posix.normalize(path) === path;
const kinds = new Set([
  'defect',
  'detail',
  'empty',
  'error',
  'interaction',
  'main',
  'permission',
  'recovery',
  'validation',
]);
const primitive = (value) =>
  ['boolean', 'number', 'string'].includes(typeof value);

// JSON.parse keeps only the last duplicate. Check decoded object keys, including escaped aliases.
export function parseInput(bytes, file) {
  const source = bytes.toString('utf8');
  let parsed;
  try {
    parsed = JSON.parse(source);
  } catch {
    throw new Error(`Invalid JSON in ${file}`);
  }
  const stack = [];
  for (const [token] of source.matchAll(/[{}]|"(?:[^"\\]|\\.)*"(?:\s*:)?/g)) {
    if (token === '{') stack.push(new Set());
    else if (token === '}') stack.pop();
    else if (token.endsWith(':')) {
      const key = JSON.parse(token.slice(0, -1));
      assert.ok(!stack.at(-1).has(key), `Duplicate JSON key in ${file}`);
      stack.at(-1).add(key);
    }
  }
  return parsed;
}

export function filesIn(dir) {
  if (!existsSync(dir)) return [];
  assert.ok(lstatSync(dir).isDirectory(), `Expected a real directory: ${dir}`);
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.isDirectory())
      return filesIn(join(dir, entry.name)).map(
        (name) => `${entry.name}/${name}`,
      );
    assert.ok(entry.isFile(), `Unexpected link or special file: ${entry.name}`);
    return entry.name;
  });
}

export function checkPng(bytes, name) {
  assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', name);
  let data = false;
  for (let offset = 8; offset + 12 <= bytes.length;) {
    const length = bytes.readUInt32BE(offset);
    const type = bytes.toString('ascii', offset + 4, offset + 8);
    const end = offset + 8 + length;
    assert.ok(
      end + 4 <= bytes.length &&
        crc32(bytes.subarray(offset + 4, end)) === bytes.readUInt32BE(end),
      name,
    );
    if (offset === 8)
      assert.ok(
        type === 'IHDR' &&
          length === 13 &&
          bytes.readUInt32BE(16) > 0 &&
          bytes.readUInt32BE(20) > 0,
        name,
      );
    if (type === 'IDAT' && length > 0) data = true;
    offset = end + 4;
    if (type === 'IEND' && length === 0 && data && offset === bytes.length)
      return;
  }
  throw new Error(`Incomplete PNG: ${name}`);
}

// Admin menu and dynamic endpoints come from a versioned snapshot. Public entries
// come from the actual core route declarations, independent of registry.json.
export function checkRoutes(registry, scope, core) {
  assert.equal(registry.version, 1);
  const routes = registry.pages;
  unique(
    routes.map((r) => r.id),
    'Page ID',
  );
  unique(
    routes.map((r) => r.path),
    'Route path',
  );
  const expected = [...scope.admin, ...scope.dynamic].map((row) => [
    ...row,
    'business',
  ]);
  const authStart = core.search(/name:\s*['"]Authentication['"]/);
  assert.ok(authStart >= 0, 'Missing authentication layout');
  const auth = core.slice(authStart);
  const start = auth.search(/children:\s*\[/);
  assert.ok(
    start > 0 && /path:\s*['"]\/auth['"]/.test(auth.slice(0, start)),
    'Check authentication parent path',
  );
  const children = auth.slice(start);
  const imports = [
    ...children.matchAll(
      /path:\s*['"]([^'"]+)['"],\s*component:\s*\(\)\s*=>\s*import\(['"]#\/(views\/_core\/authentication\/[^'"]+\.vue)['"]\)/g,
    ),
  ];
  assert.ok(
    imports.length > 0 &&
      [...children.matchAll(/\bpath:/g)].length === imports.length &&
      imports.length ===
        [...core.matchAll(/import\(['"]#\/views\/_core\/authentication\//g)]
          .length,
    'Check public routes against core.ts',
  );
  for (const [, path, source] of imports)
    expected.push([`/auth/${path}`, `src/${source}`, true, 'auth']);
  const fallback = core.match(
    /import\(['"]#\/(views\/_core\/fallback\/not-found.vue)['"]\)[\s\S]*?path:\s*['"]([^'"]+)['"]/,
  );
  assert.ok(fallback, 'Check fallback route in core.ts');
  expected.push([fallback[2], `src/${fallback[1]}`, true, 'fallback']);
  const sort = (a, b) => a[0].localeCompare(b[0], 'en');
  assert.deepEqual(
    routes.map((r) => [r.path, r.view, r.hidden, r.kind]).toSorted(sort),
    expected.toSorted(sort),
    'Route scope differs from the menu snapshot or core.ts',
  );
  for (const r of routes) {
    assert.ok(
      identifier(r.id) &&
        identifier(r.domain) &&
        nonempty(r.title) &&
        relativeSource(r.view),
      `Invalid route entry ${r.id}`,
    );
  }
}

function checkResponse(value, key) {
  assert.ok(
    object(value) && /^[A-Z]+$/.test(value.method) && nonempty(value.method),
    key,
  );
  assert.ok(
    nonempty(value.path) && /^\/(?!\/)[^?#*\s\\]+$/.test(value.path),
    `${key} invalid path`,
  );
  const bodies = ['body', 'text', 'base64'].filter((name) => name in value);
  assert.ok(
    bodies.length === 1 || (bodies.length === 0 && value.hold === 'stream'),
    `${key} expected body, text or base64`,
  );
  if ('text' in value) assert.equal(typeof value.text, 'string', key);
  if ('base64' in value)
    assert.ok(nonempty(value.base64) && nonempty(value.contentType), key);
  if ('host' in value)
    assert.ok(
      value.host === 'webapi.amap.com' &&
        value.path === '/maps' &&
        value.method === 'GET',
      `${key} unknown host`,
    );
  if ('repeat' in value)
    assert.ok(
      typeof value.repeat === 'boolean' &&
        (!value.repeat || value.method === 'GET'),
      `${key} only GET can repeat`,
    );
  if ('pollIntervalMs' in value)
    assert.ok(
      value.method === 'GET' &&
        value.repeat === true &&
        !value.hold &&
        Number.isSafeInteger(value.pollIntervalMs) &&
        value.pollIntervalMs > 0,
      `${key} invalid pollIntervalMs`,
    );
  assert.ok(
    !('request' in value && 'exactRequest' in value),
    `${key} ambiguous request`,
  );
  if ('status' in value)
    assert.ok(
      Number.isInteger(value.status) &&
        value.status >= 200 &&
        value.status < 600,
      `${key} status`,
    );
  if ('query' in value) assert.ok(object(value.query), `${key} query`);
  if ('hold' in value)
    assert.ok(typeof value.hold === 'boolean' || value.hold === 'stream', key);
}

const issueUrl =
  /^https:\/\/github\.com\/lunasaw\/voglander\/issues\/[1-9]\d*$/;
export function validReview(entry) {
  return (
    object(entry) &&
    Object.keys(entry).length === 4 &&
    [entry.before, entry.after].every(
      (value) => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value),
    ) &&
    entry.before !== entry.after &&
    nonempty(entry.reason) &&
    nonempty(entry.review) &&
    /^https:\/\/github\.com\/lunasaw\/voglander(?:-vben-frontend)?\/(?:issues|pull)\/[1-9]\d*#(?:issuecomment-|pullrequestreview-)\d+$/.test(
      entry.review,
    )
  );
}

export function checkDefect(item, key) {
  assert.match(item.issue, issueUrl);
  assert.ok(
    identifier(item.checkpoint) &&
      [item.step, item.subject, item.recheck].every((v) => nonempty(v)),
    `${key} missing defect checkpoint, step, subject or recheck`,
  );
  assert.ok(
    list(item.widths, (width) => viewports.some((v) => v.width === width)),
    `${key} fault widths`,
  );
  unique(item.widths, `${key} fault widths`);
  assert.ok(
    primitive(item.observed) &&
      primitive(item.expected) &&
      item.observed !== item.expected,
    `${key} original expectation and observed difference required`,
  );
}

function checkCases(route, suite, contract, access, registry) {
  const { id } = route;
  assert.equal(suite.id, id);
  assert.equal(contract.version, 1, id);
  assert.ok(object(contract.responses), `${id} responses`);
  for (const [name, value] of Object.entries(contract.responses))
    checkResponse(value, `${id}/${name}`);
  assert.ok(
    suite.cases.some((c) => c.kind === 'main'),
    `${id} missing main flow`,
  );
  assert.ok(
    suite.cases.every((c) => !('access' in c)),
    `${id} reserved access field`,
  );
  assert.ok(
    access.every((c) => c.access === true),
    `${id} invalid access case`,
  );
  if (route.kind === 'business') {
    assert.equal(
      access.filter((c) => c.denied === true).length,
      1,
      `${id} missing access denial`,
    );
    assert.equal(access.length, route.hidden ? 1 : 2, `${id} menu coverage`);
  } else assert.equal(access.length, 0, id);
  const cases = [...suite.cases, ...access];
  unique(
    cases.map((item) => item.id),
    `${id} cases`,
  );
  const unused = new Set(Object.keys(contract.responses));
  const images = [];
  for (const item of cases) {
    const key = `${id}/${item.id}`;
    assert.ok(
      identifier(item.id) && nonempty(item.title) && kinds.has(item.kind),
      `${key} invalid scenario`,
    );
    assert.ok(
      list(item.steps) && item.steps.length > 0,
      `${key} missing steps`,
    );
    unique(
      item.steps.map((step) => step.trim()),
      `${key} steps`,
    );
    if (item.kind === 'defect')
      assert.equal(
        item.steps.at(-1),
        item.step,
        `${key} missing final checkpoint step`,
      );
    assert.ok(list(item.snapshots, identifier), `${key} invalid capture name`);
    unique(item.snapshots, `${key} screenshots`);
    assert.ok(
      list(
        item.responses,
        (name) => nonempty(name) && Object.hasOwn(contract.responses, name),
      ),
      `${key} unknown response`,
    );
    for (const name of item.responses) {
      unused.delete(name);
      const { after, pollIntervalMs } = contract.responses[name];
      if (pollIntervalMs !== undefined)
        assert.ok(
          item.responses.indexOf(name) === item.responses.lastIndexOf(name),
          `${key} duplicate polling response ${name}`,
        );
      if (after !== undefined)
        assert.ok(
          after !== name && item.responses.includes(after),
          `${key} unknown predecessor for ${name}`,
        );
    }
    if (item.requirePoll !== undefined)
      assert.ok(
        nonempty(item.requirePoll) &&
          item.responses.includes(item.requirePoll) &&
          contract.responses[item.requirePoll].pollIntervalMs !== undefined,
        `${key} requirePoll must identify a declared polling response`,
      );
    if (item.resetTo !== undefined)
      assert.ok(
        nonempty(item.resetTo) &&
          item.responses.filter((id) => id === item.resetTo).length === 2,
        `${key} resetTo must identify exactly two requests`,
      );
    assert.ok(
      item.webrtc === undefined || item.webrtc === 'offer-only',
      `${key} unsupported offline peer mode`,
    );
    assert.ok(validTimerMode(item), `${key} unsupported timer mode`);
    if (item.rejection !== undefined)
      assert.ok(
        item.kind === 'defect' &&
          item.responses.includes(item.rejection.id) &&
          nonempty(item.rejection.step) &&
          item.steps.includes(item.rejection.step),
        `${key} unverified rejection`,
      );
    if (item.manual !== undefined)
      assert.ok(
        item.kind === 'defect' && typeof item.manual === 'boolean',
        `${key} invalid manual flag`,
      );
    if (item.inputReviews !== undefined) {
      const reviews = item.inputReviews;
      assert.ok(
        list(reviews, validReview) &&
          reviews.length > 0 &&
          reviews.every(
            (entry, i) => i === 0 || entry.before === reviews[i - 1].after,
          ),
        `${key} invalid inputReviews history`,
      );
    }
    const proof = item.resolvedDefect;
    if (proof !== undefined)
      assert.ok(
        item.kind !== 'defect' &&
          object(proof) &&
          Object.keys(proof).length === 5 &&
          issueUrl.test(proof.issue) &&
          identifier(proof.checkpoint) &&
          nonempty(proof.subject) &&
          primitive(proof.expected) &&
          nonempty(proof.evidence),
        `${key} invalid resolvedDefect evidence`,
      );
    if (item.kind === 'defect') checkDefect(item, key);
    else
      assert.ok(
        !('checkpoint' in item || 'widths' in item || 'issue' in item),
        `${key} defect fields outside defect mode`,
      );
    for (const prop of ['codes', 'roles', 'extraPages'])
      if (prop in item) assert.ok(list(item[prop]), `${key} ${prop}`);
    for (const prop of ['anonymous', 'denied'])
      if (prop in item) assert.equal(typeof item[prop], 'boolean', key);
    for (const page of item.extraPages ?? [])
      assert.ok(
        registry.pages.some((r) => r.id === page),
        `${key} unregistered extra page`,
      );
    if (route.kind === 'business' && route.hidden)
      assert.ok(nonempty(item.entry), `${key} needs concrete entry`);
    for (const path of [item.entry, item.homePath])
      if (path !== undefined)
        assert.ok(
          nonempty(path) &&
            /^\/(?!\/)[^\\\s]*$/.test(path) &&
            !path.includes('/:'),
          `${key} invalid entry`,
        );
    for (const name of item.snapshots)
      for (const { width, height } of viewports)
        images.push(fileName(item, name, width, height));
  }
  assert.equal(
    unused.size,
    0,
    `${id} unused responses ${[...unused].join(', ')}`,
  );
  unique(images, `${id} snapshot paths`);
  return cases;
}

function checkEvents(registry, shared) {
  const { events = [], eventTopics = {} } = shared;
  assert.ok(
    list(events, (path) => /^\/api\/[A-Za-z0-9_/-]+$/.test(path)) &&
      new Set(events).size === events.length,
    'Invalid event paths',
  );
  assert.ok(object(eventTopics), 'Invalid event topics');
  if (events.length > 0)
    assert.ok(
      /^(?:fixture|synthetic)[.-][\w.-]+$/.test(shared.auth?.accessToken) &&
        Object.keys(eventTopics).length > 0,
      'Events require a synthetic token and authorized topics',
    );
  for (const [id, topics] of Object.entries(eventTopics)) {
    assert.ok(
      events.length > 0 &&
        registry.pages.some(
          (page) => page.id === id && page.kind === 'business',
        ) &&
        list(
          topics,
          (topic) =>
            typeof topic === 'string' &&
            /^[\w-]+(?:\.[\w-]+)*(?:,[\w-]+(?:\.[\w-]+)*)*$/.test(topic) &&
            new Set(topic.split(',')).size === topic.split(',').length,
        ),
      `Invalid event topics for ${id}`,
    );
    unique(topics, `${id} event topics`);
  }
}

export function inspectPages(
  web,
  accessCases,
  { strictImages = false, readImages = true } = {},
) {
  const dir = join(web, fixtures);
  const inventory = new Set(filesIn(dir));
  const hashes = {};
  const input = (name) => {
    const bytes = readFileSync(join(dir, name));
    hashes[name] = digest(bytes);
    return parseInput(bytes, name);
  };
  const registry = input('registry.json');
  const shared = input('shared.json');
  assert.equal(shared.version, 1, 'Unsupported shared input');
  const scope = parseInput(
    readFileSync(join(web, 'tests/e2e/page-routes.json')),
    'page-routes.json',
  );
  checkRoutes(
    registry,
    scope,
    readFileSync(join(web, 'src/router/routes/core.ts'), 'utf8'),
  );
  checkMenu(registry, shared);
  checkEvents(registry, shared);
  const expectedFiles = new Set([
    'access.mjs',
    'registry.json',
    'runtime.mjs',
    'shared.json',
  ]);
  const gaps = [];
  const contracts = new Map(
    registry.pages.map(({ domain, id }) => [
      id,
      input(`${domain}/${id}/contract.json`),
    ]),
  );
  const pages = registry.pages.map((route) => {
    const folder = `${route.domain}/${route.id}/`;
    const contract = contracts.get(route.id);
    const suite = input(`${folder}scenarios.json`);
    for (const name of ['contract.json', 'scenarios.json', 'flow.mjs'])
      expectedFiles.add(folder + name);
    const flow = join(dir, folder, 'flow.mjs');
    const dependencies = [route.view, ...(suite.dependencies ?? [])];
    for (const name of dependencies)
      assert.ok(
        relativeSource(name) &&
          existsSync(join(web, name)) &&
          lstatSync(join(web, name)).isFile(),
        `${route.id} invalid source or dependency ${name}`,
      );
    const access = accessCases(route);
    // Only visits that declare both the destination and the request can consume
    // Analytics. Keep the page's own binding separate from its landing page.
    if (
      [...suite.cases, ...access].some(
        (item) =>
          item.extraPages?.includes('Analytics') &&
          item.responses?.includes('dashboard'),
      )
    ) {
      const source = contracts.get('Analytics').responses.dashboard;
      if (Object.hasOwn(contract.responses, 'dashboard')) {
        const own = contract.responses.dashboard;
        assert.equal(
          own.pageBinding,
          'Analytics',
          `${route.id} dashboard binding collision`,
        );
        for (const key of ['method', 'path', 'query'])
          assert.deepEqual(own[key], source[key]);
      } else {
        contract.responses.dashboard = { ...source, pageBinding: 'Analytics' };
      }
    }
    const cases = checkCases(route, suite, contract, access, registry);
    const events = shared.events ?? [];
    const eventTopics = shared.eventTopics?.[route.id] ?? [];
    for (const response of Object.values(contract.responses)) {
      if (!events.includes(response.path)) continue;
      assert.ok(
        response.method === 'GET' &&
          eventTopics.length > 0 &&
          (!response.query ||
            (Object.keys(response.query).length === 1 &&
              eventTopics.includes(response.query.topics))),
        `${route.id} unauthorized event response`,
      );
    }
    const snapshots = {};
    for (const item of cases)
      for (const name of item.snapshots)
        for (const { width, height } of viewports) {
          const file = fileName(item, name, width, height);
          const key = `${folder}snapshots/${file}`;
          if (item.kind === 'defect') {
            assert.ok(
              !inventory.has(key),
              `Defect evidence cannot be a baseline: ${key}`,
            );
            continue;
          }
          expectedFiles.add(key);
          if (!readImages) continue;
          if (!inventory.has(key)) {
            gaps.push(key);
            continue;
          }
          const data = readFileSync(join(dir, key));
          checkPng(data, key);
          snapshots[file] = digest(data);
        }
    return {
      route,
      ...menuInfo(route, shared),
      flow,
      contract,
      cases,
      events,
      eventTopics,
      declaredDependencies: [...dependencies],
      dependencies,
      folder,
      snapshots,
      notes: suite.notes,
      contractSha256: hashes[`${folder}contract.json`],
      scenarioSha256: hashes[`${folder}scenarios.json`],
    };
  });
  trackImports(web, pages);
  // The independent inventory reads just the JSON. Keep source-derived
  // additions separate without weakening the closure used by changed mode.
  const trackedDependencies = Object.fromEntries(
    pages.map(({ route, dependencies, declaredDependencies }) => [
      route.id,
      dependencies
        .filter((name) => !declaredDependencies.includes(name))
        .toSorted(),
    ]),
  );
  for (const file of expectedFiles)
    if (!file.endsWith('.png'))
      assert.ok(inventory.has(file), `Missing ${file}`);
  for (const file of inventory)
    if (!expectedFiles.has(file)) {
      assert.ok(
        /^[^/]+\/[^/]+\.mjs$/.test(file) &&
          pages.some((p) => file.startsWith(`${p.route.domain}/`)),
        `Orphan file in page suite: ${file}`,
      );
    }
  if (strictImages)
    assert.equal(
      gaps.length,
      0,
      `Missing approved baselines: ${gaps.join(', ')}`,
    );
  return {
    registry,
    shared,
    pages,
    trackedDependencies,
    inputSha256: fingerprint(hashes),
    hashes,
    gaps,
    excluded: scope.excluded,
  };
}

export function describePage({
  route,
  menuId,
  menuPath,
  cases,
  declaredDependencies: dependencies,
  contractSha256,
  scenarioSha256,
  notes,
  snapshots,
}) {
  const {
    id: pageId,
    domain,
    path,
    title: pageTitle,
    kind: pageKind,
    view: source,
    hidden,
  } = route;
  return {
    id: pageId,
    domain,
    menuId,
    menuPath,
    path,
    title: pageTitle,
    kind: pageKind,
    view: source,
    hidden,
    dependencies,
    contractSha256,
    scenarioSha256,
    notes,
    snapshots,
    cases: cases.map((item) => {
      const {
        id,
        title,
        kind,
        access,
        steps,
        responses,
        issue,
        checkpoint,
        webrtc,
        timers,
        timingIssue,
        resetTo,
        requirePoll,
        inputReviews,
        resolvedDefect,
        step,
        subject,
        recheck,
        widths,
        roles,
      } = item;
      return {
        id,
        title,
        kind,
        access,
        steps,
        responses,
        issue,
        checkpoint,
        webrtc,
        timers,
        timingIssue,
        resetTo,
        requirePoll,
        inputReviews,
        resolvedDefect,
        step,
        subject,
        recheck,
        widths,
        roles:
          roles ?? ((item.anonymous ?? route.kind === 'auth') ? [] : ['admin']),
        snapshots: item.snapshots,
      };
    }),
  };
}

export function selectPages(pages, filters, changed) {
  let selected = pages;
  const unmapped = [];
  if (changed !== undefined) {
    assert.equal(
      filters.length,
      0,
      'Changes and explicit filters are mutually exclusive',
    );
    const matches = new Set();
    for (const path of changed) {
      if (path.startsWith(`${app}src/views/_core/`)) {
        unmapped.push(path);
        continue;
      }
      const owners = pages.filter(
        ({ dependencies, folder, route }) =>
          path.startsWith(app + fixtures + folder) ||
          (path.startsWith(`${app + fixtures + route.domain}/`) &&
            !path
              .slice(`${app + fixtures + route.domain}/`.length)
              .includes('/')) ||
          dependencies.some(
            (p) => path === app + p && p.startsWith('src/views/'),
          ),
      );
      if (owners.length === 0) unmapped.push(path);
      if (path.startsWith(`${app}src/views/`))
        for (const page of pages)
          if (page.uncertainImports) matches.add(page.route.id);
      for (const page of owners) matches.add(page.route.id);
    }
    // Parent flows can exercise a detail page via extraPages, and vice versa.
    for (const id of matches)
      for (const page of pages)
        if (page.cases.some((c) => c.extraPages?.includes(id)))
          matches.add(page.route.id);
    if (unmapped.length === 0)
      selected = pages.filter((p) => matches.has(p.route.id));
  } else if (filters.length === 1) {
    selected = pages.filter((p) => p.route.id === filters[0]);
  } else if (filters.length === 2 && filters[0] === '--module') {
    selected = pages.filter((p) => p.route.domain === filters[1]);
  } else if (filters.length === 2 && filters[0] === '--menu') {
    selected = pages.filter((p) => p.menuId === filters[1]);
  } else
    assert.equal(
      filters.length,
      0,
      'Use a page ID, --menu <id> or --module <domain>',
    );
  assert.ok(
    selected.length > 0 || changed?.length === 0,
    'Unknown page, menu or domain',
  );
  return { selected, unmapped };
}

export function planJobs(pages, bugs, caseId) {
  const jobs = [];
  for (const p of pages)
    for (const scenario of p.cases) {
      if (
        (scenario.kind === 'defect') !== bugs ||
        (caseId && scenario.id !== caseId)
      )
        continue;
      for (const viewport of viewports) jobs.push({ p, scenario, ...viewport });
    }
  if (caseId)
    assert.equal(
      jobs.length,
      viewports.length,
      'Unknown case for this page and mode',
    );
  return jobs;
}

// Resolve explicit case IDs before filtering. A deferred case is registered
// but deliberately has no jobs, unlike an unknown or mistyped case.
export function selectJobs(pages, bugs, caseId, deferredPages = {}) {
  const deferred = new Map();
  const jobs = planJobs(pages, bugs, caseId).filter(({ p, scenario }) => {
    if (bugs) return true;
    const page = p.route.id;
    const deferredPage = [page, ...(scenario.extraPages ?? [])].find((id) =>
      Object.hasOwn(deferredPages, id),
    );
    if (!deferredPage) return true;
    deferred.set(`${page}/${scenario.id}`, {
      page,
      caseId: scenario.id,
      deferredPage,
      reason: deferredPages[deferredPage],
    });
    return false;
  });
  const active = new Set(jobs.map((j) => j.p));
  return {
    jobs,
    selected: pages.filter((p) => active.has(p)),
    deferredCases: [...deferred.values()],
  };
}

const publicMenus = {
  auth: { id: 'Auth', title: '认证入口' },
  fallback: { id: 'Fallback', title: '兜底页' },
};

function menuInfo(route, shared) {
  const parent = publicMenus[route.kind];
  if (parent)
    return { menuId: parent.id, menuPath: [parent.title, route.title] };
  return {
    menuId: route.groups[0] ?? route.id,
    menuPath: [
      ...route.groups.map((key) => shared.groups[key].title),
      route.title,
    ],
  };
}

export function menuSuites(pages, jobs) {
  const planned = jobs && new Set(jobs.map((j) => j.scenario));
  return [...Map.groupBy(pages, (p) => p.menuId)].map(([id, members]) => ({
    id,
    title: members[0].menuPath[0],
    pages: members.map((p) => p.route.id),
    caseCount: members
      .flatMap((p) => p.cases)
      .filter((c) => !planned || planned.has(c)).length,
  }));
}

export function checkMenu(registry, shared) {
  assert.ok(object(shared.groups), 'Missing shared menu groups');
  const { deferredPages = {} } = registry;
  assert.ok(object(deferredPages), 'Invalid deferredPages');
  for (const [id, reason] of Object.entries(deferredPages))
    assert.ok(
      registry.pages.some((page) => page.id === id) && nonempty(reason),
      `Invalid deferred page or reason: ${id}`,
    );
  for (const { id } of Object.values(publicMenus))
    assert.ok(
      !Object.hasOwn(shared.groups, id) &&
        !registry.pages.some((page) => page.id === id),
      `Reserved menu ID ${id}`,
    );
  const paths = new Set(registry.pages.map((r) => r.path));
  for (const [key, group] of Object.entries(shared.groups)) {
    assert.ok(
      identifier(key) &&
        group.name === key &&
        nonempty(group.title) &&
        /^\/(?!\/)[^#?\\\s]+$/.test(group.path) &&
        ['', 'BasicLayout'].includes(group.component) &&
        !paths.has(group.path) &&
        !registry.pages.some((r) => r.id === key),
      `Invalid group ${key}`,
    );
    paths.add(group.path);
  }
  const parents = new Map();
  for (const route of registry.pages) {
    const { groups, menu, id, path, hidden, direct } = route;
    if (route.kind !== 'business') {
      assert.ok(
        groups === undefined || (Array.isArray(groups) && groups.length === 0),
        `${id} unexpected public group chain`,
      );
      continue;
    }
    assert.ok(
      list(
        groups,
        (key) => identifier(key) && Object.hasOwn(shared.groups, key),
      ) &&
        (!hidden || groups.length > 0) &&
        new Set(groups).size === groups.length,
      `${id} invalid group chain`,
    );
    for (const [index, group] of groups.entries()) {
      const parent = groups[index - 1];
      assert.ok(
        !parents.has(group) || parents.get(group) === parent,
        `Conflicting parent for menu ${group}`,
      );
      parents.set(group, parent);
    }
    if (hidden) {
      const parts = direct?.split('/') ?? [];
      const pattern = path.split('/');
      assert.ok(
        parts.length === pattern.length &&
          pattern.every((part, i) =>
            part.startsWith(':')
              ? /^[\w-]+$/.test(parts[i])
              : part === parts[i],
          ),
        `${id} missing concrete direct route`,
      );
    } else {
      assert.ok(
        object(menu) &&
          nonempty(menu.marker) &&
          list(menu.responses) &&
          list(menu.codes ?? []),
        `${id} missing menu marker or inputs`,
      );
    }
  }
}

export function parseOptions(mode, argv) {
  const args = [...argv];
  const visual = args.includes('--visual');
  if (visual) {
    assert.ok(
      mode !== 'bugs' &&
        args.indexOf('--visual') === args.lastIndexOf('--visual'),
      'Invalid --visual',
    );
    args.splice(args.indexOf('--visual'), 1);
  }
  const dry = args.includes('--dry-run');
  if (dry) args.splice(args.indexOf('--dry-run'), 1);
  function take(flag, fallback) {
    const index = args.indexOf(flag);
    if (index === -1) return fallback;
    const value = args[index + 1];
    assert.ok(
      nonempty(value) &&
        !value.startsWith('-') &&
        index === args.lastIndexOf(flag),
      `Invalid ${flag}`,
    );
    args.splice(index, 2);
    return value;
  }
  const workers = take('--workers', '1');
  assert.ok(
    workers === '1' || workers === '2',
    'Use --workers 1 or --workers 2',
  );
  const caseId = take('--case');
  if (caseId)
    assert.ok(
      ['bugs', 'pages'].includes(mode) &&
        args.length === 1 &&
        identifier(args[0]) &&
        identifier(caseId),
      'Use <PageId> --case <caseId>',
    );
  return { args, dry, caseId, visual, workers: Number(workers) };
}

// Keep result indexes stable even when the second context finishes first.
// Drain active workers before finalizing a disconnected or interrupted run.
export async function schedule(jobs, workers, connected, perform) {
  let next = 0;
  let stopped = false;
  async function worker() {
    try {
      while (next < jobs.length) {
        if (stopped || !connected()) return;
        const index = next++;
        await perform(jobs[index], index);
      }
    } catch (error) {
      stopped = true;
      throw error;
    }
  }
  const settled = await Promise.allSettled(
    Array.from({ length: workers }, () => worker()),
  );
  const failure = settled.find((result) => result.status === 'rejected');
  if (failure) throw failure.reason;
  assert.ok(
    next === jobs.length && connected(),
    'Browser disconnected or run interrupted',
  );
}
