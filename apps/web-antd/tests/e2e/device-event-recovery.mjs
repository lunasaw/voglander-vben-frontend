// Same page runner and locked inputs as DeviceEventList. These timing checks
// reuse the original login scenario and the existing endpoint error bindings.
// There are no new response bodies or page bindings in this script.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { chromium, expect } from '@playwright/test';

import { checkConsumption } from './apifox-cloud-report.mjs';
import { bindPage, loadBundledApifox } from './apifox.mjs';
import { closeBrowser, renderingInfo } from './page-browser.mjs';
import { currentSource, distHash, prepareBuild } from './page-build.mjs';
import { digest, viewports } from './page-suite.mjs';
import { launchOptions, runCase } from './pages/runtime.mjs';

const root = fileURLToPath(new URL('../../../../', import.meta.url));
const reports = join(root, '.page-reports');
const read = (file) =>
  JSON.parse(readFileSync(new URL(file, import.meta.url), 'utf8'));
const shared = read('./pages/shared.json');
const route = read('./pages/registry.json').pages.find(
  ({ id }) => id === 'DeviceEventList',
);
const original = read('./pages/device/DeviceEventList/contract.json');
const snapshot = loadBundledApifox();
const { contract, globalResponses } = bindPage(
  snapshot,
  route.id,
  {
    id: 'browse',
    responses: Object.keys(original.responses),
  },
  original,
);
const { list, listActive, detail, types, events } = contract.responses;
function endpoint(template, key) {
  const { method, path, exactRequest } = template;
  return {
    method,
    path,
    ...(exactRequest && { exactRequest }),
    ...snapshot.response(`device-event.v1.${key}`, method, path.slice(4)),
  };
}
// Same SSE operation, an existing comment-only stream. Opening this
// connection cannot deliver a business frame or trigger a detail fetch.
const quiet = snapshot.response(
  'preview:468952922',
  events.method,
  events.path.slice(4),
);
assert.equal(quiet.contentType, 'text/event-stream');
assert.ok(
  quiet.text.split(/\r?\n/).every((line) => !line || line.startsWith(':')),
);
const logout = snapshot.endpoints.find(({ id }) => id === 468_952_854);
const logoutMethod = logout.method.toUpperCase();

const responses = {
  ...contract.responses,
  quiet: { ...events, ...quiet, hold: true },
  pendingDetail: { ...detail, hold: true },
  invalidPage: endpoint(list, 'page.invalid'),
  expired: endpoint(detail, 'get.unauthorized'),
  logout: {
    method: logoutMethod,
    path: `/api${logout.path}`,
    ...snapshot.response('preview:468952854', logoutMethod, logout.path),
  },
  open: { ...events, hold: true },
  pending: { ...listActive, hold: true },
  failed: endpoint(list, 'page.error'),
  forbidden: endpoint(list, 'page.forbidden'),
  detailFailed: endpoint(detail, 'get.error'),
  typesFailed: endpoint(types, 'types.error'),
  emptyPage: endpoint(list, 'page.empty'),
};
// Only the initial dictionary and page are independent reads. Chromium may
// report them in either order. Preserve the exact count, the entire ordered
// suffix and the original observed order in the evidence.
function requestOrder(ids) {
  return [ids.slice(0, 2).toSorted(), ...ids.slice(2)];
}

const checks = [
  {
    id: 'drawer-reconnect',
    title: '详情打开时断线和重连，列表与抽屉都回读并可按 Escape 关闭',
    ids: [
      'types',
      'list',
      'open',
      'detail',
      'list',
      'detail',
      'open',
      'list',
      'detail',
    ],
    async verify({ page, rows, dialog, waitCalls, release, expect, calls }) {
      await waitCalls(3);
      const trigger = rows.first().getByRole('button', { name: /详\s*情/ });
      await trigger.click();
      await expect(dialog).toContainText('v3');
      await waitCalls(4);
      await release('open');
      await expect
        .poll(() => calls.filter((call) => call.id === 'open').length)
        .toBe(2);
      await release('open');
      await waitCalls(9);
      await expect(dialog).toContainText('已结束');
      await expect(rows).toContainText('v3');
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
      await expect(trigger).toBeFocused();
    },
  },
  {
    id: 'first-read-retry',
    title: '首屏失败重试后建连，连续刷新不重复建连，未提交的通道草稿不参与回读',
    ids: ['types', 'failed', 'list', 'open', 'list', 'list', 'list'],
    async verify({ page, rows, waitCalls, release, expect }) {
      const refresh = page.getByRole('button', { name: /刷\s*新/ });
      await expect(page.locator('.event-table-card .ant-alert')).toBeVisible();
      await refresh.click();
      await waitCalls(4);
      await expect(rows).toContainText('v3');
      const input = page.getByPlaceholder('需配合设备 ID');
      await input.fill('draft');
      await refresh.click();
      await waitCalls(5);
      await refresh.click();
      await waitCalls(6);
      await release('open');
      await waitCalls(7);
      await expect(input).toHaveValue('draft');
      await expect(
        page.getByText('按通道筛选时必须同时填写设备 ID'),
      ).toHaveCount(0);
    },
  },
  {
    id: 'open-window',
    title: '首屏为空，建连前新增一条事件，流无业务帧仍通过首次补读显示',
    ids: ['types', 'emptyPage', 'quiet', 'listActive'],
    async verify({ page, rows, waitCalls, release, expect }) {
      await waitCalls(3);
      await expect(rows).toHaveCount(0);
      await expect(page.getByText('当前筛选下暂无事件')).toBeVisible();
      await release('quiet');
      await waitCalls(4);
      await expect(rows).toHaveCount(1);
      await expect(rows).toContainText('门口摄像机');
      await expect(rows).toContainText('进行中');
      await expect(rows).toContainText('v2');
    },
  },
  {
    id: 'invalid-filter',
    title: '400 参数错误不自动重试，用户明确提交后列表恢复',
    ids: ['types', 'list', 'invalidPage', 'list'],
    async verify({ page, rows, waitCalls, expect }) {
      await expect(rows).toContainText('v3');
      await page.getByRole('button', { name: /刷\s*新/ }).click();
      await expect(
        page.getByText('请求参数无效，请检查查询条件'),
      ).toBeVisible();
      await page.clock.fastForward(32_000);
      await waitCalls(3);
      await page.getByRole('button', { name: /查\s*询/ }).click();
      await waitCalls(4);
      await expect(page.getByText('请求参数无效，请检查查询条件')).toHaveCount(
        0,
      );
      await expect(rows).toContainText('v3');
    },
  },
  {
    id: 'session-expired',
    title: '已登录时详情返回 401，按原有会话流程退出，清空事件且不再请求',
    ids: ['types', 'list', 'expired', 'logout'],
    async verify({ page, rows, dialog, waitCalls, expect }) {
      await expect(rows).toContainText('v3');
      await rows.getByRole('button', { name: /详\s*情/ }).click();
      await waitCalls(4);
      await expect(page.getByPlaceholder('请输入用户名')).toBeVisible();
      await expect(dialog).toBeHidden();
      await expect(page.getByText('门口摄像机')).toHaveCount(0);
      await page.clock.fastForward(32_000);
      await expect(rows).toHaveCount(0);
    },
  },
  {
    id: 'late-list',
    title: '旧 v2 列表挂起时详情先确认 v3，重连和重复帧不使行与抽屉降版',
    ids: [
      'types',
      'listActive',
      'events',
      'pending',
      'detail',
      'open',
      'detail',
      'list',
      'detail',
    ],
    async verify({ page, rows, dialog, waitCalls, release, expect }) {
      await waitCalls(6);
      await expect(rows).toContainText('v3');
      await rows.getByRole('button', { name: /详\s*情/ }).click();
      await expect(dialog).toContainText('v3');
      await waitCalls(7);
      const oldPage = page.waitForResponse((response) =>
        response.url().endsWith(list.path),
      );
      await release('pending');
      const response = await oldPage;
      await response.finished();
      await expect(rows).toContainText('v3');
      await expect(dialog).toContainText('v3');
      await release('open');
      await waitCalls(9);
      await expect(rows).toContainText('v3');
      await expect(dialog).toContainText('v3');
    },
  },
  {
    id: 'revision-retry',
    title: '更新回读失败保留 v2，重投同帧不重复读取，手动重试读到 v3',
    ids: [
      'types',
      'listActive',
      'events',
      'listActive',
      'detailFailed',
      'open',
      'listActive',
      'detail',
    ],
    async verify({ page, rows, waitCalls, release, expect }) {
      await waitCalls(6);
      await expect(rows).toContainText('v2');
      await expect(page.getByText(/更新待确认/)).toBeVisible();
      await release('open');
      await waitCalls(7);
      await expect(rows).toContainText('v2');
      await expect(page.getByText(/更新待确认/)).toBeVisible();
      await page.getByRole('button', { name: '重新读取' }).click();
      await waitCalls(8);
      await expect(rows).toContainText('v3');
      await expect(page.getByText(/更新待确认/)).toHaveCount(0);
    },
  },
  {
    id: 'no-resource',
    title: '有查询功能码但首屏分页返回 403，清空数据且不订阅',
    ids: ['types', 'forbidden'],
    async verify({ page, rows, waitCalls, expect }) {
      await waitCalls(2);
      await expect(
        page.getByText(/请联系管理员核对站点和资源授权/),
      ).toBeVisible();
      await expect(page.getByText(/缺少 Device:Device:Query/)).toHaveCount(0);
      await page.clock.fastForward(32_000);
      await expect(rows).toHaveCount(0);
    },
    noSubscription: true,
  },
  {
    id: 'access-revoked',
    title: '重连补读收到 403 后关闭抽屉并清空数据，停止订阅',
    ids: ['types', 'list', 'open', 'detail', 'forbidden', 'pendingDetail'],
    async verify({ page, rows, dialog, waitCalls, release, expect }) {
      await waitCalls(3);
      await rows.getByRole('button', { name: /详\s*情/ }).click();
      await expect(dialog).toContainText('v3');
      await waitCalls(4);
      await release('open');
      await waitCalls(6);
      await expect(
        page.getByText(/请联系管理员核对站点和资源授权/),
      ).toBeVisible();
      await expect(dialog).toBeHidden();
      await release('pendingDetail');
      await expect(page.getByText('门口摄像机')).toHaveCount(0);
      await page.clock.fastForward(32_000);
      await expect(rows).toHaveCount(0);
    },
    noSubscription: true,
  },
  {
    id: 'types-retry',
    title: '类型单独失败和重试，列表仍可用且只发生一次订阅',
    ids: ['typesFailed', 'list', 'types'],
    async verify({ page, rows, waitCalls, expect }) {
      await waitCalls(2);
      await expect(
        page.getByText('事件类型字典加载失败，请重试'),
      ).toBeVisible();
      await expect(rows).toContainText('v3');
      await page.getByRole('button', { name: '重新读取' }).click();
      await waitCalls(3);
      await expect(page.locator('.event-filter-card .ant-alert')).toHaveCount(
        0,
      );
      await expect(rows).toContainText('v3');
    },
  },
  {
    id: 'not-found',
    title: '详情 404 后按原始条件重新读取授权总数和空列表',
    ids: ['types', 'list', 'detailNotFound', 'emptyPage'],
    async verify({ rows, dialog, waitCalls, expect }) {
      await rows.getByRole('button', { name: /详\s*情/ }).click();
      await waitCalls(4);
      await expect(rows).toHaveCount(0);
      await expect(dialog).toContainText('事件不存在');
      await expect(dialog).not.toContainText('门口摄像机');
    },
  },
];

const requested = process.argv.slice(2);
const selected =
  requested.length > 0
    ? checks.filter((check) => requested.includes(check.id))
    : checks;
assert.ok(
  selected.length > 0 &&
    (requested.length === 0 || selected.length === requested.length),
);
const source = currentSource(root);
const { dist, ...build } = prepareBuild(root, reports, source);
const output = mkdtempSync(join(reports, 'device-event-recovery-'));
const browser = await chromium.launch(launchOptions);
const report = {
  ...source,
  apifox: snapshot.source,
  build,
  rendering: renderingInfo(browser, launchOptions, shared),
  scriptSha256: digest(readFileSync(import.meta.filename)),
  replay: true,
  visual: false,
  expectedTests: selected.length * viewports.length,
  results: [],
};
process.stdout.write(`Report: ${output}\n`);
try {
  for (const check of selected) {
    const scenario = {
      id: check.id,
      kind: 'recovery',
      responses: check.ids,
      steps: [check.title],
      snapshots: ['result'],
    };
    for (const viewport of viewports) {
      const { width } = viewport;
      const row = { caseId: check.id, ...viewport };
      try {
        Object.assign(
          row,
          await runCase({
            browser,
            expect,
            route,
            globalResponses,
            shared,
            scenario,
            dist,
            contract: { responses },
            ...viewport,
            onCapture({ buffer }) {
              writeFileSync(join(output, `${check.id}-${width}.png`), buffer);
            },
            onViewport() {},
            async run(ctx) {
              const { page, expect, calls, step, capture } = ctx;
              const rows = page.locator('.ant-table-tbody tr.ant-table-row');
              const dialog = page.getByRole('dialog');
              const waitCalls = async (n) =>
                expect
                  .poll(() => requestOrder(calls.map((c) => c.id)))
                  .toEqual(requestOrder(check.ids.slice(0, n)));
              await step(check.title, async () => {
                await check.verify({ ...ctx, rows, dialog, waitCalls });
                await waitCalls(check.ids.length);
                for (const call of calls) {
                  if (call.method !== 'GET' || call.path !== events.path) {
                    expect(call.query).toEqual({});
                  }
                }
                await capture('result');
              });
            },
          }),
        );
        assert.deepEqual(
          requestOrder(row.requests.map((item) => item.id)),
          requestOrder(check.ids),
        );
        checkConsumption(
          { p: { route, contract: { responses } }, scenario },
          { globalResponses, contract: { responses } },
          row,
        );
        if (check.noSubscription)
          assert.equal(row.subscriptions?.length ?? 0, 0);
        else if (check.ids.some((id) => responses[id].path === events.path))
          assert.ok((row.subscriptions?.length ?? 0) <= 1);
        else assert.equal(row.subscriptions?.length, 1);
      } catch (error) {
        Object.assign(row, error.result, {
          status: 'failed',
          reason: error.message.split('\n')[0],
        });
        process.exitCode = 1;
      }
      report.results.push(row);
      process.stdout.write(
        `${check.id} ${width} ${row.status} ${row.errors?.join(' / ') ?? row.reason ?? ''}\n`,
      );
    }
  }
  assert.deepEqual(currentSource(root), source);
  assert.equal(distHash(dist), build.distSha256);
  assert.equal(report.results.length, report.expectedTests);
  report.status = report.results.every((row) => row.status === 'passed')
    ? 'passed'
    : 'failed';
  if (report.status !== 'passed') process.exitCode = 1;
} finally {
  await closeBrowser(browser);
  writeFileSync(join(output, 'run.json'), JSON.stringify(report, null, 2));
}
