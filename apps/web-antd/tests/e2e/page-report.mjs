import assert from 'node:assert/strict';
import { renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { jobDescription } from './page-evidence.mjs';
import { describePage, identifier, menuSuites } from './page-suite.mjs';

const escape = (value) =>
  String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

export function createReport(suite, context, selected, jobs) {
  const knownDefects = [];
  const notSelected = [];
  const selection = new Set(selected);
  for (const p of suite.pages) {
    if (!selection.has(p)) notSelected.push(p.route.id);
    for (const item of p.cases)
      if (item.kind === 'defect')
        knownDefects.push({
          page: p.route.id,
          caseId: item.id,
          issue: item.issue,
          subject: item.subject,
          widths: item.widths,
          recheck: item.recheck,
          owner: 'frontend',
          status: 'not-run',
        });
  }
  return {
    ...context,
    startedAt: new Date().toISOString(),
    status: 'running',
    startupFailures: [],
    inputSha256: suite.inputSha256,
    hashes: suite.hashes,
    trackedDependencies: suite.trackedDependencies,
    menuSuites: menuSuites(selected, jobs),
    selected: selected.map((p) => describePage(p)),
    notRunCases: selected.flatMap((p) =>
      p.cases
        .filter((c) => !jobs.some((j) => j.p === p && j.scenario === c))
        .map((c) => `${p.route.id}/${c.id}`),
    ),
    excluded: suite.excluded,
    notSelected,
    knownDefects,
    skippedKinds: context.mode === 'bugs' ? 'regular' : 'defect',
    expectedTests: jobs.length,
    results: jobs.map((job) => jobDescription(job)),
  };
}

export function conclude(report, jobs) {
  const { results } = report;
  assert.ok(
    results.length > 0 &&
      results.length === jobs.length &&
      results.length === report.expectedTests,
    'Missing results',
  );
  for (const [index, job] of jobs.entries()) {
    const row = results[index];
    assert.ok(
      row.page === job.p.route.id &&
        row.caseId === job.scenario.id &&
        row.width === job.width &&
        row.height === job.height,
      'Unexpected test result',
    );
  }
  if (results.some((r) => r.status === 'not-run')) return 'incomplete';
  if (
    results.some((row, index) => {
      const names = jobs[index].scenario.snapshots;
      return (
        names.length === 0 ||
        row.images.length !== names.length ||
        row.images.some((image, i) => image.name !== names[i])
      );
    })
  )
    return 'failed';
  if (report.mode !== 'bugs')
    return results.every(
      (r) =>
        r.status === 'passed' &&
        r.interaction === 'passed' &&
        (report.replay === true
          ? r.visual === 'evidence' &&
            r.images.every(
              (image) =>
                image.compared === false && image.status === 'evidence',
            )
          : r.visual === 'matched' &&
            r.images.every(
              (image) => image.compared === true && image.status === 'matched',
            )),
    )
      ? 'passed'
      : 'failed';
  if (results.some((r) => r.status === 'failed')) return 'failed';
  if (
    results.some(
      (r) =>
        r.status === 'pending-review' || r.status === 'unexpected-recovery',
    )
  )
    return 'needs-review';
  return results.some((r) => r.status === 'reproduced') &&
    results.every((r) => ['control', 'reproduced'].includes(r.status))
    ? 'reproduced'
    : 'failed';
}

function evidenceLinks(image) {
  const links = [
    ['actual', '实图'],
    ['viewport', '完整视口'],
    ['expected', '基线'],
    ['diff', '差异'],
  ].filter(
    ([field]) =>
      image[field] &&
      /^(?:candidates|defects|expected|diff)\/[\w/-]+\.png$/.test(
        image[field],
      ) &&
      (field !== 'viewport' || image.actual !== image.viewport),
  );
  const target = image.scope === 'locator' ? '局部' : '完整视口';
  const comparison = image.compared ? `${target}比对` : `${target}未比对`;
  const full = image.viewportCompared ? '' : ' · 完整视口仅留证';
  return `<div>${escape(image.name)} · ${comparison}${full} · ${escape(image.status)}${
    image.pixels ? ` · ${escape(image.pixels)} px` : ''
  } ${links
    .map(([field, label]) => `<a href="${escape(image[field])}">${label}</a>`)
    .join(' ')}</div>`;
}

const statuses = new Map([
  ['control', '对照'],
  ['failed', '失败'],
  ['not-run', '未执行'],
  ['passed', '常规通过'],
  ['pending-review', '待复核'],
  ['reproduced', '缺陷复现'],
  ['unexpected-recovery', '意外恢复'],
]);
const attention = ['failed', 'unexpected-recovery', 'pending-review'];

function tally(rows) {
  const counts = new Map();
  for (const { row } of rows)
    counts.set(row.status, (counts.get(row.status) ?? 0) + 1);
  return [...statuses].map(([status, label]) => ({
    status,
    label,
    count: counts.get(status) ?? 0,
  }));
}

function jump({ row, n }) {
  return `<a href="#row-${n}">${escape(row.page)} / ${escape(row.caseId)} · ${escape(row.width)}×${escape(row.height)}</a>`;
}

function overview(report, rows, groups) {
  const counts = tally(rows)
    .map(
      ({ status, label, count }) =>
        `<li${count && attention.includes(status) ? ' class="warn"' : ''}>${label} <strong>${count}</strong></li>`,
    )
    .join('');
  const alerts = attention.flatMap((status) =>
    rows.filter(({ row }) => row.status === status),
  );
  const urgent =
    alerts.length > 0
      ? `<nav aria-label="异常定位"><h2>优先复核 · ${alerts.length} 条</h2><ul class="alerts">${alerts.map((entry) => `<li><strong>${statuses.get(entry.row.status)}</strong> ${jump(entry)} ${escape(entry.row.failedStep)}</li>`).join('')}</ul></nav>`
      : '';
  const index = groups
    .map(({ page, items, n }) => {
      const detail = tally(items)
        .filter(({ count }) => count > 0)
        .map(({ label, count }) => `${label} ${count}`)
        .join(' · ');
      return `<li><a href="#page-${n}">${escape(page.title)} · ${items.length} 条</a><small>${detail}</small></li>`;
    })
    .join('');
  const defects = report.knownDefects
    .map((d) => {
      const name = escape(`${d.page} / ${d.caseId}`);
      const link =
        /^https:\/\/github\.com\/lunasaw\/voglander\/issues\/[1-9]\d*$/.test(
          d.issue,
        )
          ? `<a href="${escape(d.issue)}">${name}</a>`
          : name;
      return `<li>${link} · ${escape(d.status)} · ${escape(d.subject)} · ${escape(d.recheck)}</li>`;
    })
    .join('');
  const pending = rows.filter(({ row }) => row.status === 'not-run');
  const menus = report.menuSuites
    .map(
      ({ id, title, pages, caseCount }) =>
        `<li>${escape(title)} · ${escape(id)} · ${pages.length} 页 · ${caseCount} 个场景</li>`,
    )
    .join('');
  const deferred = report.deferredCases ?? [];
  const reasons = deferred
    .map(
      ({ page, caseId, deferredPage, reason }) =>
        `<li>${escape(page)} / ${escape(caseId)} · ${escape(deferredPage)} · ${escape(reason)}</li>`,
    )
    .join('');
  return `<ul class="counts" aria-label="按视口统计">${counts}</ul>${urgent}
    <details><summary>菜单集合 · ${report.menuSuites.length} 个</summary><ul>${menus}</ul></details>
    <details><summary>暂缓 · ${deferred.length} 个场景，未计入计划</summary><ul>${reasons}</ul></details>
    <details><summary>按页面跳转 · ${groups.length} 页</summary><nav aria-label="页面索引"><ul class="index">${index}</ul></nav></details>
    <details><summary>已知缺陷 · ${report.knownDefects.length} 项</summary><ul>${defects}</ul></details>
    <details><summary>未执行 · ${pending.length} 条视口记录，未选 ${report.notSelected.length} 页，未安排 ${report.notRunCases.length} 个场景</summary>
      <ul>${pending.map((entry) => `<li>${jump(entry)}</li>`).join('')}</ul>
      <p>未选页面 · ${escape(report.notSelected.join('、') || '无')}</p><p>所选页面未安排场景 · ${escape(report.notRunCases.join('、') || '无')}</p></details>`;
}

function rerun({ page, caseId, kind }) {
  if (!identifier(page) || !identifier(caseId)) return '';
  const command = kind === 'defect' ? 'test:pages:bugs' : 'test:pages';
  return `<p>双视口复跑 <code>pnpm ${command} ${escape(page)} --case ${escape(caseId)}</code></p>`;
}

function renderRow({ row, n }) {
  const details = [...(row.steps ?? [])];
  for (const a of row.assertions ?? [])
    details.push(`${a.step ?? '步骤外'} · ${a.matcher} · ${a.status}`);
  for (const m of row.measurements ?? [])
    details.push(`${m.step} · ${m.name} = ${m.value}`);
  if (row.checkpoint) details.push(JSON.stringify(row.checkpoint));
  if (row.failedStep) details.push(`失败步骤 ${row.failedStep}`);
  if (row.nextExpectedStep) details.push(`预期步骤 ${row.nextExpectedStep}`);
  if (row.unreachedSteps?.length)
    details.push(`未到达步骤 ${row.unreachedSteps.join('、')}`);
  if (row.errors) details.push(...row.errors);
  if (row.unreachedSnapshots?.length)
    details.push(`未到达截图 ${row.unreachedSnapshots.join('、')}`);
  for (const stream of row.subscriptions ?? [])
    details.push(
      `事件流 ${stream.path} · ${stream.topics} · ${stream.reconnect ? '重连' : '订阅'}`,
    );
  if (row.requests?.length)
    details.push(
      `请求顺序 ${row.requests.map((r) => (r.pollElapsedMs === undefined ? r.id : `${r.id} (+${r.pollElapsedMs} ms)`)).join(' → ')}`,
    );
  return `<tr id="row-${n}" tabindex="-1"><td><b>${escape(row.title)}</b><br>${escape(
    row.caseId,
  )} · ${escape(row.status)}</td><td>${escape(row.width)}×${escape(
    row.height,
  )}</td><td>${escape(
    row.interaction,
  )}<details${attention.includes(row.status) ? ' open' : ''}><summary>步骤与断言</summary>${rerun(row)}${details
    .map((d) => `<p>${escape(d)}</p>`)
    .join('')}</details></td><td>${escape(row.visual)}${row.images
    .map((image) => evidenceLinks(image))
    .join('')}</td></tr>`;
}

export function render(report) {
  const rows = report.results.map((row, i) => ({ row, n: i + 1 }));
  const byPage = Map.groupBy(rows, ({ row }) => row.page);
  const groups = report.selected
    .map((page, i) => ({ page, n: i + 1, items: byPage.get(page.id) ?? [] }))
    .filter((group) => group.items.length > 0);
  const pages = groups
    .map(
      ({
        page,
        n,
        items,
      }) => `<section id="page-${n}" tabindex="-1"><h2>${escape(page.title)} · ${escape(page.path)}</h2>
    <a href="#overview">返回概览</a> · ${items.length} 条
    <p>${escape(page.menuPath.join(' / '))} · ${escape(page.id)} ${escape(page.notes)}</p>
    <table><thead><tr><th>操作与结论</th><th>视口</th><th>交互</th><th>视觉与证据</th></tr></thead>
    <tbody>${items.map((item) => renderRow(item)).join('')}</tbody></table></section>`,
    )
    .join('');
  const failures = report.startupFailures
    .map(
      ({ attempt, phase, reason }) =>
        `第 ${attempt} 次浏览器启动 · ${phase} · ${reason}`,
    )
    .join('，');
  const env = report.rendering;
  const rendering = env
    ? `<details><summary>Chrome ${escape(env.version)} · Playwright ${escape(env.playwrightVersion)} · Node ${escape(env.nodeVersion)} · ${escape(env.platform)}/${escape(env.arch)}</summary><p>渲染 SHA-256 ${escape(env.sha256)}</p><p>${escape(env.channel)} · ${escape(env.theme)} · DPR ${escape(env.deviceScaleFactor)} · ${escape(env.reducedMotion)} · ${escape(env.language)} · ${escape(env.timezone)} · ${escape(env.now)}</p><code>${escape(env.args.join(' '))}</code></details>`
    : '';
  let scope = '视觉复验。已知缺陷需单独复验。';
  if (report.mode === 'bugs')
    scope = '只回放缺陷。故障复现、对照和待复核均不计入常规通过。';
  else if (report.replay)
    scope = '功能回放。截图仅留证，不做视觉验收。已知缺陷需单独复验。';
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><title>页面回归</title>
  <style>
    body{max-width:78rem;margin:2rem auto;padding:0 1rem;font:1rem/1.6 system-ui;color:#182332;overflow-wrap:anywhere}
    h1,h2{line-height:1.3}h2{font-size:1.2rem}section{margin:2rem 0}a{color:#0059a4;text-underline-offset:.15em}
    summary{cursor:pointer;padding:.4rem 0}p{margin:.4rem 0}header>details{border-top:1px solid #d0d8de}header>details>summary{font-weight:600}
    .counts,.alerts,.index{padding:0;list-style:none}.counts{display:flex;flex-wrap:wrap;gap:.5rem}
    .counts li{padding:.25rem .6rem;background:#edf2f7;border-radius:.35rem}.counts strong{font-variant-numeric:tabular-nums}
    .counts .warn{background:#fff0dd;color:#813c00}.alerts{max-height:18rem;overflow:auto;padding:.5rem;background:#fff6ed}.alerts li{padding:.3rem}
    .index{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,15rem),1fr));gap:.7rem}small{display:block}
    table{width:100%;table-layout:fixed;border-collapse:collapse}td,th{text-align:left;vertical-align:top;padding:.6rem;border-bottom:1px solid #d0d8de}th{background:#f0f4f7}
    tr,section{scroll-margin-top:1rem}tr:target,section:target h2{background:#fff4c7;outline:2px solid #996300}
    @media(max-width:42rem){body{margin:1rem auto;padding:0 .75rem}h1{font-size:1.4rem}thead{display:none}table,tbody,tr,td{display:block}tr{border:1px solid #ddd;margin:1rem 0}td:nth-child(3)::before{content:"交互 · "}td:nth-child(4)::before{content:"视觉 · "}}
  </style></head><body>
  <header id="overview"><h1>页面回归 · ${escape(report.status)}</h1>
    <p>${escape(report.mode)} · 计划 ${escape(report.expectedTests)} 条视口记录 · ${escape(report.startedAt)}</p>
    <p>${scope}</p><p>${escape(failures)}</p><p>${escape(report.failure)}</p>
    ${overview(report, rows, groups)}
    <p>提交 ${escape(report.head)}${report.dirty ? ' · 含本地改动' : ''}</p>
    <p>输入 SHA-256 ${escape(report.inputSha256)}</p>${rendering}
    <p>工作线程 ${escape(report.workers ?? 1)} · 单例过滤 ${escape(report.caseId ?? '无')}</p></header>
    <main>${pages}</main></body></html>`;
}

export function saveReport(dir, report) {
  for (const item of report.knownDefects) {
    const matching = report.results.filter(
      (r) => r.page === item.page && r.caseId === item.caseId,
    );
    if (matching.length > 0)
      item.status = matching.map((r) => `${r.width} ${r.status}`).join(' / ');
  }
  report.counts = {};
  for (const row of report.results)
    report.counts[row.status] = (report.counts[row.status] ?? 0) + 1;
  const temp = join(dir, 'run.tmp');
  writeFileSync(temp, `${JSON.stringify(report, null, 2)}\n`);
  renameSync(temp, join(dir, 'run.json'));
  writeFileSync(join(dir, 'index.html'), render(report));
}
