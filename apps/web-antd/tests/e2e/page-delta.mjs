import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { app, changes, git } from './component-suite.mjs';
import { imports, routeMappings } from './page-imports.mjs';
import { digest, fixtures, parseInput, validReview } from './page-suite.mjs';

const routeModule = /^src\/router\/routes\/modules\/.+\.ts$/;
const view = /^src\/views\/.+\.vue$/;
const scenarioFile = /^tests\/e2e\/pages\/[^/]+\/[^/]+\/scenarios\.json$/;

// Only bind the inputs this case consumes. A new unrelated response in the
// same contract must not invalidate every historical defect on the page.
function inputDigest(item, page, registry, shared) {
  const { route, contract } = page;
  const ids = new Set(item.extraPages);
  if (route.kind === 'business' && !item.denied) ids.add(route.id);
  if (item.denied) ids.delete(route.id);
  if (ids.size === 0)
    ids.add(route.id === 'Workspace' ? 'Analytics' : 'Workspace');
  const menus = [...ids].map((id) =>
    registry.pages.find((page) => page.id === id),
  );
  const groups = (route.groups ?? []).map((key) => shared.groups[key]);
  const metadata = new Set([
    'checkpoint',
    'expected',
    'inputReviews',
    'issue',
    'kind',
    'manual',
    'observed',
    'recheck',
    'rejection',
    'resolvedDefect',
    'snapshots',
    'step',
    'steps',
    'subject',
    'title',
    'widths',
  ]);
  const options = Object.fromEntries(
    Object.entries(item).filter(([key]) => !metadata.has(key)),
  );
  const responses = item.responses.map((id) => contract.responses[id]);
  const auth = (item.anonymous ?? route.kind === 'auth') ? null : shared.auth;
  const context = {
    auth,
    events: shared.eventTopics?.[route.id] ? shared.events : undefined,
    topics: shared.eventTopics?.[route.id],
    language: shared.language,
    timezone: shared.timezone,
    now: shared.now,
  };
  const value = { options, responses, route, groups, menus, context };
  return digest(
    JSON.stringify(value, (_, v) =>
      v && typeof v === 'object' && !Array.isArray(v)
        ? Object.fromEntries(
            Object.keys(v)
              .toSorted()
              .map((key) => [key, v[key]]),
          )
        : v,
    ),
  );
}

function verifyDefect(item, next, key, before, after) {
  const active = next.kind === 'defect';
  const proof = active ? next : next.resolvedDefect;
  assert.ok(
    active || proof?.evidence?.trim(),
    `Missing resolvedDefect evidence: ${key}`,
  );
  for (const name of ['issue', 'checkpoint', 'subject', 'expected'])
    assert.deepEqual(proof[name], item[name], `Changed defect ${name}: ${key}`);
  const fields = ['steps', 'snapshots'];
  if (active)
    fields.push('step', 'observed', 'widths', 'recheck', 'manual', 'rejection');
  for (const name of fields)
    assert.deepEqual(next[name], item[name], `Changed defect ${name}: ${key}`);
  const history = item.inputReviews ?? [];
  const reviews = next.inputReviews ?? [];
  assert.deepEqual(
    reviews.slice(0, history.length),
    history,
    `Lost input review history: ${key}`,
  );
  if (before === after)
    assert.equal(
      reviews.length,
      history.length,
      `Unexpected input review: ${key}`,
    );
  else {
    const review = reviews.at(-1);
    assert.ok(
      reviews.length === history.length + 1 &&
        review?.before === before &&
        review.after === after &&
        validReview(review),
      `Review changed defect inputs for ${key} · before ${before} · after ${after}`,
    );
  }
}

// A Vue child imported by an existing page is not a new menu entry.
// Explicit router imports take precedence over child or component registration.
export function auditDelta(suite, changed, previous, current, components = []) {
  const registered = new Set(suite.pages.map((p) => p.route.view));
  const excluded = (path) =>
    typeof suite.excluded?.[path] === 'string' &&
    suite.excluded[path].trim().length > 0;
  const unregistered = new Set();
  const added = [];
  const registry = `${fixtures}registry.json`;
  const shared = `${fixtures}shared.json`;
  const updated = new Set(changed);
  const readOld = (name, fallback) => {
    if (!updated.has(name)) return fallback;
    const data = previous(name);
    return data === undefined ? undefined : parseInput(data, name);
  };
  const oldRegistry = readOld(registry, suite.registry);
  const oldShared = readOld(shared, suite.shared);
  const checkAccess =
    updated.has(registry) || updated.has(`${fixtures}access.mjs`);
  const oldRoutes = checkAccess ? (oldRegistry?.pages ?? []) : [];
  const affected = new Set(changed);
  for (const page of suite.pages) {
    const folder = fixtures + page.folder;
    if (
      updated.has(registry) ||
      updated.has(shared) ||
      updated.has(`${folder}contract.json`)
    )
      affected.add(`${folder}scenarios.json`);
  }
  // Access cases are generated from route visibility, not stored in scenarios.json.
  for (const { path, id, kind, hidden } of oldRoutes) {
    const existing = suite.pages.find((p) => p.route.path === path);
    assert.ok(
      existing || excluded(path),
      `Removed route requires review: ${path}`,
    );
    const page = suite.pages.find((p) => p.route.id === id) ?? existing;
    if (!page || kind !== 'business') continue;
    const required = hidden
      ? ['access-denied']
      : ['access-menu', 'access-denied'];
    for (const name of required) {
      const key = `${id}/${name}`;
      const currentCase = page.cases.find((c) => c.access && c.id === name);
      assert.ok(
        (currentCase &&
          currentCase.kind !== 'defect' &&
          Boolean(currentCase.denied) === (name === 'access-denied')) ||
          excluded(`cases/${key}`),
        `Missing access case: ${key}`,
      );
    }
  }
  for (const path of affected) {
    if (scenarioFile.test(path)) {
      const same = suite.pages.find(
        (p) => `${fixtures + p.folder}scenarios.json` === path,
      );
      const old = readOld(
        path,
        same && {
          id: same.route.id,
          cases: same.cases.filter((c) => !c.access),
        },
      );
      if (!old) continue;
      const oldPath = oldRoutes.find((r) => r.id === old.id)?.path;
      const page =
        suite.pages.find((p) => p.route.id === old.id) ??
        suite.pages.find((p) => p.route.path === oldPath);
      const priorPage = {
        route: oldRegistry?.pages.find((r) => r.id === old.id) ?? page?.route,
        contract: readOld(
          path.replace(/scenarios.json$/, 'contract.json'),
          page?.contract,
        ),
      };
      for (const item of old.cases) {
        const next = page?.cases.find((c) => !c.access && c.id === item.id);
        const key = `${old.id}/${item.id}`;
        if (item.kind === 'defect') {
          assert.equal(page?.route.id, old.id, `Missing defect page: ${key}`);
          assert.ok(next, `Missing recorded defect: ${key}`);
          verifyDefect(
            item,
            next,
            key,
            inputDigest(
              item,
              priorPage,
              oldRegistry ?? suite.registry,
              oldShared ?? suite.shared,
            ),
            inputDigest(next, page, suite.registry, suite.shared),
          );
          continue;
        }
        if (!page) continue;
        if (next && item.inputReviews)
          assert.deepEqual(
            next.inputReviews,
            item.inputReviews,
            `Lost input review history: ${key}`,
          );
        if (next && item.resolvedDefect)
          assert.deepEqual(
            next.resolvedDefect,
            item.resolvedDefect,
            `Lost resolution evidence: ${key}`,
          );
        assert.notEqual(
          next?.kind,
          'defect',
          `Keep the regular case and add a distinct defect: ${key}`,
        );
        assert.ok(
          next || excluded(`cases/${key}`),
          `Missing regular case: ${key}`,
        );
        if (next)
          for (const name of item.snapshots)
            assert.ok(
              next.snapshots.includes(name) || excluded(`cases/${key}/${name}`),
              `Missing regular snapshot: ${key}/${name}`,
            );
      }
    } else if (routeModule.test(path) && current(path) !== undefined) {
      const old = previous(path);
      const before = imports(path, old ?? '');
      const code = current(path);
      const after = imports(path, code);
      const mapped = routeMappings(path, old ?? '');
      for (const [key, entry] of routeMappings(path, code)) {
        if (mapped.has(key)) continue;
        if (!entry.path || !entry.view) {
          if (!excluded(path) && !(entry.path && excluded(entry.path)))
            unregistered.add(path);
        } else if (
          !suite.pages.some(
            (p) => p.route.path === entry.path && p.route.view === entry.view,
          ) &&
          !excluded(entry.path)
        ) {
          unregistered.add(entry.path);
        }
      }
      if (old === undefined && after.size === 0 && !excluded(path))
        unregistered.add(path);
      for (const name of after)
        if (!before.has(name) && !registered.has(name) && !excluded(name))
          unregistered.add(name);
    } else if (
      view.test(path) &&
      !registered.has(path) &&
      current(path) !== undefined &&
      previous(path) === undefined &&
      !excluded(path)
    ) {
      added.push(path);
    }
  }
  if (added.length > 0) {
    const leaves = new Set([
      ...suite.pages.flatMap((page) => page.dependencies),
      ...components.flatMap((c) => [c.source, ...(c.dependencies ?? [])]),
    ]);
    for (const file of leaves)
      if (view.test(file)) {
        for (const name of imports(file, current(file) ?? '')) leaves.add(name);
      }
    for (const path of added) if (!leaves.has(path)) unregistered.add(path);
  }
  assert.equal(
    unregistered.size,
    0,
    `Register the route or explain its exclusion: ${[...unregistered].join(', ')}`,
  );
}

export function pageChanges(root, reference, suite) {
  assert.ok(
    reference && !reference.startsWith('-') && !/[\s:]/.test(reference),
    'Use a local frontend Git ref',
  );
  let delta;
  try {
    delta = changes(root, reference);
  } catch {
    throw new Error(
      'Cannot resolve frontend merge base. Check the repository, fetch the target ref and complete missing shallow history.',
    );
  }
  const paths = delta.changed
    .filter((path) => path.startsWith(app))
    .map((path) => path.slice(app.length));
  const tracked = new Set(
    git(
      root,
      'ls-tree',
      '--name-only',
      '-r',
      '-z',
      delta.base,
      '--',
      app,
    ).split('\0'),
  );
  const previous = (name) =>
    tracked.has(app + name)
      ? git(root, 'show', `${delta.base}:${app}${name}`)
      : undefined;
  const current = (name) => {
    const path = join(root, app, name);
    return existsSync(path) ? readFileSync(path, 'utf8') : undefined;
  };
  auditDelta(
    suite,
    paths,
    previous,
    current,
    JSON.parse(current('tests/e2e/component-registry.json')),
  );
  return delta;
}
