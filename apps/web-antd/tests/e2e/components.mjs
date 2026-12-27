import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { loadApifox } from './apifox.mjs';
import {
  app,
  changes,
  checkResults,
  git,
  inspect,
  inventory,
  knownDefects,
  select,
} from './component-suite.mjs';

const root = fileURLToPath(new URL('../../../../', import.meta.url));
const reports = join(root, '.component-reports');
const config = 'tests/e2e/components/playwright.config.mjs';
const read = (file) => JSON.parse(readFileSync(file, 'utf8'));
const write = (message) => process.stdout.write(`${message}\n`);
const playwright = (...args) =>
  execFileSync(
    process.execPath,
    ['./node_modules/@playwright/test/cli.js', ...args],
    { cwd: join(root, app), stdio: 'inherit' },
  );

function list(registry, args) {
  assert.ok(
    args.length === 0 || (args.length === 1 && args[0] === '--json'),
    'Usage: test:components:list [--json]',
  );
  const files = inventory(root, registry);
  if (args.length > 0) {
    write(JSON.stringify({ registry, ...files }, null, 2));
    return;
  }
  write(
    `Vue: ${files.vue.length} | registered: ${registry.length} | unregistered: ${files.unregistered.length} | test files: ${files.unit.length} | direct SFC import hints: ${Object.keys(files.unitHints).length} | legacy scripts: ${files.legacy.length}`,
  );
  for (const entry of registry) {
    const folder = join(root, app, 'tests/e2e/components', entry.id);
    const path = join(folder, 'scenarios.json');
    const count = existsSync(path) ? read(path).cases.length : 0;
    const images = join(folder, 'snapshots');
    const png = existsSync(images)
      ? readdirSync(images).filter((name) => name.endsWith('.png')).length
      : 0;
    write(
      `${entry.id} [${entry.module}] units=${entry.unit.length} cases=${count} snapshots=${png} ${entry.source}`,
    );
  }
  write(
    'Inventory only. No tests executed. Use --json for unregistered files and legacy service risks.',
  );
}

function show(args) {
  assert.ok(args.length <= 1, 'Usage: test:report [run-directory]');
  const latest =
    args[0] ||
    readdirSync(reports)
      .toSorted((a, b) => a.localeCompare(b, 'en'))
      .at(-1);
  assert.ok(latest, 'No component reports');
  const dir = args.length > 0 ? resolve(root, latest) : join(reports, latest);
  const run = read(join(dir, 'run.json'));
  write(`${run.status} • ${run.head} • ${dir}`);
  playwright('show-report', join(dir, 'html'), '--host', '127.0.0.1');
}

function run(mode, selected, context) {
  const defects = knownDefects(root, selected);
  const reproduce = mode === 'bugs';
  if (reproduce)
    assert.equal(
      defects.length,
      selected.length,
      'No known defects for selection',
    );
  const inputs = reproduce ? defects : inspect(root, selected, false);
  for (const { id, cases, issue } of defects)
    write(
      `${reproduce ? 'Reproducing' : 'Not run (known defects)'}: ${id} ${cases.join(', ')} ${issue}`,
    );
  const expected = inputs.flatMap(({ id, cases, viewports }) =>
    cases.flatMap((name) =>
      viewports.map(({ width, height }) => `${id} ${name} ${width}x${height}`),
    ),
  );
  const apifox = loadApifox().source;
  if (process.env.VOG_APIFOX_CONTRACT !== undefined)
    process.env.VOG_APIFOX_CONTRACT = resolve(process.env.VOG_APIFOX_CONTRACT);
  process.env.VOG_APIFOX_SHA256 = apifox.sha256;
  const run = {
    apifox,
    head: git(root, 'rev-parse', 'HEAD').trim(),
    dirty: Boolean(git(root, 'status', '--porcelain', '--untracked-files=all')),
    mode,
    visual: mode === 'visual',
    ...context,
    selected: inputs,
    expectedTests: expected.length,
  };
  process.umask(0o077);
  mkdirSync(reports, { recursive: true });
  const dir = mkdtempSync(join(reports, `${Date.now()}-`));
  const save = (status) =>
    writeFileSync(
      join(dir, 'run.json'),
      `${JSON.stringify({ ...run, status, knownDefects: defects.map((entry) => ({ ...entry, status: reproduce ? status : 'not-run' })) }, null, 2)}\n`,
    );
  write(`Report: ${dir}`);
  save('running');
  try {
    process.env.COMPONENT_IDS = selected.map((entry) => entry.id).join(',');
    process.env.COMPONENT_REPORT_DIR = dir;
    process.env.COMPONENT_VISUAL = run.visual ? '1' : '0';
    process.env.COMPONENT_REPRODUCE_DEFECTS = reproduce ? '1' : '0';
    playwright('test', '--config', config);
    checkResults(read(join(dir, 'results.json')), expected);
    if (context.uncoveredVue.length > 0) {
      save('incomplete');
      process.exitCode = 2;
      console.error(
        'Incomplete: changed Vue files have no registered component cases.',
      );
    } else {
      save('passed');
    }
  } catch (error) {
    save('failed');
    throw error;
  }
}

function main([mode, ...args]) {
  if (mode === 'report') return show(args);
  const registry = read(new URL('component-registry.json', import.meta.url));
  if (mode === 'list') return list(registry, args);
  if (mode === 'check') {
    inspect(root, registry, true);
    knownDefects(root, registry);
    if (args.length > 0) {
      assert.ok(
        args.length === 2 && args[0] === '--base',
        'Usage: check [--base <ref>]',
      );
      const { base } = changes(root, args[1]);
      const additions = git(
        root,
        'diff',
        '--name-only',
        '--diff-filter=A',
        '--find-renames',
        '-z',
        base,
        '--',
        `${app}src/`,
      ).split('\0');
      const pageOwned = new Set();
      const pageRegistry = read(
        new URL('pages/registry.json', import.meta.url),
      );
      for (const page of pageRegistry.pages ?? []) {
        if (page.view) pageOwned.add(app + page.view);
        const suite = read(
          new URL(
            `pages/${page.domain}/${page.id}/scenarios.json`,
            import.meta.url,
          ),
        );
        for (const dep of suite.dependencies ?? []) {
          pageOwned.add(app + dep);
        }
      }
      const missed = additions.filter(
        (path) =>
          /^apps\/web-antd\/src\/(?:components|views)\/.+\.vue$/.test(path) &&
          !path.endsWith('/index.vue') &&
          !registry.some((entry) => app + entry.source === path) &&
          !(path.startsWith(`${app}src/views/`) && pageOwned.has(path)),
      );
      assert.ok(
        missed.length === 0,
        `Register new Vue files: ${missed.join(', ')}`,
      );
    }
    write(
      'Checked registry, JSON inputs and baseline files. Browser tests not executed.',
    );
    return;
  }
  assert.ok(
    [
      'all',
      'bugs',
      'changed',
      'components',
      'frontend-ui',
      'unit',
      'visual',
    ].includes(mode),
    'Unknown mode',
  );
  const dry = args.includes('--dry-run');
  if (dry) args.splice(args.indexOf('--dry-run'), 1);
  if (mode === 'bugs')
    assert.equal(args.length, 1, 'Usage: test:components:bugs <component>');
  if (mode === 'all')
    assert.ok(args.length === 0, 'Use test:components to filter');
  let delta = { base: null, changed: [] };
  if (mode === 'changed') {
    assert.ok(
      args.length === 0 || (args.length === 2 && args[0] === '--base'),
      'Usage: test:components:changed [--base <ref>] [--dry-run]',
    );
    delta = changes(root, args[1] ?? 'origin/dev');
    args = [];
  }
  const { selected, unmapped, uncoveredVue } = select(
    registry,
    args,
    mode === 'changed' ? delta.changed : undefined,
    (path) => existsSync(join(root, path)),
  );
  if (unmapped.length > 0)
    console.warn(
      'Unmapped changes; selecting all registered components:',
      unmapped,
    );
  if (uncoveredVue.length > 0)
    console.warn(
      'Changed Vue files without their own registered cases:',
      uncoveredVue,
    );
  write(
    `Selection: ${selected.map((item) => item.id).join(', ') || 'none (no changes)'}`,
  );
  if (dry || selected.length === 0) {
    write('No tests executed.');
    if (!dry) process.exitCode = 2;
    return;
  }
  if (mode === 'unit') {
    const files = new Set(
      selected.flatMap(({ unit }) => unit.map((path) => app + path)),
    );
    assert.ok(files.size, 'No unit tests registered');
    execFileSync(
      process.execPath,
      ['./node_modules/vitest/vitest.mjs', 'run', ...files],
      { cwd: root, stdio: 'inherit' },
    );
    return;
  }
  run(mode, selected, { ...delta, unmapped, uncoveredVue });
}

try {
  main(process.argv.slice(2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
