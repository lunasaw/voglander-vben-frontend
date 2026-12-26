// Same page runner and locked inputs as DeviceEventList. These timing checks
// reuse the original login/menu scenarios and the existing endpoint bindings.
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
function bind(id) {
  return bindPage(
    snapshot,
    route.id,
    {
      id,
      responses: Object.keys(original.responses),
    },
    original,
  );
}
const { contract, globalResponses: browse } = bind('browse');
const { globalResponses: menu } = bind('access-menu');
const deviceMenu = menu['GET /api/system/menu/permissions'].body.data.find(
  ({ name }) => name === 'Device',
);
assert.ok(deviceMenu.children.some(({ name }) => name === route.id));
const { list, listActive, detail, types, events } = contract.responses;
function endpoint(template, key) {
  const { method, path, exactRequest, query } = template;
  return {
    method,
    path,
    ...(exactRequest && { exactRequest }),
    ...(query && { query }),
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
  apiPage: endpoint(list, 'page.success'),
  apiDetail: endpoint(detail, 'get.success'),
  apiMissing: endpoint(detail, 'get.notFound'),
  apiTypes: endpoint(types, 'types.success'),
  apiStream: endpoint(events, 'stream.events'),
  pageExpired: endpoint(list, 'page.unauthorized'),
  detailInvalid: endpoint(detail, 'get.invalid'),
  detailForbidden: endpoint(detail, 'get.forbidden'),
  typesInvalid: endpoint(types, 'types.invalid'),
  typesExpired: { ...endpoint(types, 'types.unauthorized'), hold: true },
  typesForbidden: endpoint(types, 'types.forbidden'),
  pendingPage: { ...list, hold: true },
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
      await expect(page.locator('.event-status-strip button')).toBeFocused();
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
    async verify({ page, rows, dialog, waitCalls, expect }) {
      await rows.getByRole('button', { name: /详\s*情/ }).click();
      await waitCalls(4);
      await expect(rows).toHaveCount(0);
      await expect(dialog).toContainText('事件不存在');
      await expect(dialog).not.toContainText('门口摄像机');
      await expect(page.getByText('事件不存在', { exact: true })).toHaveCount(
        1,
      );
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
      await expect(page.getByRole('button', { name: /刷\s*新/ })).toBeFocused();
      await expect(page.getByText('事件不存在', { exact: true })).toHaveCount(
        0,
      );
    },
  },
  ...[false, true].map((retry) => ({
    id: retry ? 'row-retry-404' : 'background-404',
    title: `${
      retry ? '行内重试' : '推送回读'
    }收到 404，列表只提示一次，主动刷新后清除`,
    ids: [
      'types',
      'listActive',
      'events',
      'listActive',
      ...(retry ? ['detailFailed'] : []),
      'detailNotFound',
      'emptyPage',
      'emptyPage',
    ],
    async verify({ page, rows, dialog, waitCalls, expect }) {
      if (retry) {
        await waitCalls(5);
        await expect(rows).toContainText('更新待确认');
        await rows.getByRole('button', { name: '重新读取' }).click();
      }
      await waitCalls(retry ? 7 : 6);
      await expect(dialog).toBeHidden();
      await expect(rows).toHaveCount(0);
      await expect(page.getByText('当前筛选下暂无事件')).toBeVisible();
      await expect(page.getByText('门口摄像机')).toHaveCount(0);
      const message = page.getByText('事件不存在', { exact: true });
      await expect(message).toHaveCount(1);
      await expect(message).toBeVisible();
      if (retry)
        await expect(page.locator('.event-status-strip button')).toBeFocused();
      await expect(
        page.locator('.event-table-card').getByRole('alert'),
      ).toContainText('事件不存在');
      await page.getByRole('button', { name: /刷\s*新/ }).click();
      await waitCalls(retry ? 8 : 7);
      await expect(message).toHaveCount(0);
      await expect(rows).toHaveCount(0);
    },
  })),
  ...['escape', 'mask'].map((action) => ({
    id: `drawer-catchup-${action}`,
    title: `详情报错后重连恢复 v3，${
      action === 'escape' ? '按 Escape' : '点击遮罩'
    }关闭后焦点返回原事件`,
    ids: [
      'types',
      'listActive',
      'quiet',
      'listActive',
      'quiet',
      'detailFailed',
      'list',
      'detail',
    ],
    async verify({ page, rows, dialog, waitCalls, release, expect }) {
      await waitCalls(3);
      await release('quiet');
      await waitCalls(5);
      const trigger = rows.getByRole('button', { name: /详\s*情/ });
      await trigger.click();
      await waitCalls(6);
      await expect(dialog).toContainText('v2');
      await expect(dialog).toContainText('更新待确认');
      await release('quiet');
      await waitCalls(8);
      await expect(dialog).toContainText('已结束');
      await expect(dialog).toContainText('v3');
      await expect(dialog).not.toContainText('更新待确认');
      await expect(rows).toContainText('v3');
      if (action === 'mask') {
        const bounds = await dialog.boundingBox();
        expect(bounds?.x ?? 0).toBeGreaterThan(20);
        await page.mouse.click(10, 420);
      } else {
        await page.keyboard.press('Escape');
      }
      await expect(dialog).toBeHidden();
      await expect(trigger).toBeFocused();
      await expect(trigger).toBeInViewport();
    },
  })),
  {
    id: 'endpoint-recovery',
    title:
      '正式接口成功样例与页面 v2 交替，推送回读确认 v3 后详情 404 收回该行',
    ids: [
      'apiTypes',
      'listActive',
      'apiStream',
      'listActive',
      'apiDetail',
      'apiPage',
      'apiMissing',
      'emptyPage',
    ],
    async verify({ page, rows, dialog, waitCalls, expect }) {
      await waitCalls(5);
      await expect(rows).toContainText('已结束');
      await expect(rows).toContainText('v3');
      await page.getByRole('button', { name: /刷\s*新/ }).click();
      await waitCalls(6);
      await expect(rows).toHaveCount(1);
      await rows.getByRole('button', { name: /详\s*情/ }).click();
      await waitCalls(8);
      await expect(dialog).toContainText('事件不存在');
      await expect(page.getByText('事件不存在', { exact: true })).toHaveCount(
        1,
      );
      await expect(dialog).not.toContainText('门口摄像机');
      await expect(rows).toHaveCount(0);
    },
  },
  {
    id: 'types-invalid',
    title: '字典 400 保留列表，重连不自动重试，点击后恢复',
    ids: ['typesInvalid', 'list', 'quiet', 'list', 'apiTypes'],
    async verify({ page, rows, release, waitCalls, expect }) {
      await waitCalls(3);
      const form = page.locator('.event-filter-card');
      await expect(form).toContainText('请求参数无效');
      await release('quiet');
      await waitCalls(4);
      await page.clock.fastForward(32_000);
      await waitCalls(4);
      await form.getByRole('button', { name: '重新读取' }).click();
      await waitCalls(5);
      await expect(form).not.toContainText('请求参数无效');
      await expect(rows).toContainText('v3');
    },
  },
  {
    id: 'detail-invalid',
    title: '详情 400 不因重连重复请求，主动重试更新到 v3',
    ids: [
      'types',
      'listActive',
      'quiet',
      'detailInvalid',
      'listActive',
      'apiDetail',
    ],
    async verify({ page, rows, dialog, release, waitCalls, expect }) {
      await waitCalls(3);
      await rows.getByRole('button', { name: /详\s*情/ }).click();
      await waitCalls(4);
      await expect(dialog).toContainText('请求参数无效');
      await release('quiet');
      await waitCalls(5);
      await page.clock.fastForward(32_000);
      await waitCalls(5);
      await expect(dialog).toContainText('请求参数无效');
      await dialog.getByRole('button', { name: '重新读取' }).click();
      await waitCalls(6);
      await expect(rows).toContainText('v3');
      await expect(dialog).toContainText('v3');
      await expect(dialog).not.toContainText('请求参数无效');
    },
  },
  {
    id: 'types-expired',
    title: '字典晚到 401，先返回的列表清空且不能订阅',
    ids: ['typesExpired', 'list', 'logout'],
    noSubscription: true,
    async verify({ page, rows, release, waitCalls, expect }) {
      await waitCalls(2);
      await expect(rows).toContainText('v3');
      await release('typesExpired');
      await waitCalls(3);
      await expect(page.getByPlaceholder('请输入用户名')).toBeVisible();
      await page.clock.fastForward(32_000);
      await expect(rows).toHaveCount(0);
      await expect(page.getByText('门口摄像机')).toHaveCount(0);
    },
  },
  {
    id: 'page-expired',
    title: '抽屉打开时重查分页收到 401，晚到的详情不能回填',
    ids: [
      'types',
      'listActive',
      'quiet',
      'pendingDetail',
      'pageExpired',
      'logout',
    ],
    noSubscription: true,
    async verify({ page, rows, dialog, release, waitCalls, expect }) {
      await waitCalls(3);
      await rows.getByRole('button', { name: /详\s*情/ }).click();
      await waitCalls(4);
      await expect(dialog).toContainText('v2');
      await release('quiet');
      await waitCalls(6);
      await expect(page.getByPlaceholder('请输入用户名')).toBeVisible();
      await expect(dialog).toBeHidden();
      await release('pendingDetail');
      await page.clock.fastForward(32_000);
      await expect(rows).toHaveCount(0);
      await expect(page.getByText('门口摄像机')).toHaveCount(0);
    },
  },
  ...['types', 'detail'].map((source) => ({
    id: `${source}-forbidden`,
    title: `${
      source === 'types' ? '字典' : '详情'
    } 403 后清空列表，已在途分页不能回填`,
    ids:
      source === 'types'
        ? ['typesForbidden', 'pendingPage']
        : ['types', 'listActive', 'pendingPage', 'detailForbidden'],
    noSubscription: source === 'types',
    async verify({ page, rows, dialog, release, waitCalls, expect }) {
      if (source === 'detail') {
        await expect(rows).toContainText('v2');
        await page.getByRole('button', { name: /刷\s*新/ }).click();
        await waitCalls(3);
        await rows.getByRole('button', { name: /详\s*情/ }).focus();
        await page.keyboard.press('Enter');
        await waitCalls(4);
      } else {
        await waitCalls(2);
      }
      await expect(
        page.getByText(/请联系管理员核对站点和资源授权/),
      ).toBeVisible();
      await release('pendingPage');
      await page.clock.fastForward(32_000);
      await expect(dialog).toBeHidden();
      await expect(rows).toHaveCount(0);
      await expect(page.getByText('门口摄像机')).toHaveCount(0);
    },
  })),
  {
    id: 'route-return',
    title: '设备二级菜单下从事件页离开再返回，旧详情失效且重新查询订阅',
    ids: ['types', 'listActive', 'pendingDetail', 'types', 'list'],
    menu: true,
    // Each activation launches its own pair of independent reads. Keep the
    // intervening detail and the complete boundaries of both visits exact.
    order: (ids) => [requestOrder(ids.slice(0, 3)), requestOrder(ids.slice(3))],
    async verify({ origin, page, rows, dialog, release, waitCalls, expect }) {
      await expect(rows).toContainText('v2');
      await rows.getByRole('button', { name: /详\s*情/ }).click();
      await waitCalls(3);
      await expect(dialog).toContainText('v2');
      await expect(dialog.getByRole('button', { name: '关闭' })).toBeFocused();
      await page.goto(`${origin}/#/analytics`);
      await expect(page.locator('main').first()).toContainText('站点概览');
      await expect(dialog).toBeHidden();
      await page.clock.fastForward(32_000);
      await waitCalls(3);
      await expect(rows).toHaveCount(0);
      await page.goBack();
      await expect(page).toHaveURL(`${origin}/#/device/events`);
      await waitCalls(5);
      await expect(rows).toContainText('v3');
      const input = page.getByPlaceholder('输入设备编号');
      await input.focus();
      await release('pendingDetail');
      await expect(input).toBeFocused();
      await expect(dialog).toBeHidden();
      await expect(rows).toHaveCount(1);
      await expect(rows).toContainText('v3');
      await expect(page.getByText('事件不存在', { exact: true })).toHaveCount(
        0,
      );
    },
  },
  {
    id: 'drawer-keyboard',
    title: '详情在途即聚焦关闭，双向 Tab 留在抽屉，重试只激活前景按钮',
    ids: ['types', 'listActive', 'detailFailed', 'pendingDetail'],
    async verify({ page, rows, dialog, release, waitCalls, expect }) {
      const trigger = rows.locator('[data-event-detail]');
      const close = dialog.getByRole('button', { name: '关闭', exact: true });
      const retry = dialog.getByRole('button', { name: '重新读取' });
      const diagnostics = dialog.getByRole('button', { name: '诊断字段' });
      await trigger.focus();
      await page.keyboard.press('Enter');
      await waitCalls(3);
      await expect(dialog.getByRole('alert')).toContainText('更新待确认');
      await expect(close).toBeFocused();
      await expect(close).toBeInViewport();
      const background = rows.locator('[role=status] button');
      await expect(background).toHaveCount(1);
      await background.evaluate((button) => button.focus());
      await expect(close).toBeFocused();
      await page.keyboard.press('Shift+Tab');
      await expect(diagnostics).toBeFocused();
      await page.keyboard.press('Tab');
      await expect(close).toBeFocused();
      await page.keyboard.press('Tab');
      await expect(retry).toBeFocused();
      await expect(retry).toBeInViewport();
      await page.keyboard.press('Space');
      await waitCalls(4);
      await expect(retry).toHaveClass(/ant-btn-loading/);
      await page.keyboard.press('Enter');
      await release('pendingDetail');
      await expect(rows).toContainText('v3');
      await expect(dialog).toContainText('v3');
      await expect(retry).toBeFocused();
      await page.keyboard.press('Shift+Tab');
      await expect(close).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(dialog).toBeHidden();
      await expect(trigger).toBeFocused();
    },
  },
  {
    id: 'drawer-retry-missing',
    title: '抽屉内重试收到 404，焦点回关闭，唯一按钮循环，退出回刷新',
    ids: ['types', 'listActive', 'detailFailed', 'detailNotFound', 'emptyPage'],
    async verify({ page, rows, dialog, waitCalls, expect }) {
      await rows.locator('[data-event-detail]').click();
      await expect(dialog.getByRole('alert')).toContainText('更新待确认');
      const retry = dialog.getByRole('button', { name: '重新读取' });
      await retry.focus();
      await page.keyboard.press('Enter');
      await waitCalls(5);
      await expect(dialog.getByRole('alert')).toContainText('事件不存在');
      await expect(retry).toHaveCount(0);
      const close = dialog.getByRole('button', { name: '关闭', exact: true });
      await expect(close).toBeFocused();
      for (const key of ['Tab', 'Shift+Tab']) {
        await page.keyboard.press(key);
        await expect(close).toBeFocused();
      }
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
      await expect(page.locator('.event-status-strip button')).toBeFocused();
    },
  },
  ...['confirmed', 'moved', 'forbidden'].map((outcome) => ({
    id: `row-retry-${outcome}`,
    title: `行内键盘重试后的焦点归属与权限清理 ${outcome}`,
    ids: [
      'types',
      'listActive',
      'detailFailed',
      outcome === 'forbidden' ? 'detailForbidden' : 'pendingDetail',
    ],
    async verify({ page, rows, dialog, release, waitCalls, expect }) {
      const trigger = rows.locator('[data-event-detail]');
      await trigger.focus();
      await page.keyboard.press('Enter');
      await expect(dialog.getByRole('alert')).toContainText('更新待确认');
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
      await expect(trigger).toBeFocused();
      const retry = rows.getByRole('button', { name: '重新读取' });
      await page.keyboard.press('Tab');
      await expect(retry).toBeFocused();
      await page.keyboard.press('Enter');
      await waitCalls(4);
      if (outcome === 'forbidden') {
        await expect(page.locator('.device-event-page')).toContainText(
          '请联系管理员核对站点和资源授权',
        );
        await expect(rows).toHaveCount(0);
        await expect(page.locator('.event-status-strip')).toHaveCount(0);
        await expect(dialog).toBeHidden();
        await page.clock.fastForward(32_000);
        return;
      }
      await expect(retry).toHaveClass(/ant-btn-loading/);
      await expect(retry).toBeFocused();
      const input = page.getByPlaceholder('输入设备编号');
      if (outcome === 'moved') await input.focus();
      await release('pendingDetail');
      await expect(rows).toContainText('v3');
      await expect(retry).toHaveCount(0);
      const target = outcome === 'moved' ? input : trigger;
      await expect(target).toBeFocused();
      await expect(target).toBeInViewport();
    },
  })),
  {
    id: 'list-retry-keyboard',
    title: '列表错误消退时键盘焦点回到刷新',
    ids: ['types', 'failed', 'list'],
    async verify({ page, rows, expect }) {
      const retry = page
        .locator('.event-table-card')
        .getByRole('button', { name: '重新读取' });
      await retry.focus();
      await page.keyboard.press('Enter');
      await expect(rows).toContainText('v3');
      await expect(retry).toHaveCount(0);
      await expect(page.locator('.event-status-strip button')).toBeFocused();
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
    const globalResponses = check.menu ? menu : browse;
    const order = check.order ?? requestOrder;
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
                  .poll(() => order(calls.map((c) => c.id)))
                  .toEqual(order(check.ids.slice(0, n)));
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
          order(row.requests.map((item) => item.id)),
          order(check.ids),
        );
        checkConsumption(
          { p: { route, contract: { responses } }, scenario },
          { globalResponses, contract: { responses } },
          row,
        );
        if (check.id === 'route-return') {
          assert.equal(row.subscriptions?.length, 2);
          assert.ok(row.subscriptions.every((item) => !item.reconnect));
        } else if (check.noSubscription)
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
