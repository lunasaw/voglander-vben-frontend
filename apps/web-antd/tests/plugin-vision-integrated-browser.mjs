// Exact production frontend with the real Vben Drawer and real shared picker.
// The isolated HTTP responses are test fixtures rather than a deployed backend.
import assert from 'node:assert/strict';
import { log } from 'node:console';
import process from 'node:process';

import { legacyReplay, origin } from './e2e/legacy-apifox.mjs';

const { chromium } = await import(
  process.env.PLAYWRIGHT_MODULE ?? 'playwright'
);
const dist = process.env.DIST;
const componentOnly = process.env.COMPONENT_ONLY === 'yes';
const routeShell = process.env.SHELL_COMPONENT === 'yes';
assert.ok(dist, 'Set DIST to built web-antd/dist');
const route = '/synthetic-vision/tasks';
const plugins = '/synthetic-vision/plugins';
const planPath = '/api/v1/vision/plugins/tasks';
const writes = [];
const reads = [];
const choice = {
  pluginId: 'safe.synthetic',
  version: '1.0.0',
  detectorId: 'fixture.presence',
  profileId: 'linux.cpu',
};
let mode = componentOnly ? 'ready' : 'off';
const replay = legacyReplay(import.meta.url);
const browser = await chromium.launch(
  process.env.BROWSER_BIN ? { executablePath: process.env.BROWSER_BIN } : {},
);
try {
  const page = await browser.newPage({
    serviceWorkers: 'block',
    viewport: { width: 1320, height: 900 },
    reducedMotion: 'reduce',
  });
  page.setDefaultTimeout(12_000);
  await replay.install(page, (p, req, auth) => {
    reads.push(p);
    if (auth) return auth;
    if (p === `${planPath}/capabilities`) return mode === 'off' ? 'off' : 'on';
    if (p === `${planPath}/catalog`)
      return mode === 'ready' ? 'catalog' : 'catalog-empty';
    if (p === planPath && req.method() === 'POST') {
      assert.equal(
        req.headers().authorization,
        'Bearer synthetic.fixture.only',
      );
      assert.ok(req.headers()['idempotency-key']);
      writes.push(req.postDataJSON());
      return 'create';
    }
    if (p === planPath) return writes.length > 0 ? 'list' : 'empty';
    if (p === `${planPath}/vplan_${'a'.repeat(32)}`) return 'detail';
    switch (p) {
      case '/api/v1/vision/plugin-management/capabilities': {
        return 'management';
      }
      case '/api/v1/vision/plugin-versions': {
        return 'versions';
      }
      case '/api/v1/image-collection-tasks/regions': {
        return 'regions';
      }
      case '/api/v1/device-map': {
        return 'map';
      }
      case '/api/v1/synthetic-vision/workspace': {
        return 'workspace';
      }
      case '/api/v1/synthetic-vision/tasks/channels': {
        return 'channels';
      }
      case '/api/v1/synthetic-vision/tasks': {
        return 'page:VisionTasks:list';
      }
    }
    return undefined;
  });
  const first = componentOnly
    ? undefined
    : page.waitForResponse((r) =>
        new URL(r.url()).pathname.endsWith(`${planPath}/capabilities`),
      );
  await page.goto(`${origin}/#${route}`);
  if (!componentOnly) {
    if (!routeShell) {
      await page.getByRole('textbox', { name: '请输入用户名' }).fill('admin');
      await page.locator('input[type=password]').fill('isolated-fixture');
      await page.getByRole('button', { name: 'login', exact: true }).click();
    }
    const disabled = await first;
    assert.equal(disabled.status(), 404);
    assert.equal(
      await page.getByRole('button', { name: 'Python 任务计划' }).count(),
      0,
    );
    mode = 'ready';
    const ready = page.waitForResponse((r) =>
      new URL(r.url()).pathname.endsWith(`${planPath}/capabilities`),
    );
    await page.reload();
    const enabled = await ready;
    assert.equal(enabled.status(), 200);
    await page.getByRole('button', { name: 'Python 任务计划' }).click();
  }
  await page.getByRole('button', { name: '新建计划' }).click();
  const dialog = page.getByRole('dialog', { name: '新建视觉任务计划' });
  await dialog.waitFor();
  await dialog.getByLabel('计划名称').fill('重庆合成计划');
  await dialog.getByLabel('检测类型与版本').selectOption({ index: 1 });
  await dialog.getByTestId('image-region-open').click();
  const picker = dialog.getByTestId('shared-region-catalog-picker');
  await picker.getByTestId('image-region-500000').click();
  await dialog.getByTestId('image-region-apply').click();
  await dialog.getByRole('button', { name: '保存计划' }).click();
  await page.getByText('计划已保存，尚未运行。').waitFor();
  assert.deepEqual(writes, [
    {
      ...choice,
      title: '重庆合成计划',
      regionCode: '500000',
      regionVersion: 'fixture-v1',
    },
  ]);
  await page.getByText('等待设备（未评估）', { exact: true }).waitFor();
  await page
    .getByText('保存的计划不是执行任务，不能订阅事件或播放录像。')
    .waitFor();
  assert.equal(
    reads.some((p) => p.startsWith(planPath) && p.includes('/events')),
    false,
  );
  await page.setViewportSize({ width: 390, height: 780 });
  const layout = await page
    .getByLabel('视觉任务工作台')
    .evaluate((el) => [el.clientWidth, el.scrollWidth]);
  assert.ok(layout[1] <= layout[0] + 1, JSON.stringify(layout));
  if (!componentOnly) {
    await page.getByRole('button', { name: '合成演练' }).click();
    assert.equal(
      await page.getByRole('button', { name: '新建计划' }).count(),
      0,
    );
    await page.goto(`${origin}/#${plugins}`);
    const registry = page.getByTestId('python-plugin-registry');
    await registry
      .getByText('Python 插件管理未开启', { exact: true })
      .waitFor();
    assert.equal(
      await registry.getByRole('button', { name: '导入 ZIP' }).count(),
      0,
    );
    assert.equal(
      reads.filter((p) => p.endsWith('/vision/plugin-management/capabilities'))
        .length,
      1,
    );
    assert.equal(
      reads.filter((p) => p.endsWith('/vision/plugin-versions')).length,
      0,
    );
    await page.getByText('合成角色检测 · YOLO', { exact: true }).waitFor();
  }
  replay.verify();
  if (componentOnly)
    log(
      'VISION_DRAWER_PICKER_COMPONENT_BROWSER_PASS: real Vben Drawer and shared hierarchy, held-plan no SSE/replay, 390px; no router/registry check.',
    );
  else if (routeShell)
    log(
      'VISION_ROUTE_SHELL_BROWSER_PASS: real route components, Vben dialog/picker, plugin registry and legacy mode. Local router/auth/HTTP fixture.',
    );
  else
    log(
      'VISION_INTEGRATED_BROWSER_PASS: real Vben dialog, real shared hierarchical picker, capability gate, old synthetic route, registry, held-plan no SSE/replay, 390px.',
    );
} finally {
  await browser.close();
}
