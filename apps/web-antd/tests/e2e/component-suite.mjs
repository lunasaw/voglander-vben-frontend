import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';

export const app = 'apps/web-antd/';
const fixtures = 'tests/e2e/components/';
export const git = (cwd, ...args) =>
  execFileSync('git', args, { cwd, encoding: 'utf8' });
const names = (cwd, ...args) =>
  git(cwd, ...args)
    .split('\0')
    .filter(Boolean);

export function changes(cwd, reference) {
  assert.ok(reference && !reference.startsWith('-'), 'Invalid base ref');
  const base = git(cwd, 'merge-base', reference, 'HEAD').trim();
  const changed = new Set([
    ...names(cwd, 'diff', '--name-only', '--no-renames', '-z', base, '--'),
    ...names(cwd, 'ls-files', '--others', '--exclude-standard', '-z'),
  ]);
  return {
    base,
    changed: [...changed].toSorted((a, b) => a.localeCompare(b, 'en')),
  };
}

export function select(registry, filters, changed, present = () => true) {
  let selected = registry;
  const unmapped = [];
  if (changed) {
    assert.equal(
      filters.length,
      0,
      'Changed mode cannot accept a component filter',
    );
    const matches = new Set();
    for (const path of changed) {
      const owners = registry.filter(
        ({ id, source, unit, dependencies }) =>
          path.startsWith(`${app}${fixtures}${id}/`) ||
          [source, ...unit, ...dependencies].some(
            (item) => path === app + item,
          ),
      );
      if (owners.length === 0) unmapped.push(path);
      for (const entry of owners) matches.add(entry);
    }
    if (unmapped.length === 0)
      selected = registry.filter((entry) => matches.has(entry));
  } else if (filters.length === 1) {
    selected = registry.filter((entry) => entry.id === filters[0]);
  } else if (filters.length === 2 && filters[0] === '--module') {
    selected = registry.filter((entry) => entry.module === filters[1]);
  } else {
    assert.equal(filters.length, 0, 'Use a component ID or --module <module>');
  }
  assert.ok(
    selected.length > 0 || changed?.length === 0,
    `Unknown component or module: ${filters.join(' ')}`,
  );
  const uncoveredVue = (changed ?? []).filter(
    (path) =>
      path.startsWith(`${app}src/`) &&
      path.endsWith('.vue') &&
      present(path) &&
      !registry.some((entry) => app + entry.source === path),
  );
  return { selected, unmapped, uncoveredVue };
}

export function checkResults(report, expected) {
  const titles = [];
  function visit(suite) {
    for (const spec of suite.specs ?? []) {
      for (const test of spec.tests) {
        assert.equal(test.status, 'expected', spec.title);
        assert.equal(test.expectedStatus, 'passed', spec.title);
        assert.equal(test.results.at(-1)?.status, 'passed', spec.title);
        titles.push(spec.title);
      }
    }
    for (const child of suite.suites ?? []) visit(child);
  }
  assert.deepEqual(report.errors, []);
  visit(report);
  assert.deepEqual(
    titles.toSorted((a, b) => a.localeCompare(b, 'en')),
    [...expected].toSorted((a, b) => a.localeCompare(b, 'en')),
    'Browser cases do not match selection',
  );
}

export function inventory(cwd, registry) {
  const files = names(
    cwd,
    'ls-files',
    '--cached',
    '--others',
    '--exclude-standard',
    '-z',
    '--',
    app,
  )
    .filter((path) => existsSync(join(cwd, path)))
    .map((path) => path.slice(app.length))
    .toSorted((a, b) => a.localeCompare(b, 'en'));
  const vue = files.filter(
    (path) => path.startsWith('src/') && path.endsWith('.vue'),
  );
  const unit = files.filter(
    (path) =>
      /\.(test|spec)\.[cm]?[jt]sx?$/.test(path) && !path.includes('/e2e/'),
  );
  const legacy = files.filter(
    (path) =>
      path.startsWith('tests/') &&
      !path.startsWith('tests/e2e/') &&
      !unit.includes(path) &&
      /\.[cm]?[jt]s$/.test(path),
  );
  // A direct SFC import is a search hint, not evidence of a passing scenario.
  const unitHints = {};
  for (const test of unit) {
    const code = readFileSync(join(cwd, app, test), 'utf8');
    for (const [, specifier] of code.matchAll(
      /\bfrom\s*["'](\.{1,2}\/[^"']+\.vue)["']/g,
    )) {
      const source = posix.join(posix.dirname(test), specifier);
      if (vue.includes(source)) (unitHints[source] ??= []).push(test);
    }
  }
  function risk(path) {
    if (path === 'tests/plugin-events-component-browser.mjs')
      return 'loopback-fixture';
    const body = readFileSync(join(cwd, app, path), 'utf8');
    return /live|paired|VOG_|BASE_URL|ADMIN_PASSWORD/.test(`${path} ${body}`)
      ? 'possible-service-dependency'
      : 'unverified';
  }
  return {
    vue,
    unitHints,
    unit,
    unregistered: vue.filter(
      (source) => !registry.some((entry) => entry.source === source),
    ),
    legacy: legacy.map((path) => ({ path, risk: risk(path) })),
  };
}

function unique(strings) {
  return (
    strings.length > 0 &&
    strings.every((value) => typeof value === 'string' && value.trim()) &&
    new Set(strings).size === strings.length
  );
}

const assertions = new Set([
  'below',
  'commands',
  'count',
  'disabled',
  'focused',
  'hidden',
  'value',
  'visible',
]);
const operations = new Set(['click', 'fill', 'press', 'release', 'snapshot']);
const safeName = (value) => typeof value === 'string' && /^[\w-]+$/.test(value);

function validateCases(suite, bytes, id) {
  assert.equal(
    suite.contract,
    bytes ? 'contract.json' : undefined,
    `${id} contract mismatch`,
  );
  const responses = bytes ? JSON.parse(bytes).cases.map((item) => item.id) : [];
  if (bytes) assert.ok(unique(responses), `${id} invalid response IDs`);
  const snapshots = [];
  for (const item of suite.cases) {
    const key = `${id}/${item.id}`;
    assert.ok(safeName(item.id), key);
    if (bytes) {
      assert.ok(
        Array.isArray(item.responses) &&
          item.responses.length > 0 &&
          item.responses.every((name) => responses.includes(name)),
        `${key} unknown or missing response`,
      );
    } else {
      assert.equal(
        item.responses,
        undefined,
        `${key} responses without contract`,
      );
    }
    assert.ok(
      Array.isArray(item.steps) &&
        item.steps.some((step) => assertions.has(step.action)),
      `${key} missing assertion`,
    );
    for (const step of item.steps) {
      assert.ok(
        assertions.has(step.action) || operations.has(step.action),
        `${key} unknown action: ${step.action}`,
      );
    }
    const images = item.steps.filter((step) => step.action === 'snapshot');
    assert.ok(
      images.length > 0 && images.every((image) => safeName(image.name)),
      `${key} invalid or missing snapshot`,
    );
    snapshots.push(...images.map((image) => image.name));
  }
  assert.ok(unique(snapshots), `${id} duplicate screenshots`);
  return snapshots;
}

export function inspect(cwd, registry, requireImages, defects = false) {
  assert.ok(
    unique(registry.map((entry) => entry.id)),
    'Duplicate or missing component ID',
  );
  assert.ok(
    unique(registry.map((entry) => entry.source)),
    'Duplicate or missing component source',
  );
  const read = (path) => readFileSync(join(cwd, app, path));
  const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
  return registry.map(
    ({ id, module, source, unit, dependencies, contract }) => {
      assert.ok(
        /^[A-Z]\w*$/.test(id) &&
          module &&
          source.endsWith('.vue') &&
          typeof contract === 'boolean',
        id,
      );
      assert.ok(unit.length > 0, `${id} has no unit tests`);
      for (const path of [source, ...unit, ...dependencies]) {
        assert.ok(
          path.startsWith('src/') &&
            !path.includes('..') &&
            existsSync(join(cwd, app, path)),
          path,
        );
      }
      const folder = `${fixtures + id}/`;
      const ui = read(
        `${folder}${defects ? 'known-defects' : 'scenarios'}.json`,
      );
      const suite = JSON.parse(ui);
      const { cases, viewports } = suite;
      if (defects)
        assert.match(
          suite.issue,
          /^https:\/\/github\.com\/lunasaw\/voglander\/issues\/[1-9]\d*$/,
        );
      for (const { width, height } of viewports)
        assert.ok(
          [width, height].every((n) => Number.isInteger(n) && n > 0),
          `${id} invalid viewport`,
        );
      const ids = cases.map((item) => item.id);
      assert.ok(unique(ids), `${id}: missing or duplicate cases`);
      assert.ok(
        unique(viewports.map(({ width, height }) => `${width}x${height}`)),
        `${id}: duplicate viewport`,
      );
      assert.ok(
        viewports.some((v) => v.width < 600) &&
          viewports.some((v) => v.width >= 1024),
        `${id}: missing narrow or desktop viewport`,
      );
      const contractFile = `${folder}contract.json`;
      assert.equal(
        contract,
        existsSync(join(cwd, app, contractFile)),
        contractFile,
      );
      const bytes = contract ? read(contractFile) : null;
      const snapshots = validateCases(suite, bytes, id);
      if (requireImages) {
        for (const name of snapshots)
          for (const { width, height } of viewports) {
            const path = `${folder}snapshots/${name}-${width}x${height}.png`;
            assert.equal(
              read(path).subarray(0, 8).toString('hex'),
              '89504e470d0a1a0a',
              path,
            );
          }
      }
      return {
        id,
        module,
        source: app + source,
        ...(defects && { issue: suite.issue }),
        cases: ids,
        viewports,
        scenarioSha256: digest(ui),
        contractSha256: bytes ? digest(bytes) : null,
      };
    },
  );
}

// Known defects are never counted as regular passes. The reproduction command
// reads their original expectations and intentionally has no visual baseline.
export function knownDefects(cwd, registry) {
  const affected = registry.filter(({ id }) =>
    existsSync(join(cwd, app, fixtures, id, 'known-defects.json')),
  );
  return affected.length > 0 ? inspect(cwd, affected, false, true) : [];
}
