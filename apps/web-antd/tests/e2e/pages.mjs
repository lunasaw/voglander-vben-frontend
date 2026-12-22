import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { chromium, expect } from '@playwright/test';

import { bindPage, loadApifox } from './apifox.mjs';
import { app } from './component-suite.mjs';
import {
  bounded,
  checkRendering,
  closeBrowser,
  renderingInfo,
  warmBrowser,
} from './page-browser.mjs';
import { currentSource, distHash, prepareBuild } from './page-build.mjs';
import { pageChanges } from './page-delta.mjs';
import { executeJob, pixelDiff } from './page-evidence.mjs';
import { conclude, createReport, saveReport } from './page-report.mjs';
import {
  describePage,
  inspectPages,
  menuSuites,
  parseOptions,
  schedule,
  selectJobs,
  selectPages,
  viewports,
} from './page-suite.mjs';

const root = fileURLToPath(new URL('../../../../', import.meta.url));
const web = join(root, app);
const reports = join(root, '.page-reports');
const write = (message) => process.stdout.write(`${message}\n`);

function show(args) {
  assert.ok(args.length <= 1, 'Usage: test:pages:report [directory]');
  const latest =
    args[0] ??
    readdirSync(reports)
      .filter((name) => /^\d+-/.test(name))
      .toSorted()
      .at(-1);
  assert.ok(latest, 'No page reports');
  const dir = args.length > 0 ? resolve(root, latest) : join(reports, latest);
  const report = JSON.parse(readFileSync(join(dir, 'run.json'), 'utf8'));
  write(
    [
      report.status,
      report.head,
      report.mode,
      `${report.expectedTests} planned`,
    ].join(' · '),
  );
  write(join(dir, 'index.html'));
}

function list(suite, args) {
  assert.ok(
    args.length === 0 || (args.length === 1 && args[0] === '--json'),
    'Usage: test:pages:list [--json]',
  );
  const { inputSha256, hashes, excluded, gaps, trackedDependencies } = suite;
  const pages = suite.pages.map((p) => describePage(p));
  const menus = menuSuites(suite.pages);
  const { deferredPages = {} } = suite.registry;
  if (args.length > 0) {
    write(
      JSON.stringify(
        {
          inputSha256,
          hashes,
          viewports,
          excluded,
          gaps,
          menuSuites: menus,
          deferredPages,
          pages,
          trackedDependencies,
        },
        null,
        2,
      ),
    );
    return;
  }
  for (const menu of menus) {
    write(menuSummary(menu));
    for (const p of pages.filter((page) => page.menuId === menu.id))
      write(
        [
          `  ${p.menuPath.join(' / ')}`,
          p.id,
          p.domain,
          p.path,
          p.kind,
          p.cases
            .map((c) => c.id + (c.kind === 'defect' ? ' (defect)' : ''))
            .join(', '),
        ].join(' · '),
      );
  }
  for (const [id, reason] of Object.entries(deferredPages))
    write(`Deferred ${id} · ${reason}`);
  for (const [path, reason] of Object.entries(excluded))
    write(`Excluded ${path} · ${reason}`);
  write(
    `${pages.length} pages · ${gaps.length} missing baselines · input SHA-256 ${
      inputSha256
    }`,
  );
  write('Inventory only. No browser tests executed.');
}

function menuSummary({ id, title, pages, caseCount }) {
  return `Menu: ${id} · ${title} · ${pages.length} 页 · ${caseCount} 个场景`;
}

function plan(mode, argv, suite) {
  assert.ok(['all', 'bugs', 'changed', 'pages'].includes(mode), 'Unknown mode');
  const { args, dry, caseId, visual, workers } = parseOptions(mode, argv);
  let delta = { base: null, changed: [] };
  if (mode === 'changed') {
    assert.ok(
      args.length === 0 || (args.length === 2 && args[0] === '--base'),
      'Usage: test:pages:changed [--base <ref>]',
    );
    delta = pageChanges(root, args[1] ?? 'origin/dev', suite);
    args.length = 0;
  }
  if (mode === 'all') assert.equal(args.length, 0, 'Use test:pages to filter');
  const { selected, unmapped } = selectPages(
    suite.pages,
    args,
    mode === 'changed' ? delta.changed : undefined,
  );
  const {
    jobs,
    selected: running,
    deferredCases,
  } = selectJobs(
    selected,
    mode === 'bugs',
    caseId,
    suite.registry.deferredPages,
  );
  const menuId = args[0] === '--menu' ? args[1] : null;
  if (caseId) write(`Case: ${caseId}`);
  if (unmapped.length > 0)
    write(`Unmapped changes, considering all pages: ${unmapped.join(', ')}`);
  for (const { page, caseId: id, deferredPage, reason } of deferredCases)
    write(`Deferred ${page}/${id} · ${deferredPage} · ${reason}`);
  for (const menu of menuSuites(running, jobs)) write(menuSummary(menu));
  write(`Pages: ${[...new Set(jobs.map((j) => j.p.route.id))].join(', ')}`);
  write(
    `Planned: ${jobs.length} viewport cases · input SHA-256 ${
      suite.inputSha256
    }`,
  );
  if (mode !== 'bugs')
    for (const p of selected)
      for (const c of p.cases)
        if (c.kind === 'defect')
          write(`Known defect not run: ${p.route.id}/${c.id} ${c.issue}`);
  return {
    dry,
    selected: running,
    jobs,
    context: {
      ...delta,
      mode,
      unmapped,
      workers,
      replay: mode !== 'bugs' && !visual,
      caseId,
      menuId,
      deferredCases,
    },
  };
}

async function run(suite, access, { jobs, selected, context }, source) {
  const snapshot = loadApifox();
  const report = createReport(
    suite,
    { ...source, ...context, apifox: snapshot.source },
    selected,
    jobs,
  );
  const dir = mkdtempSync(join(reports, `${Date.now()}-`));
  write(`Report: ${dir}`);
  saveReport(dir, report);
  let browser;
  let interrupted = false;
  const stop = () => {
    interrupted = true;
    report.status = 'incomplete';
    report.failure = 'Interrupted before completion';
    saveReport(dir, report);
    if (browser) void browser.close().catch(() => {});
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  try {
    const build = prepareBuild(root, reports, source);
    const { dist, ...record } = build;
    report.build = record;
    const { runCase, launchOptions } = await import('./pages/runtime.mjs');
    checkRendering(launchOptions, suite.shared);
    const startup = await warmBrowser(
      chromium,
      launchOptions,
      (failure) => {
        report.startupFailures.push(failure);
        write(
          `Browser startup ${failure.attempt} · ${failure.phase} · ${failure.reason}`,
        );
        saveReport(dir, report);
      },
      () => interrupted,
    );
    browser = startup.browser;
    const compare = (a, b) =>
      bounded(
        pixelDiff(startup.diffPage, a, b),
        120_000,
        'Browser session timed out',
      );
    const { shared } = suite;
    report.rendering = renderingInfo(browser, launchOptions, shared);
    saveReport(dir, report);
    write(`Rendering SHA-256: ${report.rendering.sha256}`);
    let nextLine = 0;
    const connected = () => !interrupted && browser.isConnected();
    await schedule(jobs, context.workers, connected, async (job, index) => {
      const { p, scenario, width, height } = job;
      const play = async (callbacks) => {
        const flow = scenario.access
          ? access
          : await import(pathToFileURL(p.flow).href);
        return runCase({
          browser,
          expect,
          ...structuredClone({
            shared,
            route: p.route,
            ...bindPage(snapshot, p.route.id, scenario, p.contract),
            scenario,
          }),
          run: flow.run,
          width,
          height,
          dist,
          ...callbacks,
        });
      };
      const row = await executeJob(job, dir, play, compare, {
        replay: context.replay,
      });
      report.results[index] = row;
      if (row.disconnected) interrupted = true;
      saveReport(dir, report);
      while (
        nextLine < jobs.length &&
        report.results[nextLine].status !== 'not-run'
      ) {
        const done = report.results[nextLine++];
        write(
          [
            `${nextLine}/${jobs.length}`,
            done.page,
            done.caseId,
            `${done.width}x${done.height}`,
            done.status,
            done.failedStep ?? '',
          ].join(' '),
        );
      }
    });
    assert.deepEqual(
      currentSource(root),
      source,
      'Worktree changed during run',
    );
    assert.equal(distHash(dist), record.distSha256, 'Dist changed during run');
    report.status = conclude(report, jobs);
    if (!['passed', 'reproduced'].includes(report.status)) process.exitCode = 1;
  } catch (error) {
    report.status = 'incomplete';
    report.failure =
      interrupted || (browser && !browser.isConnected())
        ? 'Browser disconnected or run interrupted'
        : 'Build, browser or consistency check failed. Review console diagnostics.';
    throw error;
  } finally {
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
    try {
      await closeBrowser(browser);
    } catch {
      report.status = 'incomplete';
      report.failure = 'Browser shutdown failed';
      process.exitCode = 1;
    }
    report.finishedAt = new Date().toISOString();
    saveReport(dir, report);
    write(`${report.status} · ${join(dir, 'index.html')}`);
  }
}

async function main([mode, ...args]) {
  process.umask(0o077);
  if (mode === '--help' || args.includes('--help')) {
    write(`pnpm test:pages [<PageId> [--case <id>] | --menu <id> | --module <domain>]
pnpm test:pages:bugs [<PageId> [--case <id>] | --menu <id> | --module <domain>]
pnpm test:pages:changed [--base <frontend-ref>]
pnpm test:pages:all
单页需求直接指定 PageId。--menu 按一级菜单选集合。常规回归跳过暂缓页面和进入这些页面的场景。
常规回放只验交互和契约。另加 --visual 才逐像素比图。
上述浏览器入口支持 --dry-run 与 --workers 1|2，默认串行。
pnpm test:pages:list [--json]
pnpm test:pages:check [--base <frontend-ref>]
pnpm test:pages:unit
pnpm test:pages:build
pnpm test:pages:report [directory]
增量默认以 origin/dev 为基准。退出码 2 表示空选，缺陷复现单独记录。详见 apps/web-antd/tests/e2e/PAGES.md。`);
    return;
  }
  if (mode === 'report') return show(args);
  if (mode === 'build') {
    assert.equal(args.length, 0, 'Usage: test:pages:build');
    const built = prepareBuild(root, reports, currentSource(root), true);
    write(JSON.stringify(built));
    return;
  }
  const access = await import('./pages/access.mjs');
  const source = currentSource(root);
  const suite = inspectPages(web, access.accessCases, {
    strictImages: mode === 'check',
    readImages:
      mode === 'check' || mode === 'list' || args.includes('--visual'),
  });
  if (mode === 'list') return list(suite, args);
  if (mode === 'check') {
    assert.ok(
      args.length === 0 || (args.length === 2 && args[0] === '--base'),
      'Usage: test:pages:check [--base <frontend-ref>]',
    );
    if (args.length > 0) pageChanges(root, args[1], suite);
    else
      write(
        'Current snapshot only. Add --base <frontend-ref> to detect missing views or lost regular cases.',
      );
    const runtime = await import('./pages/runtime.mjs');
    assert.equal(typeof runtime.runCase, 'function');
    checkRendering(runtime.launchOptions, suite.shared);
    assert.equal(typeof access.run, 'function');
    for (const p of suite.pages) {
      const flow = await import(pathToFileURL(p.flow).href);
      assert.equal(typeof flow.run, 'function', p.route.id);
    }
    write(
      `Checked ${
        suite.pages.length
      } pages, generated access cases, inputs and baseline sets. No browser tests executed.`,
    );
    return;
  }
  const selection = plan(mode, args, suite);
  if (selection.dry || selection.jobs.length === 0) {
    if (selection.jobs.length === 0) process.exitCode = 2;
    write('No browser tests executed.');
    return;
  }
  mkdirSync(reports, { recursive: true });
  await run(suite, access, selection, source);
}

try {
  await main(process.argv.slice(2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
