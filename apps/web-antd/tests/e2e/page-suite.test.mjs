import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import process from 'node:process';
// oxlint-disable-next-line vitest/no-import-node-test -- This harness runs with node --test.
import test from 'node:test';
import { crc32, deflateSync } from 'node:zlib';

import { chromium } from '@playwright/test';

import {
  bounded,
  checkRendering,
  renderingInfo,
  warmBrowser,
} from './page-browser.mjs';
import { prepareBuild } from './page-build.mjs';
import { auditDelta } from './page-delta.mjs';
import { checkOutcome, executeJob } from './page-evidence.mjs';
import { fitsCascadeCard } from './page-grid.mjs';
import { trackImports } from './page-imports.mjs';
import { conclude, createReport, render } from './page-report.mjs';
import {
  checkMenu,
  checkPng,
  describePage,
  fingerprint,
  fixtures,
  inspectPages,
  menuSuites,
  parseInput,
  parseOptions,
  planJobs,
  schedule,
  selectJobs,
  selectPages,
} from './page-suite.mjs';

function temporary(t) {
  const dir = mkdtempSync(join(tmpdir(), 'pages-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function save(path, data) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(
    path,
    typeof data === 'string' || Buffer.isBuffer(data)
      ? data
      : JSON.stringify(data),
  );
}

function png(width = 390, height = 844) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  const chunk = (type, data) => {
    const raw = Buffer.concat([Buffer.from(type), data]);
    const len = Buffer.alloc(4);
    const crc = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    crc.writeUInt32BE(crc32(raw));
    return Buffer.concat([len, raw, crc]);
  };
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.alloc((width + 1) * height))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const main = {
  id: 'main',
  title: '打开页面',
  kind: 'main',
  steps: ['检查标题'],
  responses: [],
  snapshots: ['ready'],
};
const defect = {
  ...main,
  id: 'toolbar',
  kind: 'defect',
  issue: 'https://github.com/lunasaw/voglander/issues/222',
  widths: [390],
  step: '检查标题',
  subject: '图标在视口内',
  checkpoint: 'inside',
  observed: false,
  expected: true,
  recheck: '检查图标完整可见',
};
const accessCases = (r) =>
  r.kind === 'business'
    ? [
        { ...main, id: 'access-menu', access: true },
        { ...main, id: 'access-denied', access: true, denied: true },
      ]
    : [];
function synthetic(t) {
  const web = temporary(t);
  const dir = join(web, fixtures);
  const route = {
    domain: 'books',
    kind: 'business',
    id: 'Books',
    title: '读物',
    path: '/books',
    view: 'src/views/books.vue',
    hidden: false,
    groups: [],
    menu: { marker: '读物', responses: [] },
  };
  const auth = {
    ...route,
    domain: 'public',
    kind: 'auth',
    id: 'Login',
    path: '/auth/login',
    hidden: true,
    view: 'src/views/_core/authentication/login.vue',
  };
  const fallback = {
    ...auth,
    id: 'Missing',
    kind: 'fallback',
    path: '/:path(.*)*',
    view: 'src/views/_core/fallback/not-found.vue',
  };
  const registry = { version: 1, pages: [route, auth, fallback] };
  const input = (path, data) => save(join(dir, path), data);
  input('registry.json', registry);
  input('shared.json', { version: 1, groups: {} });
  input('runtime.mjs', '');
  input('access.mjs', '');
  save(join(web, 'tests/e2e/page-routes.json'), {
    admin: [[route.path, route.view, false]],
    dynamic: [],
  });
  save(
    join(web, 'src/router/routes/core.ts'),
    "import('#/views/_core/fallback/not-found.vue'), path: '/:path(.*)*', name: 'Authentication', path: '/auth', children:[{path: 'login', component: () => import('#/views/_core/authentication/login.vue')}]",
  );
  for (const r of registry.pages) {
    const folder = `${r.domain}/${r.id}/`;
    save(join(web, r.view), '');
    input(`${folder}flow.mjs`, '');
    input(`${folder}contract.json`, { version: 1, responses: {} });
    input(`${folder}scenarios.json`, {
      id: r.id,
      cases: r === route ? [main, defect] : [main],
    });
    for (const c of [main, ...accessCases(r)]) {
      input(`${folder}snapshots/${c.id}-ready-390x844.png`, png());
      input(`${folder}snapshots/${c.id}-ready-1440x900.png`, png(1440, 900));
    }
  }
  const inspect = (args) => inspectPages(web, accessCases, args);
  return { web, dir, input, inspect, registry };
}

await test('registry, route, action, raw input digest and image checks reject silent data loss', (t) => {
  const { web, dir, input, inspect, registry } = synthetic(t);
  const first = inspect({ strictImages: true });
  assert.equal(planJobs(first.pages, false).length, 10);
  assert.equal(planJobs(first.pages, true).length, 2);
  input('shared.json', { version: 1, groups: { broken: { name: 'wrong' } } });
  assert.throws(() => inspect(), /Invalid group/);
  input('shared.json', '{ "version":1, "groups":{} }');
  const [{ menu }] = registry.pages;
  registry.pages[0].menu = { marker: '', responses: [] };
  input('registry.json', registry);
  assert.throws(() => inspect(), /menu marker/);
  registry.pages[0].menu = menu;
  input('registry.json', registry);
  assert.notEqual(first.inputSha256, inspect().inputSha256);
  assert.throws(
    () => parseInput(String.raw`{"id":1,"\u0069d":2}`, 'test'),
    /Duplicate/,
  );
  assert.throws(() => checkPng(png().subarray(0, 24), 'test'));
  assert.throws(() => inspectPages(web, () => []), /access denial/);
  const file = 'books/Books/snapshots/main-ready-390x844.png';
  rmSync(join(dir, file));
  assert.deepEqual(inspect().gaps, [file]);
  assert.throws(() => inspect({ strictImages: true }), /Missing approved/);
  assert.equal(inspect({ readImages: false }).gaps.length, 0);
  const bad = 'books/Books/snapshots/toolbar-ready-390x844.png';
  input(bad, png());
  assert.throws(() => inspect(), /Defect evidence/);
  rmSync(join(dir, bad));
  input('books/Books/snapshots/orphan.png', png());
  assert.throws(() => inspect(), /Orphan/);
  input('books/Books/scenarios.json', {
    id: 'Books',
    cases: [{ ...main, steps: [] }],
  });
  assert.throws(() => inspect(), /missing steps/);
  input('books/Books/scenarios.json', {
    id: 'Books',
    cases: [{ ...main, steps: ['open', 'open'] }],
  });
  assert.throws(() => inspect(), /duplicate/);
  input('registry.json', { ...registry, pages: registry.pages.slice(1) });
  assert.throws(() => inspect(), /Route scope/);
});

await test('selection is exact for a page, module or changed view, conservative elsewhere', (t) => {
  const { inspect } = synthetic(t);
  const { pages } = inspect();
  const select = (...args) =>
    selectPages(pages, ...args).selected.map((p) => p.route.id);
  assert.deepEqual(select(['Books']), ['Books']);
  assert.deepEqual(select(['--module', 'public']), ['Login', 'Missing']);
  assert.throws(() => select(['Bad']));
  assert.deepEqual(select([], ['apps/web-antd/src/views/books.vue']), [
    'Books',
  ]);
  assert.deepEqual(
    select([], ['apps/web-antd/tests/e2e/pages/public/helper.mjs']),
    ['Login', 'Missing'],
  );
  assert.deepEqual(select([], []), []);
  assert.equal(
    select([], ['apps/web-antd/src/views/_core/authentication/login.vue'])
      .length,
    3,
  );
  assert.equal(
    select([], ['apps/web-antd/src/router/routes/core.ts']).length,
    3,
  );
  assert.equal(
    select([], ['apps/web-antd/tests/e2e/pages/runtime.mjs']).length,
    3,
  );
});

await test('one page belongs to a single root menu, even across domains and nested menus', (t) => {
  const { input, inspect, registry } = synthetic(t);
  const { pages: initial } = inspect();
  assert.deepEqual(
    menuSuites(initial).map((m) => m.id),
    ['Books', 'Auth', 'Fallback'],
  );
  assert.deepEqual(initial[1].menuPath, ['认证入口', '读物']);
  assert.deepEqual(initial[2].menuPath, ['兜底页', '读物']);
  const groups = {
    Library: {
      name: 'Library',
      title: '图书馆',
      path: '/library',
      component: '',
    },
    Catalog: {
      name: 'Catalog',
      title: '分类',
      path: '/catalog',
      component: '',
    },
  };
  input('shared.json', { version: 1, groups });
  const [books] = registry.pages;
  books.groups = ['Library', 'Catalog'];
  input('registry.json', registry);
  const { pages } = inspect();
  assert.deepEqual(describePage(pages[0]).menuPath, ['图书馆', '分类', '读物']);
  const other = {
    ...pages[0],
    route: { ...books, domain: 'other', id: 'Shelf' },
  };
  const all = [...pages, other];
  const select = (...filters) =>
    selectPages(all, filters).selected.map((p) => p.route.id);
  assert.deepEqual(select('--menu', 'Library'), ['Books', 'Shelf']);
  assert.deepEqual(select('--module', 'books'), ['Books']);
  assert.deepEqual(select('Books'), ['Books']);
  assert.throws(() => select('--menu', 'Catalog'));
  assert.throws(() => select('--menu', 'Unknown'));
  assert.throws(() => select('--menu', 'Library', 'Books'));
  const shelf = { ...other.route, groups: ['Catalog'] };
  assert.throws(
    () => checkMenu({ pages: [books, shelf] }, { groups }),
    /parent/,
  );
  assert.throws(
    () => checkMenu({ pages: [{ ...books, id: 'Auth' }] }, { groups }),
    /Reserved menu/,
  );
  assert.throws(
    () =>
      checkMenu(
        { pages: [{ ...books, groups: [], hidden: true }] },
        { groups },
      ),
    /group chain/,
  );
  for (const chain of [
    undefined,
    ['Unknown'],
    ['Library', 'Library'],
    [['Library']],
  ]) {
    books.groups = chain;
    input('registry.json', registry);
    assert.throws(() => inspect(), /group chain/);
  }
});

await test('deferred pages and cross-page cases stay in inventory but out of regular viewport counts', (t) => {
  const { input, inspect, registry } = synthetic(t);
  for (const deferredPages of [null, [], { Unknown: '待定' }, { Books: ' ' }]) {
    input('registry.json', { ...registry, deferredPages });
    assert.throws(() => inspect(), /deferred/);
  }
  const deferredPages = { Books: '待确认 <书目>' };
  input('registry.json', { ...registry, deferredPages });
  const suite = inspect();
  const [books, login, missing] = suite.pages;
  login.cases.push({ ...main, id: 'jump', extraPages: ['Missing', 'Books'] });
  const { jobs, selected, deferredCases } = selectJobs(
    suite.pages,
    false,
    undefined,
    deferredPages,
  );
  assert.deepEqual(selected, [login, missing]);
  assert.equal(jobs.length, 4);
  assert.deepEqual(
    deferredCases
      .map((c) => c.caseId)
      .toSorted((a, b) => a.localeCompare(b, 'en')),
    ['access-denied', 'access-menu', 'jump', 'main'],
  );
  assert.deepEqual(deferredCases.at(-1), {
    page: 'Login',
    caseId: 'jump',
    deferredPage: 'Books',
    reason: deferredPages.Books,
  });
  const report = createReport(
    suite,
    { mode: 'all', deferredCases },
    selected,
    jobs,
  );
  assert.deepEqual(report.notSelected, ['Books']);
  assert.deepEqual(report.notRunCases, ['Login/jump']);
  assert.deepEqual(report.menuSuites[0], {
    id: 'Auth',
    title: '认证入口',
    pages: ['Login'],
    caseCount: 1,
  });
  assert.match(render(report), /待确认 &lt;书目&gt;/);
  assert.match(render(report), /认证入口/);
  assert.equal(
    selectJobs([books], false, undefined, deferredPages).jobs.length,
    0,
  );
  assert.equal(
    selectJobs([login], false, 'jump', deferredPages).jobs.length,
    0,
  );
  assert.throws(
    () => selectJobs([login], false, 'other', deferredPages),
    /Unknown case/,
  );
  assert.equal(
    selectJobs([books], true, 'toolbar', deferredPages).jobs.length,
    2,
  );
  assert.equal(selectJobs(suite.pages, false).jobs.length, 12);
});

function play(job, status = 'passed') {
  return async ({ onViewport, onCapture }) => {
    const data = {
      name: 'ready',
      scope: 'viewport',
      buffer: png(job.width, job.height),
    };
    await onViewport(data);
    await onCapture(data);
    const result = {
      status,
      steps: ['检查标题'],
      assertions: [
        { step: '检查标题', matcher: 'toBeVisible', status: 'passed' },
      ],
      snapshots: ['ready'],
      errors: [],
      requests: [],
    };
    if (status !== 'passed')
      result.checkpoint = {
        id: 'inside',
        subject: defect.subject,
        step: defect.step,
        actual: status !== 'reproduced',
        expected: true,
      };
    return result;
  };
}

await test('regular evidence is read-only and missing baselines or mismatches cannot pass', async (t) => {
  const { inspect, dir } = synthetic(t);
  const job = planJobs(inspect().pages, false)[1];
  const file = join(dir, 'books/Books/snapshots/main-ready-390x844.png');
  const before = readFileSync(file);
  const run = async (compare) =>
    executeJob(job, temporary(t), play(job), compare);
  const matched = await run(async () => ({ pixels: 0 }));
  assert.equal(matched.status, 'passed');
  assert.equal(matched.images[0].viewportCompared, true);
  assert.equal(matched.images[0].scope, 'viewport');
  const mismatch = await run(async () => ({ pixels: 1, diff: png() }));
  assert.equal(mismatch.visual, 'failed');
  assert.equal(mismatch.interaction, 'passed');
  assert.equal(mismatch.status, 'failed');
  assert.deepEqual(readFileSync(file), before);
  rmSync(file);
  const missing = await executeJob(
    planJobs(inspect().pages, false)[1],
    temporary(t),
    play(job),
    assert.fail,
  );
  assert.equal(missing.images[0].status, 'missing');
  assert.equal(missing.status, 'failed');
  assert.equal(existsSync(file), false);
});

await test('known defects have separate evidence, controls and outcomes, no acceptance or baseline comparison', async (t) => {
  const suite = synthetic(t).inspect({ readImages: false });
  const jobs = planJobs(suite.pages, true);
  const report = createReport(suite, { mode: 'bugs' }, suite.pages, jobs);
  assert.equal(conclude(report, jobs), 'incomplete');
  for (const [index, job] of jobs.entries()) {
    const status = job.width === 390 ? 'reproduced' : 'control';
    report.results[index] = await executeJob(
      job,
      temporary(t),
      play(job, status),
      assert.fail,
    );
    assert.equal(report.results[index].status, status);
    assert.equal(report.results[index].images[0].compared, false);
    assert.equal(report.results[index].images[0].viewportCompared, false);
    assert.match(report.results[index].images[0].actual, /^defects\//);
  }
  assert.equal(conclude(report, jobs), 'reproduced');
  report.results[1] = await executeJob(
    jobs[1],
    temporary(t),
    play(jobs[1], 'unexpected-recovery'),
    assert.fail,
  );
  assert.equal(conclude(report, jobs), 'needs-review');
  report.results[0] = await executeJob(
    jobs[0],
    temporary(t),
    play(jobs[0], 'reproduced'),
    assert.fail,
  );
  assert.equal(conclude(report, jobs), 'failed');
  report.results[0].title = '<script>alert(1)</script>';
  assert.ok(!render(report).includes('<script>'));
  report.results.pop();
  assert.throws(() => conclude(report, jobs), /Missing/);
});

await test('timeouts and skipped assertions fail without storing payloads', async (t) => {
  const job = planJobs(synthetic(t).inspect().pages, true)[1];
  const timeout = await executeJob(
    job,
    temporary(t),
    async () => {
      throw new Error('Timeout while filling fixture-secret');
    },
    assert.fail,
  );
  assert.equal(timeout.status, 'failed');
  assert.deepEqual(timeout.errors, ['Timeout']);
  assert.ok(!JSON.stringify(timeout).includes('fixture-secret'));
  for (const change of [
    { snapshots: [] },
    { steps: [] },
    { assertions: [] },
    { errors: ['Unexpected request'] },
  ]) {
    const row = await executeJob(
      job,
      temporary(t),
      async (callbacks) => ({
        ...(await play(job, 'reproduced')(callbacks)),
        ...change,
      }),
      assert.fail,
    );
    assert.equal(row.status, 'failed');
  }
});

await test('only builds produced from matching source with unchanged files can be reused', (t) => {
  const cache = temporary(t);
  const source = { head: 'a', sourceSha256: 'source-a' };
  const compile = (_, dir) => {
    save(join(dir, 'index.html'), 'fixture');
    save(join(dir, 'assets/app.js'), 'console.log(1)');
  };
  function run(expected, actual, build = assert.fail, force = false) {
    return prepareBuild(cache, cache, expected, force, build, () => actual);
  }
  const first = run(source, source, compile);
  const cached = run(source, source);
  assert.equal(first.distSha256, cached.distSha256);
  assert.equal(cached.reused, true);
  const updated = { ...source, head: 'b' };
  assert.throws(() => run(source, updated), /Sources changed before reuse/);
  assert.throws(
    () => run(updated, source, compile),
    /Sources changed during build/,
  );
  assert.equal(run(updated, updated, compile).reused, false);
  const dirty = { ...updated, sourceSha256: 'dirty' };
  assert.throws(
    () => run(dirty, updated, compile),
    /Sources changed during build/,
  );
  const latest = run(dirty, dirty, compile);
  assert.equal(latest.reused, false);
  save(join(latest.dist, 'assets/app.js'), 'changed');
  assert.throws(() => run(dirty, dirty), /Dist changed/);
  assert.equal(run(dirty, dirty, compile, true).reused, false);
});

await test('single-case filters keep both widths and reject mixed page and defect selectors', (t) => {
  const { pages } = synthetic(t).inspect();
  const options = parseOptions('pages', [
    'Books',
    '--workers',
    '2',
    '--dry-run',
    '--case',
    'main',
  ]);
  assert.deepEqual(options, {
    args: ['Books'],
    workers: 2,
    dry: true,
    visual: false,
    caseId: 'main',
  });
  assert.equal(parseOptions('all', []).workers, 1);
  assert.equal(parseOptions('all', []).visual, false);
  assert.equal(parseOptions('all', ['--visual']).visual, true);
  assert.throws(() => parseOptions('all', ['--visual', '--visual']));
  assert.throws(() => parseOptions('bugs', ['--visual']));
  const selected = selectPages(pages, options.args).selected;
  assert.deepEqual(
    planJobs(selected, false, options.caseId).map((j) => j.width),
    [1440, 390],
  );
  assert.equal(planJobs(selected, true, 'toolbar').length, 2);
  assert.throws(() => planJobs(selected, false, 'toolbar'));
  assert.throws(() => planJobs(selected, true, 'unknown'));
  assert.throws(() => parseOptions('all', ['--workers', '3']));
  assert.throws(() =>
    parseOptions('pages', ['--module', 'books', '--case', 'main']),
  );
  assert.throws(() => parseOptions('bugs', ['Books', '--case']));
  assert.throws(() => parseOptions('changed', ['--case', 'main']));
});

await test('two isolated workers preserve result order and stop assigning on browser disconnect', async () => {
  const jobs = ['a', 'b', 'c', 'd'];
  const results = [];
  const order = [];
  const gate = Promise.withResolvers();
  await schedule(
    jobs,
    2,
    () => true,
    async (job, index) => {
      if (index === 0) await gate.promise;
      if (index === 1) gate.resolve();
      order.push(job);
      results[index] = job;
    },
  );
  assert.equal(order[0], 'b');
  assert.deepEqual(results, jobs);
  let connected = true;
  const started = [];
  await assert.rejects(
    schedule(
      jobs,
      2,
      () => connected,
      async (job, index) => {
        started.push(job);
        await Promise.resolve();
        if (index === 0) connected = false;
      },
    ),
    /disconnected/,
  );
  assert.deepEqual(started, ['a', 'b']);
});

await test('evidence gate rejects skipped, reordered, pending or unscoped assertions', (t) => {
  const job = planJobs(synthetic(t).inspect().pages, false)[0];
  const steps = ['open', 'assert', 'submit'];
  job.scenario = { ...job.scenario, steps };
  const assertion = { step: 'open', matcher: 'toBeVisible', status: 'passed' };
  const normal = {
    steps,
    assertions: [assertion],
    errors: [],
    requests: [],
    status: 'passed',
    snapshots: ['ready'],
  };
  const verify = (override) =>
    checkOutcome(job, { ...normal, ...override }, [{ name: 'ready' }]);
  assert.doesNotThrow(() =>
    verify({ assertions: [assertion, { ...assertion, step: null }] }),
  );
  for (const change of [
    { steps: ['open'] },
    { steps: ['open', 'submit', 'assert'] },
    { steps: ['open', 'assert', 'assert', 'submit'] },
    { assertions: [{ ...assertion, step: null }] },
    { assertions: [assertion, { ...assertion, status: 'pending' }] },
    { assertions: [assertion, { ...assertion, status: 'rejected' }] },
    { assertions: [{ ...assertion, status: undefined }] },
    { assertions: [{ ...assertion, matcher: '' }] },
  ])
    assert.throws(() => verify(change));
});

await test('a cropped capture cannot claim full-viewport comparison and measurements stay visible', async (t) => {
  const suite = synthetic(t).inspect();
  const jobs = planJobs([suite.pages[0]], false, 'main');
  const job = jobs[1];
  const run = async (callbacks) => {
    const result = await play(job)({
      ...callbacks,
      onCapture: (data) =>
        callbacks.onCapture({ ...data, scope: 'locator', buffer: png(40, 20) }),
    });
    return {
      ...result,
      measurements: [{ step: '检查标题', name: 'right', value: 90 }],
      rejections: [],
    };
  };
  const row = await executeJob(job, temporary(t), run, async () => ({
    pixels: 0,
  }));
  assert.equal(row.status, 'passed');
  const [image] = row.images;
  assert.equal(image.scope, 'locator');
  assert.equal(image.compared, true);
  assert.equal(image.viewportCompared, false);
  assert.notEqual(image.actual, image.viewport);
  assert.equal(row.measurements[0].value, 90);
  const report = createReport(suite, { mode: 'pages' }, [suite.pages[0]], jobs);
  report.results[1] = row;
  assert.match(render(report), /局部比对 · 完整视口仅留证/);
  assert.match(render(report), /right = 90/);
  const bad = await executeJob(
    job,
    temporary(t),
    (callbacks) =>
      play(job)({
        ...callbacks,
        onCapture: (data) =>
          callbacks.onCapture({
            ...data,
            scope: 'viewport',
            buffer: png(40, 20),
          }),
      }),
    assert.fail,
  );
  assert.equal(bad.status, 'failed');
});

await test('failure evidence keeps the active step, safe request template and missed steps', async (t) => {
  const job = planJobs(synthetic(t).inspect().pages, false)[0];
  job.scenario = { ...job.scenario, steps: ['open', 'assert', 'submit'] };
  const run = async () => {
    const error = new Error('unsafe details');
    error.result = {
      steps: ['open', 'assert'],
      failedStep: 'assert',
      assertions: [
        { step: 'assert', matcher: 'toBeVisible', status: 'rejected' },
      ],
      errors: [
        'Unexpected request GET localhost:1234/api/device/private-value?token=private-key',
        'Locator capture hidden or outside viewport private-value',
        'Rejected or pending assertion',
      ],
    };
    throw error;
  };
  const row = await executeJob(job, temporary(t), run, assert.fail);
  assert.equal(row.status, 'failed');
  assert.equal(row.failedStep, 'assert');
  assert.deepEqual(row.unreachedSteps, ['submit']);
  assert.deepEqual(row.unreachedSnapshots, ['ready']);
  assert.equal(row.assertions[0].status, 'rejected');
  assert.equal(row.errors[0], 'Unexpected request GET /api/device/:value');
  assert.equal(row.errors[1], 'Locator capture hidden or outside viewport');
  assert.doesNotMatch(JSON.stringify(row), /unsafe|private|localhost/);
});

await test('new views need a route, an owner or an explicit reason, even for dynamic entries', (t) => {
  const suite = synthetic(t).inspect();
  suite.excluded = {};
  const view = 'src/views/books/New.vue';
  const module = 'src/router/routes/modules/books.ts';
  const files = { [view]: '' };
  const audit = (before = {}, components = []) =>
    auditDelta(
      suite,
      Object.keys(files),
      (path) => before[path],
      (path) => files[path],
      components,
    );
  assert.throws(() => audit(), /New.vue/);
  suite.excluded[view] = ' ';
  assert.throws(() => audit(), /New.vue/);
  suite.excluded[view] = '仅供开发演示';
  audit();
  suite.excluded = {};
  audit({ [view]: 'old' });
  audit({}, [{ source: view }]);
  suite.pages[0].dependencies.push(view);
  audit();
  suite.pages[0].dependencies.pop();
  files['src/views/books.vue'] = "import Panel from './books/Panel.vue'";
  files['src/views/books/Panel.vue'] = "import Child from './New.vue'";
  audit();
  files[module] = "component: () => import('#/views/books/New.vue')";
  assert.throws(() => audit(), /New.vue/);
  assert.throws(() => audit({ [module]: 'export default []' }), /New.vue/);
  files[module] = "component: () => import('#/views/books.vue')";
  audit();
  files[module] = 'export default []';
  assert.throws(() => audit(), /modules\/books.ts/);
  suite.excluded[module] = '仅包含重定向';
  audit();
});

await test('a regular case cannot be hidden as a defect, even on a renamed page', (t) => {
  const { inspect, registry } = synthetic(t);
  const suite = inspect();
  suite.excluded = {};
  const name = `${fixtures}books/Books/scenarios.json`;
  const old = {
    id: 'Books',
    cases: [main, { ...main, id: 'toolbar', kind: 'interaction' }],
  };
  const before = { [name]: JSON.stringify(old) };
  const audit = () =>
    auditDelta(
      suite,
      Object.keys(before),
      (file) => before[file],
      () => undefined,
    );
  assert.throws(audit, /distinct defect/);
  before[`${fixtures}registry.json`] = JSON.stringify(registry);
  suite.pages[0].route.id = 'RenamedBooks';
  assert.throws(audit, /distinct defect/);
  suite.pages[0].cases = suite.pages[0].cases.filter((c) => c.id !== 'toolbar');
  assert.throws(audit, /Missing regular case/);
  suite.excluded['cases/Books/toolbar'] = '工具栏已下线';
  audit();
  before[name] = JSON.stringify({
    ...old,
    cases: [{ ...main, snapshots: ['ready', 'missing'] }],
  });
  assert.throws(audit, /Missing regular snapshot/);
  suite.excluded['cases/Books/main/missing'] = '旧弹窗已下线';
  audit();
  suite.pages.shift();
  assert.throws(audit, /Removed route/);
  suite.excluded['/books'] = '入口已下线';
  audit();
});

await test('hiding a visible route must account for lost generated access coverage', (t) => {
  const { inspect, registry } = synthetic(t);
  const suite = inspect();
  const page = suite.pages[0];
  const previous = JSON.stringify(registry);
  const audit = () =>
    auditDelta(
      suite,
      [`${fixtures}registry.json`],
      () => previous,
      () => undefined,
    );
  suite.excluded = {};
  page.cases = page.cases.filter((c) => c.kind !== 'defect');
  audit();
  page.route.hidden = true;
  page.cases = page.cases.filter((c) => c.id !== 'access-menu');
  assert.throws(audit, /Missing access case: Books\/access-menu/);
  suite.excluded['cases/Books/access-menu'] = '   ';
  assert.throws(audit, /Missing access case/);
  suite.excluded['cases/Books/access-menu'] =
    '菜单入口退役，保留隐藏详情和直接访问校验';
  audit();
  page.cases = page.cases.filter((c) => c.id !== 'access-denied');
  assert.throws(audit, /Missing access case: Books\/access-denied/);
  page.cases.push({ ...main, id: 'access-denied' });
  assert.throws(audit, /Missing access case: Books\/access-denied/);
  suite.pages.shift();
  suite.excluded['/books'] = '整个业务入口下线';
  audit();
});

await test('no run, no screenshot and unconsumed response cannot pass', async (t) => {
  const { inspect, input } = synthetic(t);
  const suite = inspect();
  const jobs = planJobs([suite.pages[0]], false, 'main');
  const report = createReport(suite, { mode: 'pages' }, suite.pages, jobs);
  assert.throws(
    () => conclude({ results: [], expectedTests: 0 }, []),
    /Missing results/,
  );
  for (const row of report.results)
    Object.assign(row, {
      status: 'passed',
      interaction: 'passed',
      visual: 'matched',
    });
  assert.equal(conclude(report, jobs), 'failed');
  const job = jobs[0];
  const lonely = { method: 'GET', path: '/books', body: [] };
  input('books/Books/contract.json', { version: 1, responses: { lonely } });
  assert.throws(() => inspect(), /unused responses/);
  job.scenario = { ...main, responses: ['lonely'] };
  job.p.contract.responses.lonely = lonely;
  const row = await executeJob(job, temporary(t), play(job), assert.fail);
  assert.equal(row.status, 'failed');
  assert.deepEqual(row.errors, ['Unused responses']);
});

await test('reports omit raw route payloads, unknown requests and unapproved checkpoint values', async (t) => {
  const suite = synthetic(t).inspect();
  suite.pages[0].route.menu.secret = 'private-menu';
  const jobs = planJobs(suite.pages, true);
  const report = createReport(suite, { mode: 'bugs' }, suite.pages, jobs);
  const job = jobs[1];
  const run = async (callbacks) => {
    const result = await play(job, 'reproduced')(callbacks);
    result.requests = [
      { id: 'private-id', method: 'GET', path: '/private-path' },
    ];
    Object.assign(result.checkpoint, {
      actual: { secret: 'private-value' },
      expected: 'private-value',
      subject: 'private-text',
    });
    return result;
  };
  const row = await executeJob(job, temporary(t), run, assert.fail);
  report.results[1] = row;
  assert.equal(row.status, 'failed');
  assert.equal(row.checkpoint.actual, '[redacted]');
  assert.doesNotMatch(JSON.stringify(report) + render(report), /private-/);
});

await test('startup retries one stalled renderer before any case, closing it before relaunch', async () => {
  const log = [];
  const failures = [];
  const chromium = {
    async launch(options) {
      assert.equal(options.timeout, 30_000);
      log.push('launch');
      return {
        isConnected: () => true,
        async close() {
          log.push('close');
        },
        async newPage(settings) {
          assert.deepEqual(settings, {
            offline: true,
            serviceWorkers: 'block',
          });
          if (log.length === 1) return new Promise(() => {});
          return { evaluate: async () => true };
        },
      };
    },
  };
  const { diffPage } = await warmBrowser(
    chromium,
    {},
    (event) => failures.push(event),
    () => false,
    10,
  );
  assert.ok(diffPage);
  assert.deepEqual(log, ['launch', 'close', 'launch']);
  assert.deepEqual(failures, [
    { attempt: 1, phase: 'warmup', reason: 'timeout' },
  ]);
  await assert.rejects(
    bounded(new Promise(() => {}), 10, 'Browser session timed out'),
    /timed out/,
  );
  assert.equal(log.length, 3);
});

await test('startup failure is bounded and sanitized, cancellation prevents relaunch', async () => {
  const log = [];
  const chromium = {
    async launch() {
      throw new Error('private-launch-log');
    },
  };
  await assert.rejects(
    warmBrowser(chromium, {}, (event) => log.push(event)),
    /Browser startup failed at launch/,
  );
  assert.deepEqual(
    log,
    [1, 2].map((attempt) => ({ attempt, phase: 'launch', reason: 'failed' })),
  );
  log.length = 0;
  await assert.rejects(
    warmBrowser(
      chromium,
      {},
      (event) => log.push(event),
      () => log.length === 1,
    ),
  );
  assert.equal(log.length, 1);
});

await test('changed shared views select both registered owners and transitive Vue/TypeScript users', (t) => {
  const web = temporary(t);
  const src = (name, code) => save(join(web, 'src', name), code);
  const vue = (name, code) =>
    src(`views/${name}.vue`, `<script setup lang="ts">${code}</script>`);
  const picker = 'image/collection/components/CollectionRegionPicker.vue';
  const data = 'image/collection/data.ts';
  const player = 'media/media-player/players/FlvPlayer.vue';
  const manager = 'media/media-player/MediaPlayerManager.vue';
  vue(
    'image/collection/list',
    "import Picker from './components/CollectionRegionPicker.vue'; import { load } from './data';",
  );
  vue(
    'settings',
    "import.meta.glob<Component>('./image/collection/components/CollectionRegionPicker.vue')",
  );
  src(`views/${data}`, 'export const load = 1;');
  src(`views/${picker}`, '<template><div /></template>');
  src(`views/${player}`, '<template><div /></template>');
  src(
    `views/${manager}`,
    "<script>import Video from './players/FlvPlayer.vue'</script>",
  );
  vue(
    'media/media-player/index',
    "import Player from './MediaPlayerManager.vue'",
  );
  vue('media/list', "import Modal from '#/components/Modal.vue'");
  src(
    'components/Modal.vue',
    "<script>import Player from '../views/media/media-player/index.vue'</script>",
  );
  vue('media/onvif/index', "import { Player } from './modules'");
  src(
    'views/media/onvif/modules/index.ts',
    "export {default as Player} from '../../media-player/index.vue'; export * from '../shared';",
  );
  src('views/media/onvif/shared.ts', "export * from './modules';");
  vue(
    'protocol/onvif',
    "const player = () => import('../media/media-player/index.vue')",
  );
  vue(
    'protocol/gb',
    "import Video from '#/views/media/media-player/players/FlvPlayer.vue'",
  );
  vue(
    'other',
    "// import Player from './media/media-player/index.vue'\nconst a = 1",
  );
  const page = (id, file, extra = []) => ({
    route: { id },
    folder: `${id}/`,
    cases: [],
    dependencies: [
      `src/views/${file}.vue`,
      ...extra.map((name) => `src/views/${name}`),
    ],
  });
  const pages = [
    page('ImageCollection', 'image/collection/list'),
    page('BusinessSettings', 'settings', [data]),
    page('MediaList', 'media/list', [manager, player]),
    page('MediaOnvif', 'media/onvif/index'),
    page('ProtocolLabOnvif', 'protocol/onvif'),
    page('ProtocolLabGb28181', 'protocol/gb'),
    page('Other', 'other'),
  ];
  trackImports(web, pages);
  const select = (...paths) =>
    selectPages(
      pages,
      [],
      paths.map((path) => `apps/web-antd/src/views/${path}`),
    ).selected.map((p) => p.route.id);
  for (const path of [picker, data])
    assert.deepEqual(select(path), ['ImageCollection', 'BusinessSettings']);
  const media = ['MediaList', 'MediaOnvif', 'ProtocolLabOnvif'];
  assert.deepEqual(select(manager), media);
  assert.deepEqual(select(player), [...media, 'ProtocolLabGb28181']);
  assert.deepEqual(select(manager, picker), [
    'ImageCollection',
    'BusinessSettings',
    ...media,
  ]);
  assert.deepEqual(select('other.vue'), ['Other']);
  assert.equal(select('removed-or-unknown.vue').length, pages.length);
  vue('dynamic', 'const load = (name:string) => import(name);');
  pages.push(page('Dynamic', 'dynamic'));
  trackImports(web, pages);
  assert.deepEqual(select('other.vue'), ['Other', 'Dynamic']);
});

await test('native timers require a registered reason and are reported on defects', (t) => {
  const { inspect, input } = synthetic(t);
  const set = (regular, known) =>
    input('books/Books/scenarios.json', {
      id: 'Books',
      cases: [
        { ...main, timers: regular },
        { ...defect, timers: known },
      ],
    });
  set(undefined, 'native');
  const page = describePage(inspect().pages[0]);
  assert.equal(
    page.cases.find((item) => item.id === defect.id).timers,
    'native',
  );
  assert.equal(page.cases[0].timers, undefined);
  for (const option of [true, null, '', 'system', 'mock']) {
    set(undefined, option);
    assert.throws(() => inspect(), /unsupported timer mode/);
  }
  set('native', undefined);
  assert.throws(() => inspect(), /unsupported timer mode/);
});

await test('native timing on a permission case requires a dedicated issue and stays regular', (t) => {
  const { inspect, input } = synthetic(t);
  const timingIssue = 'https://github.com/lunasaw/voglander/issues/268';
  const permission = {
    ...main,
    id: 'no-edit',
    kind: 'permission',
    timers: 'native',
    timingIssue,
  };
  const set = (item) => {
    input('books/Books/scenarios.json', { id: 'Books', cases: [main, item] });
    return inspect({ readImages: false });
  };
  const suite = set(permission);
  const page = describePage(suite.pages[0]);
  const tracked = page.cases.find((item) => item.id === permission.id);
  assert.equal(tracked.timingIssue, timingIssue);
  assert.equal(tracked.timers, 'native');
  assert.equal(tracked.kind, 'permission');
  assert.equal(planJobs(suite.pages, true).length, 0);
  assert.equal(planJobs(suite.pages, false).length, 12);
  for (const wrong of [
    { timers: undefined },
    { timers: 'system' },
    { kind: 'interaction' },
    { ...defect },
    {
      resolvedDefect: {
        issue: defect.issue,
        subject: defect.subject,
        checkpoint: defect.checkpoint,
        expected: true,
        evidence: '已复验',
      },
    },
    ...[
      undefined,
      null,
      '',
      268,
      [timingIssue],
      `${timingIssue}#other`,
      'https://github.com/lunasaw/voglander/issues/0',
      'https://github.com/lunasaw/voglander/pull/268',
      'https://github.com/other/voglander/issues/268',
    ].map((timingIssue) => ({ timingIssue })),
  ]) {
    assert.throws(
      () => set({ ...permission, ...wrong }),
      /unsupported timer mode/,
    );
  }
});

await test('a fixed race retains its native clock and its original input evidence', (t) => {
  const { inspect, input } = synthetic(t);
  const file = 'books/Books/scenarios.json';
  const { issue, subject, checkpoint, expected } = defect;
  const resolvedDefect = {
    issue,
    subject,
    checkpoint,
    expected,
    evidence: '两种视口在原生计时器下复验通过',
  };
  const set = (timers, proof) =>
    input(file, {
      id: 'Books',
      cases: [
        main,
        {
          ...main,
          kind: 'interaction',
          id: defect.id,
          timers,
          resolvedDefect: proof,
        },
      ],
    });
  const audit = () =>
    auditDelta(
      inspect({ readImages: false }),
      [fixtures + file],
      () =>
        JSON.stringify({
          id: 'Books',
          cases: [main, { ...defect, timers: 'native' }],
        }),
      () => undefined,
    );
  set('native', resolvedDefect);
  audit();
  set('native', { ...resolvedDefect, evidence: '' });
  assert.throws(audit, /invalid resolvedDefect/);
  set(undefined, resolvedDefect);
  assert.throws(audit, /Review changed defect inputs/);
});

await test('offline peers require an explicit offer-only mode and accept no other setting', (t) => {
  const { inspect, input } = synthetic(t);
  const set = (value) =>
    input('books/Books/scenarios.json', {
      id: 'Books',
      cases: [{ ...main, webrtc: value }],
    });
  for (const value of [undefined, 'offer-only']) {
    set(value);
    inspect();
  }
  for (const value of [null, '', true, 'native', 'offer-and-answer']) {
    set(value);
    assert.throws(() => inspect(), /unsupported offline peer mode/);
  }
});

await test('defects keep their page, checkpoint and expectation through explicit resolution', (t) => {
  const { inspect, input } = synthetic(t);
  const suite = inspect();
  const path = `${fixtures}books/Books/scenarios.json`;
  let prior = { id: 'Books', cases: [main, defect] };
  const audit = () =>
    auditDelta(
      suite,
      [path],
      () => JSON.stringify(prior),
      () => undefined,
    );
  const page = suite.pages[0];
  audit();
  suite.excluded = { 'cases/Books/toolbar': '已取消' };
  page.cases = [main];
  assert.throws(audit, /Missing recorded defect/);
  for (const change of [
    { id: 'renamed' },
    { checkpoint: 'different' },
    { issue: 'new' },
    { expected: false },
    { subject: 'other' },
    { observed: 0 },
    { widths: [1440] },
    { steps: ['跳过检查'] },
    { snapshots: [] },
  ]) {
    page.cases = [main, { ...defect, ...change }];
    assert.throws(audit, /Missing recorded defect|Changed defect/);
  }
  const repaired = { ...main, id: 'toolbar', kind: 'interaction' };
  page.cases = [main, repaired];
  assert.throws(audit, /Missing resolvedDefect/);
  const { issue, subject, checkpoint, expected } = defect;
  repaired.resolvedDefect = {
    issue,
    subject,
    checkpoint,
    expected,
    evidence: '两种视口逐步回放，工具栏图标完整可见',
  };
  audit();
  for (const wrong of [
    { issue: 'other' },
    { expected: false },
    { evidence: '' },
  ]) {
    page.cases = [
      main,
      { ...repaired, resolvedDefect: { ...repaired.resolvedDefect, ...wrong } },
    ];
    assert.throws(audit, /Changed defect|Missing resolvedDefect/);
  }
  page.cases = [main, repaired];
  page.route.id = 'Different';
  assert.throws(audit, /Missing defect page/);
  page.route.id = 'Books';
  prior = { id: 'Books', cases: page.cases };
  input('books/Books/scenarios.json', prior);
  inspect({ readImages: false });
  page.cases = [main, { ...main, id: 'toolbar' }];
  assert.throws(audit, /Lost resolution evidence/);
  repaired.resolvedDefect.evidence = ' ';
  input('books/Books/scenarios.json', prior);
  assert.throws(() => inspect({ readImages: false }), /invalid resolvedDefect/);
});

await test('reset cases bind two responses, subscriptions bind an allowed page, path and exact topics', async (t) => {
  const { inspect, input } = synthetic(t);
  const shared = {
    version: 1,
    groups: {},
    events: ['/api/events'],
    auth: { accessToken: 'fixture.test' },
    eventTopics: {
      Books: ['books', 'books,stock', 'event.created,event.updated'],
    },
  };
  for (const diff of [
    { auth: { accessToken: 'untrusted' } },
    { eventTopics: { Missing: ['books'] } },
    { eventTopics: { Books: ['*'] } },
    { eventTopics: { Books: ['event.*'] } },
    { eventTopics: { Books: ['event.'] } },
    { eventTopics: { Books: ['.event'] } },
    { eventTopics: { Books: ['event..created'] } },
    { eventTopics: { Books: ['event.created,event.created'] } },
    { eventTopics: { Books: ['books', 'books'] } },
    { events: ['/api/events?token=private'] },
  ]) {
    input('shared.json', { ...shared, ...diff });
    assert.throws(() => inspect(), /event|synthetic/);
  }
  input('shared.json', shared);
  const saveResponse = (response) =>
    input('books/Books/contract.json', {
      version: 1,
      responses: { list: response },
    });
  const set = (responses) =>
    input('books/Books/scenarios.json', {
      id: 'Books',
      cases: [{ ...main, responses, resetTo: 'list' }],
    });
  saveResponse({ method: 'GET', path: '/api/list', body: [] });
  for (const ids of [['list'], ['list', 'list', 'list']]) {
    set(ids);
    assert.throws(() => inspect(), /resetTo/);
  }
  set(['list', 'list']);
  inspect();
  saveResponse({
    method: 'GET',
    path: '/api/events',
    query: { topics: 'other' },
    hold: 'stream',
  });
  assert.throws(() => inspect(), /unauthorized event/);
  input('books/Books/contract.json', { version: 1, responses: {} });
  input('books/Books/scenarios.json', { id: 'Books', cases: [main] });
  const suite = inspect();
  const jobs = planJobs(suite.pages, false, '').slice(0, 2);
  const job = jobs[0];
  const report = createReport(suite, { mode: 'pages' }, suite.pages, jobs);
  const run = (subscription) =>
    executeJob(
      job,
      temporary(t),
      async (callbacks) => ({
        ...(await play(job)(callbacks)),
        subscriptions: [subscription],
      }),
      async () => ({ pixels: 0 }),
    );
  const allowed = { path: '/api/events', topics: 'books', reconnect: true };
  const row = await run({ ...allowed, token: 'secret-token' });
  report.results[0] = row;
  assert.equal(row.status, 'passed');
  assert.deepEqual(row.subscriptions, [allowed]);
  assert.match(render(report), /事件流 \/api\/events · books · 重连/);
  assert.doesNotMatch(
    JSON.stringify(report) + render(report),
    /secret-token|fixture\.test/,
  );
  for (const diff of [
    { path: '/api/events?token=secret-token' },
    { topics: 'private' },
    { reconnect: 'true' },
  ]) {
    const rejected = await run({ ...allowed, ...diff });
    assert.equal(rejected.status, 'failed');
    assert.deepEqual(rejected.subscriptions, []);
  }
});

await test('renamed view aliases and unresolved route modules require explicit review', (t) => {
  const suite = synthetic(t).inspect();
  const file = 'src/router/routes/modules/books.ts';
  const source =
    "export default [{ path:'/books', children:[{ path:'legacy', component:()=>import('#/views/books.vue') }] }]";
  const audit = (code) =>
    auditDelta(
      suite,
      [file],
      () => source,
      () => code,
    );
  audit(source);
  const alias = source.replace('legacy', 'new-arrival');
  assert.throws(() => audit(alias), /books\/new-arrival/);
  suite.excluded = { '/books/new-arrival': '后端权限别名，入口沿用 /books' };
  audit(alias);
  const indirect = source.replace("'legacy'", 'getPath()');
  assert.throws(() => audit(indirect), /modules\/books.ts/);
  suite.excluded = { [file]: '开发路由由权限表生成，已人工核对' };
  audit(indirect);
});

await test('defect evidence follows the case identity, referenced payloads and menu, not unrelated fixtures', (t) => {
  const { inspect } = synthetic(t);
  const suite = inspect();
  const page = suite.pages[0];
  page.contract.responses = {
    list: { method: 'GET', path: '/list', body: { permissions: ['11'] } },
    unrelated: { body: 1 },
  };
  suite.shared.auth = { user: { roles: ['admin'] } };
  const item = page.cases.find((c) => c.kind === 'defect');
  const generated = page.cases.filter((c) => c.access);
  item.responses = ['list'];
  const scenario = `${fixtures + page.folder}scenarios.json`;
  const contract = `${fixtures + page.folder}contract.json`;
  const shared = `${fixtures}shared.json`;
  const registry = `${fixtures}registry.json`;
  const before = {
    [scenario]: JSON.stringify({ id: 'Books', cases: [main, item] }),
    [contract]: JSON.stringify(page.contract),
    [shared]: JSON.stringify(suite.shared),
    [registry]: JSON.stringify(suite.registry),
  };
  const audit = (...paths) =>
    auditDelta(
      suite,
      paths,
      (path) => before[path],
      () => undefined,
    );
  page.contract.responses.unrelated.body = 2;
  audit(contract);
  page.contract.responses.list.body.permissions = [];
  assert.throws(() => audit(contract), /Review changed defect inputs/);
  page.contract.responses.list.body.permissions = ['11'];
  const changed = (diff) => {
    const replacement = { ...item, ...diff };
    page.cases = [main, replacement];
    assert.throws(() => audit(scenario), /Review changed defect inputs/);
  };
  for (const diff of [
    { roles: ['viewer'] },
    { codes: ['guest'] },
    { params: { name: 'changed' } },
    { user: { id: 2 } },
    { entry: '/other' },
  ])
    changed(diff);
  page.cases = [main, item, ...generated];
  suite.shared.auth.user.roles = ['guest'];
  assert.throws(() => audit(shared), /Review changed defect inputs/);
  suite.shared.auth.user.roles = ['admin'];
  page.route.title = '新入口';
  assert.throws(() => audit(registry), /Review changed defect inputs/);
  page.route.title = '读物';
  item.roles = ['viewer'];
  let proof;
  assert.throws(
    () => audit(scenario),
    (error) => {
      const [, from, to] = error.message.match(
        /before (\w{64}) · after (\w{64})/,
      );
      proof = {
        before: from,
        after: to,
        reason: '合成用户角色迁移',
        review:
          'https://github.com/lunasaw/voglander/issues/222#issuecomment-123',
      };
      return true;
    },
  );
  item.inputReviews = [{ ...proof, review: 'approved' }];
  assert.throws(() => audit(scenario), /Review changed defect inputs/);
  item.inputReviews = [proof];
  audit(scenario);
  before[scenario] = JSON.stringify({ id: 'Books', cases: [main, item] });
  item.inputReviews = [];
  assert.throws(() => audit(scenario), /Lost input review history/);
});

await test('rendering evidence comes from the active test runner and excludes arbitrary process and launch data', (t) => {
  const browser = { version: () => '147.0.1234.9' };
  const args = [
    '--disable-partial-raster',
    '--run-all-compositor-stages-before-draw',
    '--num-raster-threads=1',
    '--disable-gpu',
    '--disable-gpu-compositing',
    '--disable-skia-runtime-opts',
    '--force-color-profile=srgb',
    '--disable-raster-dynamic-scale',
    '--disable-features=PaintHolding',
    '--disable-threaded-animation',
    '--disable-threaded-scrolling',
  ];
  const options = {
    channel: 'chrome',
    args: [
      ...args,
      '--proxy-server=private-host',
      '--user-data-dir=/private-folder',
    ],
    env: { API_TOKEN: 'private-token' },
    executablePath: '/private-bin',
  };
  const shared = {
    language: 'zh-CN',
    timezone: 'Asia/Shanghai',
    now: '2026-01-15T04:00:00.000Z',
    auth: { accessToken: 'private-secret' },
  };
  const info = renderingInfo(browser, options, shared);
  const runner = createRequire(import.meta.resolve('@playwright/test'));
  assert.equal(runner('playwright').chromium, chromium);
  assert.equal(
    info.playwrightVersion,
    runner('playwright/package.json').version,
  );
  assert.equal(info.version, browser.version());
  assert.equal(info.nodeVersion, process.version);
  assert.equal(info.platform, process.platform);
  assert.equal(info.arch, process.arch);
  assert.deepEqual(info.args, args);
  const { sha256, ...payload } = info;
  assert.equal(sha256, fingerprint(payload));
  assert.equal(
    renderingInfo(browser, { channel: 'chrome', args }, shared).sha256,
    sha256,
  );
  assert.notEqual(
    renderingInfo({ version: () => '147.0.1234.10' }, options, shared).sha256,
    sha256,
  );
  assert.throws(() =>
    checkRendering({ ...options, args: args.slice(1) }, shared),
  );
  assert.throws(() =>
    checkRendering({ ...options, args: [...args, args[0]] }, shared),
  );
  assert.notEqual(
    renderingInfo(browser, { ...options, args: args.toReversed() }, shared)
      .sha256,
    sha256,
  );
  assert.throws(() =>
    checkRendering(
      { ...options, args: [...args, '--num-raster-threads=2'] },
      shared,
    ),
  );
  assert.throws(() =>
    checkRendering(options, { ...shared, timezone: 'private-host' }),
  );
  assert.throws(() =>
    renderingInfo({ version: () => 'private-version' }, options, shared),
  );
  const suite = synthetic(t).inspect();
  const report = createReport(
    suite,
    { mode: 'pages' },
    suite.pages,
    planJobs(suite.pages, false),
  );
  report.rendering = info;
  const html = render(report);
  assert.ok(
    html.includes(sha256) &&
      html.includes(browser.version()) &&
      html.includes(info.playwrightVersion),
  );
  assert.doesNotMatch(
    JSON.stringify(report) + html,
    /private-|API_TOKEN|executablePath/,
  );
});

await test('changed runtime and shared JSON run all pages, local flows and data select their owners and callers', (t) => {
  const { pages } = synthetic(t).inspect();
  const select = (...files) =>
    selectPages(
      pages,
      [],
      files.map((file) => `apps/web-antd/tests/e2e/${file}`),
    ).selected.map((p) => p.route.id);
  for (const file of [
    'pages/runtime.mjs',
    'pages/access.mjs',
    'pages/registry.json',
    'pages/shared.json',
    'page-routes.json',
    'page-grid.mjs',
    'page-browser.mjs',
  ])
    assert.deepEqual(select(file), ['Books', 'Login', 'Missing']);
  for (const file of [
    'flow.mjs',
    'contract.json',
    'scenarios.json',
    'snapshots/main-ready-390x844.png',
  ])
    assert.deepEqual(select(`pages/books/Books/${file}`), ['Books']);
  pages[1].cases[0].extraPages = ['Books'];
  assert.deepEqual(select('pages/books/Books/contract.json'), [
    'Books',
    'Login',
  ]);
  assert.deepEqual(
    select('pages/books/Books/scenarios.json', 'pages/shared.json'),
    ['Books', 'Login', 'Missing'],
  );
});

await test('poll intervals belong to one mandatory repeatable GET without a hold', (t) => {
  const { inspect, input } = synthetic(t);
  const nodes = {
    method: 'GET',
    path: '/nodes',
    body: [],
    repeat: true,
    pollIntervalMs: 10_000,
  };
  const configure = (value, ids = ['nodes']) => {
    input('books/Books/contract.json', {
      version: 1,
      responses: { nodes: value },
    });
    input('books/Books/scenarios.json', {
      id: 'Books',
      cases: [{ ...main, responses: ids }],
    });
    inspect();
  };
  configure(nodes);
  configure({ ...nodes, hold: false });
  for (const pollIntervalMs of [
    null,
    0,
    -1,
    0.2,
    '10000',
    Number.MAX_SAFE_INTEGER + 1,
  ])
    assert.throws(
      () => configure({ ...nodes, pollIntervalMs }),
      /pollIntervalMs/,
    );
  for (const change of [
    { method: 'POST' },
    { repeat: false },
    { hold: true },
    { hold: 'stream' },
  ])
    assert.throws(
      () => configure({ ...nodes, ...change }),
      /pollIntervalMs|only GET/,
    );
  assert.throws(
    () => configure(nodes, ['nodes', 'nodes']),
    /duplicate polling response/,
  );
});

await test('extra polls have independent elapsed times, mandatory calls and sanitized failures', async (t) => {
  const { inspect, input } = synthetic(t);
  const nodes = {
    method: 'GET',
    path: '/nodes',
    body: [],
    repeat: true,
    pollIntervalMs: 10_000,
  };
  const plain = { method: 'GET', path: '/manual', body: [] };
  input('books/Books/contract.json', {
    version: 1,
    responses: { nodes, drawerNodes: nodes, plain },
  });
  input('books/Books/scenarios.json', {
    id: 'Books',
    cases: [{ ...main, responses: ['nodes', 'drawerNodes', 'plain'] }],
  });
  const suite = inspect();
  const jobs = planJobs([suite.pages[0]], false, 'main');
  const job = jobs[0];
  const first = { id: 'nodes', method: 'GET', path: '/nodes' };
  const second = { ...first, id: 'drawerNodes' };
  const manual = { id: 'plain', method: 'GET', path: '/manual' };
  const poll = (elapsed, request = first) => ({
    ...request,
    pollElapsedMs: elapsed,
  });
  const run = (requests, errors = []) =>
    executeJob(
      job,
      temporary(t),
      async (callbacks) => ({
        ...(await play(job)(callbacks)),
        requests,
        errors,
      }),
      async () => ({ pixels: 0 }),
    );
  const valid = [
    first,
    second,
    manual,
    poll(10_000),
    poll(21_000),
    poll(10_000, second),
  ];
  const result = await run(valid);
  assert.equal(result.status, 'passed');
  assert.deepEqual(result.requests, valid);
  const report = createReport(suite, { mode: 'pages' }, suite.pages, jobs);
  report.results[0] = result;
  assert.match(render(report), /nodes \(\+21000 ms\)/);
  const initial = await run([first, second, manual]);
  assert.equal(initial.status, 'passed');
  const missing = await run([first, poll(10_000), manual]);
  assert.deepEqual(missing.errors, ['Unused responses']);
  const extra = await run([first, second, manual, manual]);
  assert.deepEqual(extra.errors, ['Repeated request']);
  for (const requests of [
    [poll(10_000), second, manual],
    [first, second, poll(10_000, manual)],
    [first, second, manual, first],
    [first, second, manual, poll(9999)],
    [first, second, manual, poll('private-value')],
    [first, second, manual, poll(10_000.5)],
    [first, second, manual, poll(Number.MAX_SAFE_INTEGER + 1)],
    [first, second, manual, poll(10_000), poll(19_999)],
    [first, second, manual, poll(25_000), poll(21_000)],
  ]) {
    const row = await run(requests);
    assert.equal(row.status, 'failed');
    assert.deepEqual(row.errors, ['Unexpected poll request']);
    assert.equal(row.requests.at(-1).pollElapsedMs, undefined);
    assert.doesNotMatch(JSON.stringify(row), /private-value/);
  }
  const blocked = await run(
    [first, second, manual],
    ['Unexpected poll request private-token'],
  );
  assert.deepEqual(blocked.errors, ['Unexpected poll request']);
  job.scenario.requirePoll = 'nodes';
  const withPoll = await run(valid);
  assert.equal(withPoll.status, 'passed');
  const onlyInitial = await run(valid.slice(0, 3));
  assert.deepEqual(onlyInitial.errors, ['Missing required poll']);
  const otherSelector = await run([...valid.slice(0, 3), poll(10_000, second)]);
  assert.deepEqual(otherSelector.errors, ['Missing required poll']);
  const fakeFirst = await run([poll(10_000), second, manual]);
  assert.deepEqual(fakeFirst.errors, ['Unexpected poll request']);
  const rawError = await run(valid, ['Missing required poll private-secret']);
  assert.deepEqual(rawError.errors, ['Missing required poll']);
});

await test('requirePoll binds a declared polling ID and remains part of the defect input', (t) => {
  const { input, inspect } = synthetic(t);
  const plain = { method: 'GET', path: '/nodes', body: [] };
  const nodes = { ...plain, repeat: true, pollIntervalMs: 10_000 };
  input('books/Books/contract.json', {
    version: 1,
    responses: { nodes, plain },
  });
  const saveCase = (requirePoll, responses = ['nodes', 'plain']) => {
    const cases = [
      { ...main, responses, requirePoll },
      { ...defect, responses: ['nodes'] },
    ];
    input('books/Books/scenarios.json', { id: 'Books', cases });
    return inspect();
  };
  for (const id of ['unknown', 'plain', '', null, true])
    assert.throws(() => saveCase(id), /requirePoll/);
  assert.throws(() => saveCase('nodes', ['plain']), /requirePoll/);
  const suite = saveCase('nodes');
  const page = suite.pages[0];
  assert.equal(describePage(page).cases[0].requirePoll, 'nodes');
  const old = JSON.stringify({
    id: 'Books',
    cases: page.cases.filter((c) => !c.access),
  });
  page.cases[1].requirePoll = 'nodes';
  assert.throws(
    () =>
      auditDelta(
        suite,
        [`${fixtures}books/Books/scenarios.json`],
        () => old,
        () => undefined,
      ),
    /Review changed defect inputs/,
  );
});

await test('the JSON inventory preserves declared order and reports extra transitive views separately', (t) => {
  const { web, input, inspect } = synthetic(t);
  const explicit = ['src/views/z.ts', 'src/views/a.ts'];
  const extra = 'src/views/Leaf.vue';
  for (const name of explicit) save(join(web, name), '');
  save(join(web, extra), '<template><span /></template>');
  save(
    join(web, 'src/views/z.ts'),
    "export {default as Leaf} from './Leaf.vue'",
  );
  input('books/Books/scenarios.json', {
    id: 'Books',
    dependencies: explicit,
    cases: [main, defect],
  });
  const suite = inspect();
  const [page] = suite.pages;
  const report = createReport(
    suite,
    { mode: 'pages' },
    [page],
    planJobs([page], false),
  );
  const expected = [page.route.view, ...explicit];
  assert.deepEqual(describePage(page).dependencies, expected);
  assert.deepEqual(report.selected[0].dependencies, expected);
  assert.deepEqual(suite.trackedDependencies.Books, [extra]);
  assert.deepEqual(report.trackedDependencies, suite.trackedDependencies);
  const path = `apps/web-antd/${extra}`;
  assert.deepEqual(selectPages(suite.pages, [], [path]).selected, [page]);
  auditDelta(
    suite,
    [extra],
    () => undefined,
    (name) => (name === extra ? '' : undefined),
  );
});

await test('script-free report prioritizes anomalous rows and preserves numeric, escaped evidence links', (t) => {
  const suite = synthetic(t).inspect();
  const pages = suite.pages.slice(0, 2);
  const report = createReport(
    suite,
    { mode: 'pages' },
    pages,
    planJobs(pages, false),
  );
  report.selected[0].title = '书 <script> & "目录"';
  report.knownDefects = Array.from({ length: 57 }, () => ({
    ...report.knownDefects[0],
  }));
  const cases = [
    'passed',
    'unexpected-recovery',
    'control',
    'pending-review',
    'failed',
    'reproduced',
    'not-run',
  ];
  const base = report.results[0];
  report.results = cases.map((status, i) => ({
    ...base,
    page: pages[i % 2].route.id,
    caseId: `case-<${i}>`,
    status,
    failedStep: status === 'failed' ? '<img src="private">' : undefined,
    images:
      i === 0
        ? [
            {
              name: 'ready',
              actual: 'candidates/books/Books/ready.png',
              diff: 'javascript:alert(1)',
              scope: 'viewport',
              status: 'matched',
              compared: true,
              viewportCompared: true,
            },
          ]
        : [],
  }));
  report.expectedTests = cases.length;
  const original = structuredClone(report);
  const html = render(report);
  assert.deepEqual(report, original);
  assert.match(html, /default-src 'none'; style-src 'unsafe-inline'/);
  assert.doesNotMatch(html, /<script|<img|javascript:/);
  assert.match(html, /书 &lt;script&gt; &amp; &quot;目录&quot;/);
  assert.match(html, /href="candidates\/books\/Books\/ready.png"/);
  for (const label of [
    '常规通过',
    '对照',
    '失败',
    '缺陷复现',
    '意外恢复',
    '待复核',
    '未执行',
  ])
    assert.ok(html.includes(`${label} <strong>1</strong>`));
  assert.match(html, /<details><summary>已知缺陷 · 57 项<\/summary>/);
  assert.match(html, /<details><summary>未执行 · 1 条视口记录，未选 1 页/);
  assert.match(html, /href="#page-1">[^<]+ · 4 条/);
  assert.match(html, /href="#page-2">[^<]+ · 3 条/);
  const priorities = html.split('按页面跳转')[0];
  assert.deepEqual(
    [...priorities.matchAll(/href="#row-(\d+)"/g)].map((m) => m[1]),
    ['5', '2', '4'],
  );
  const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(ids.length, 10);
  assert.equal(new Set(ids).size, ids.length);
  for (const [, target] of html.matchAll(/href="#([^"]+)"/g))
    assert.ok(ids.includes(target));
  assert.ok(html.includes('id="row-5"') && html.includes('id="page-2"'));
  assert.match(html, /tr:target/);
  assert.match(html, /@media\(max-width:42rem\)/);
});

await test('copyable reruns use only validated identifiers and the correct regular or defect runner', (t) => {
  const suite = synthetic(t).inspect();
  const pages = suite.pages.slice(0, 1);
  for (const bugs of [false, true]) {
    const mode = bugs ? 'bugs' : 'all';
    const report = createReport(suite, { mode }, pages, planJobs(pages, bugs));
    const job = report.results[0];
    job.title = 'Bad title && do-not-run';
    job.path = '/fake?value=*';
    const cmd = bugs
      ? 'pnpm test:pages:bugs Books --case toolbar'
      : 'pnpm test:pages Books --case main';
    const commands = () =>
      [...render(report).matchAll(/<code>([^<]+)<\/code>/g)].map(
        (match) => match[1],
      );
    assert.equal(commands().length, report.results.length);
    assert.equal(commands()[0], cmd);
    assert.ok(
      render(report).includes('步骤与断言</summary><p>双视口复跑 <code>'),
    );
    const original = { ...job };
    for (const field of ['page', 'caseId']) {
      for (const value of [
        '--help',
        'item;echo',
        'Case Name',
        'Case\n',
        'a/&b',
        'x<script>',
        null,
        ['Books'],
      ]) {
        job[field] = value;
        assert.equal(commands().length, report.results.length - 1);
        job[field] = original[field];
      }
    }
  }
});

await test('cascade permits fractional toolbar layout but rejects actual scrolling and clipped controls', () => {
  const state = {
    scrollTop: 0,
    scrollOverflow: 0,
    parentOverflow: 0,
    cardHeight: 724.140625,
    parentHeight: 724,
    cardPixels: 724,
    parentPixels: 724,
    cardBottom: 828.140625,
    parentBottom: 828,
    pagerTop: 784.140625,
    pagerBottom: 820.140625,
    activeTop: 793.234375,
    activeBottom: 819.03125,
  };
  assert.equal(fitsCascadeCard(state), true);
  for (const patch of [
    { scrollTop: 1 },
    { scrollOverflow: 1 },
    { parentOverflow: 1 },
    { cardPixels: 725 },
    { cardHeight: 725 },
    { cardBottom: 829 },
    { pagerBottom: 828.01 },
    { activeTop: 784 },
    { activeBottom: 820.15 },
  ])
    assert.equal(fitsCascadeCard({ ...state, ...patch }), false);
});

await test('replay verifies every interaction without comparing image pixels', async (t) => {
  const suite = synthetic(t).inspect();
  const jobs = planJobs(suite.pages, false).slice(0, 2);
  const report = createReport(
    suite,
    { mode: 'pages', replay: true },
    suite.pages,
    jobs,
  );
  const compare = () => assert.fail('unexpected pixel comparison');
  for (const [i, job] of jobs.entries()) {
    report.results[i] = await executeJob(
      job,
      temporary(t),
      play(job),
      compare,
      { replay: true },
    );
    assert.equal(report.results[i].interaction, 'passed');
    assert.equal(report.results[i].visual, 'evidence');
    assert.equal(report.results[i].images[0].compared, false);
  }
  assert.equal(conclude(report, jobs), 'passed');
  assert.equal(conclude({ ...report, replay: false }, jobs), 'failed');
  const row = report.results[0];
  row.interaction = 'failed';
  assert.equal(conclude(report, jobs), 'failed');
  row.interaction = 'passed';
  row.images = [];
  assert.equal(conclude(report, jobs), 'failed');
  const job = jobs[0];
  const failed = await executeJob(
    job,
    temporary(t),
    async (cb) => ({
      ...(await play(job)(cb)),
      errors: ['Unused responses'],
    }),
    compare,
    { replay: true },
  );
  assert.equal(failed.status, 'failed');
  assert.equal(failed.interaction, 'failed');
});
