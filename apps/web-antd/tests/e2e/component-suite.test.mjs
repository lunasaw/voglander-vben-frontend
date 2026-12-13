import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
// oxlint-disable-next-line vitest/no-import-node-test -- Vitest excludes e2e; this suite runs with node --test.
import test from 'node:test';

import {
  changes,
  checkResults,
  inspect,
  knownDefects,
  select,
} from './component-suite.mjs';

const panel = {
  id: 'Panel',
  module: 'device',
  source: 'src/Panel.vue',
  unit: ['src/panel.test.ts'],
  dependencies: ['src/shared.ts'],
};
const control = {
  id: 'Control',
  module: 'device',
  source: 'src/Control.vue',
  unit: [],
  dependencies: ['src/shared.ts'],
};
const other = {
  id: 'Map',
  module: 'map',
  source: 'src/Map.vue',
  unit: [],
  dependencies: [],
};
const registry = [panel, control, other];
const file = (name) => `apps/web-antd/${name}`;

test('explicit filters select one component or the entire module, never a silent fallback', () => {
  assert.deepEqual(select(registry, ['Panel']).selected, [panel]);
  assert.deepEqual(select(registry, ['--module', 'device']).selected, [
    panel,
    control,
  ]);
  for (const args of [
    ['Unknown'],
    ['--module', 'oops'],
    ['--module'],
    ['Panel', 'oops'],
    ['--all'],
  ]) {
    assert.throws(() => select(registry, args));
  }
});

test('changes include the unit test, component scenario, view, shared and unknown dependencies', () => {
  const byChange = (...paths) =>
    select(
      registry,
      [],
      paths.map((path) => file(path)),
    );
  for (const path of [
    panel.source,
    panel.unit[0],
    'tests/e2e/components/Panel/scenarios.json',
  ]) {
    assert.deepEqual(byChange(path).selected, [panel]);
  }
  assert.deepEqual(byChange('src/shared.ts').selected, [panel, control]);
  assert.deepEqual(byChange(panel.source, other.source).selected, [
    panel,
    other,
  ]);
  assert.deepEqual(
    byChange('tests/e2e/components/runner.mjs').selected,
    registry,
  );
  const gap = byChange(panel.source, 'src/NotCovered.vue');
  assert.deepEqual(gap.selected, registry);
  assert.deepEqual(gap.uncoveredVue, [file('src/NotCovered.vue')]);
  assert.deepEqual(byChange().selected, []);
});

test('deleted and renamed source paths trigger tests without false coverage gaps', () => {
  const old = file('src/WasPanel.vue');
  const added = file('src/New.vue');
  const present = (path) => path !== old;
  const removed = select(registry, [], [old], present);
  assert.deepEqual(removed.unmapped, [old]);
  assert.deepEqual(removed.selected, registry);
  assert.deepEqual(removed.uncoveredVue, []);
  assert.deepEqual(
    select(registry, [], [old, file(panel.source)], present).uncoveredVue,
    [],
  );
  assert.deepEqual(select(registry, [], [old, added], present).uncoveredVue, [
    added,
  ]);
});

test('merge base includes branch commits, staged and unstaged edits, both rename paths, deletes and untracked files', (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'component-git-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) =>
    execFileSync(
      'git',
      [
        '-c',
        'user.name=Test',
        '-c',
        'user.email=test@example.invalid',
        '-c',
        'commit.gpgsign=false',
        '-c',
        'core.hooksPath=/dev/null',
        ...args,
      ],
      { cwd, stdio: 'pipe' },
    );
  const put = (name, text = name) => writeFileSync(join(cwd, name), text);
  git('init', '-b', 'dev');
  for (const name of ['old.vue', 'deleted.vue', 'staged.vue', 'edited.vue'])
    put(name);
  git('add', '.');
  git('commit', '-m', 'base');
  const base = git('rev-parse', 'HEAD').toString().trim();
  git('branch', 'topic');
  put('dev-only.vue');
  git('add', '.');
  git('commit', '-m', 'upstream');
  git('switch', 'topic');
  renameSync(join(cwd, 'old.vue'), join(cwd, 'new.vue'));
  git('add', '.');
  git('commit', '-m', 'rename');
  put('staged.vue', 'new');
  git('add', '.');
  put('edited.vue', 'new');
  rmSync(join(cwd, 'deleted.vue'));
  put('未跟踪.vue');
  assert.deepEqual(changes(cwd, 'dev'), {
    base,
    changed: [
      'deleted.vue',
      'edited.vue',
      'new.vue',
      'old.vue',
      'staged.vue',
      '未跟踪.vue',
    ],
  });
  assert.throws(() => changes(cwd, 'no-such-branch'));
  assert.throws(() => changes(cwd, '--help'));
});

test('partial, skipped, flaky, duplicated or unexpected browser cases cannot attest a run', () => {
  const spec = (title, status = 'expected') => ({
    title,
    tests: [
      { status, expectedStatus: 'passed', results: [{ status: 'passed' }] },
    ],
  });
  const check = (...specs) =>
    checkResults({ suites: [{ suites: [{ specs }] }], errors: [] }, ['A', 'B']);
  check(spec('A'), spec('B'));
  assert.throws(() => check());
  assert.throws(() => check(spec('A')));
  assert.throws(() => check(spec('A'), spec('A')));
  assert.throws(() => check(spec('A'), spec('B', 'skipped')));
  assert.throws(() => check(spec('A'), spec('B', 'flaky')));
  assert.throws(() => check(spec('A'), spec('B'), spec('C')));
});

test('registry requires mapped responses, assertions and safe case and screenshot IDs', (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'component-registry-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const root = join(cwd, 'apps/web-antd');
  const folder = join(root, 'tests/e2e/components/Panel');
  mkdirSync(folder, { recursive: true });
  mkdirSync(join(root, 'src'));
  for (const path of [panel.source, ...panel.unit, ...panel.dependencies])
    writeFileSync(join(root, path), '');
  writeFileSync(
    join(folder, 'contract.json'),
    JSON.stringify({ cases: [{ id: 'ok' }] }),
  );
  const snapshot = { action: 'snapshot', name: 'loaded' };
  const visible = { action: 'visible', text: 'Loaded' };
  const example = { id: 'load', responses: ['ok'], steps: [visible, snapshot] };
  const check = (item = {}, contract = 'contract.json', images = false) => {
    const suite = {
      contract,
      cases: [{ ...example, ...item }],
      viewports: [
        { width: 1440, height: 900 },
        { width: 390, height: 844 },
      ],
    };
    writeFileSync(join(folder, 'scenarios.json'), JSON.stringify(suite));
    return inspect(cwd, [{ ...panel, contract: true }], images);
  };
  assert.match(check()[0].contractSha256, /^[a-f0-9]{64}$/);
  const entries = [{ ...panel, contract: true }];
  assert.deepEqual(knownDefects(cwd, entries), []);
  const defect = {
    issue: 'https://github.com/lunasaw/voglander/issues/1',
    contract: 'contract.json',
    cases: [{ ...example, id: 'failure' }],
    viewports: check()[0].viewports,
  };
  writeFileSync(join(folder, 'known-defects.json'), JSON.stringify(defect));
  assert.deepEqual(knownDefects(cwd, entries)[0].cases, ['failure']);
  assert.deepEqual(check()[0].cases, ['load']);
  delete defect.issue;
  writeFileSync(join(folder, 'known-defects.json'), JSON.stringify(defect));
  assert.throws(() => knownDefects(cwd, entries));
  assert.throws(() => check({}, '../contract.json'));
  assert.throws(() => check({}, 'contract.json', true));
  for (const override of [
    { id: '../other' },
    { steps: [] },
    { steps: [snapshot] },
    { steps: [visible] },
    { steps: [visible, { ...snapshot, name: '../other' }] },
    { responses: [] },
    { responses: ['absent'] },
    { steps: [visible, snapshot, { action: 'ignore' }] },
  ])
    assert.throws(() => check(override));
});
