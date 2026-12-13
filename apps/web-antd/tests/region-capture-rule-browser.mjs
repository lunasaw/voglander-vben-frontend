import assert from 'node:assert/strict';
import { log } from 'node:console';
import process from 'node:process';

import { legacyReplay, origin } from './e2e/legacy-apifox.mjs';
const { chromium } = await import(
  process.env.PLAYWRIGHT_MODULE ?? 'playwright'
);

const dist = process.env.DIST;
assert.ok(dist, 'Set DIST to built web-antd/dist');
const route = '/image/collection';
const regionVersion = 'fixture-region-v1';
const writes = [];
let state = 'empty';
let release;
let enabled = false;
let capabilityStatus = 200;
let cameraReads = 0;
let taskWrites = 0;
let disableCount = 0;
let detailCount = 0;
const replay = legacyReplay(import.meta.url);
const browser = await chromium.launch({
  executablePath: process.env.BROWSER_BIN,
});
try {
  const page = await browser.newPage({
    serviceWorkers: 'block',
    viewport: { width: 1320, height: 920 },
    reducedMotion: 'reduce',
  });
  page.setDefaultTimeout(10_000);
  await replay.install(page, async (p, req, auth) => {
    if (auth) return auth;
    const rules = '/api/v1/image-collection-region-rules';
    const tasks = '/api/v1/image-collection-tasks';
    switch (p) {
      case `${tasks}/constraints`: {
        return 'constraints';
      }
      case `${tasks}/regions`: {
        return 'regions';
      }
      case `${tasks}/regions/500000/cameras`: {
        cameraReads++;
        return 'cameras';
      }
      case `${tasks}/getPage`: {
        return 'page';
      }
      case tasks: {
        taskWrites++;
        return 'task';
      }
      case `${rules}/capabilities`: {
        return capabilityStatus === 200 && !enabled
          ? 'off'
          : String(capabilityStatus);
      }
      case rules: {
        if (req.method() === 'GET') return state;
        assert.equal(req.method(), 'POST');
        writes.push({
          body: req.postDataJSON(),
          key: req.headers()['idempotency-key'],
        });
        if (writes.length === 1) {
          state = 'waiting';
          await new Promise((resolve) => {
            release = resolve;
          });
          return 'ambiguous';
        }
        return 'accepted';
      }
      case `${rules}/fixture-rule/disable`: {
        disableCount++;
        state = 'disabled';
        return 'disable';
      }
      case `${rules}/fixture-rule`: {
        detailCount++;
        return 'detail';
      }
      case '/api/v1/stream/events': {
        return null;
      }
    }
    return undefined;
  });
  await page.goto(`${origin}/#${route}`);
  await page.getByRole('textbox', { name: '请输入用户名' }).fill('admin');
  await page.locator('input[type=password]').fill('synthetic-local-only');
  await page.getByRole('button', { name: 'login', exact: true }).click();
  const availability = () =>
    page.waitForResponse((r) =>
      r.url().endsWith('/image-collection-region-rules/capabilities'),
    );
  const off = availability();
  await page.goto(`${origin}/#${route}`);
  await off;
  assert.equal(await page.getByTestId('image-region-rules-open').count(), 0);
  assert.ok(await page.getByTestId('image-collection-create').isVisible());
  for (const status of [403, 404, 401]) {
    capabilityStatus = status;
    const refused = availability();
    await page.reload();
    const denial = await refused;
    assert.equal(denial.status(), status);
    assert.equal(await page.getByTestId('image-region-rules-open').count(), 0);
    assert.ok(await page.getByTestId('image-collection-create').isVisible());
  }
  capabilityStatus = 200;
  enabled = true;
  const on = availability();
  await page.reload();
  await on;
  const launch = page.getByTestId('image-region-rules-open');
  await launch.click();
  const drawer = page.getByRole('dialog', {
    name: '区域采集规则',
    exact: true,
  });
  await drawer.getByTestId('image-region-rule-new').click();
  await drawer.getByTestId('image-region-rule-name').fill('重庆零机位回归');
  await drawer.getByTestId('image-region-open').click();
  await drawer.getByTestId('image-region-500000').click();
  await drawer.getByTestId('image-region-apply').click();
  await drawer.getByTestId('image-region-rule-interval').fill('10');
  await drawer.getByTestId('image-region-rule-save').click();
  await drawer
    .getByText(/30.*86400/)
    .last()
    .waitFor();
  assert.equal(writes.length, 0);
  await drawer.getByTestId('image-region-rule-interval').fill('60');
  await drawer.getByTestId('image-region-rule-save').click();
  await page.waitForFunction(() =>
    document
      .querySelector('[data-testid="image-region-rule-name"]')
      ?.closest('[inert]'),
  );
  assert.equal(writes.length, 1);
  await page.keyboard.press('Escape');
  await page.mouse.click(35, 450);
  assert.ok(await drawer.isVisible());
  release();
  await drawer.getByText(/创建结果尚未确认/).waitFor();
  await drawer.getByTestId('image-region-rule-save').click();
  await drawer.getByText('等待设备', { exact: true }).waitFor();
  assert.deepEqual(
    writes.map((x) => x.body),
    Array.from({ length: 2 }, () => ({
      taskName: '重庆零机位回归',
      regionCode: '500000',
      regionVersion,
      intervalSeconds: 60,
    })),
  );
  assert.ok(writes[0].key);
  assert.equal(writes[0].key, writes[1].key);
  assert.equal(cameraReads, 0);
  assert.equal(taskWrites, 0);
  state = 'eligible';
  await drawer.getByRole('button', { name: '刷新规则', exact: true }).click();
  await drawer.getByText('已匹配机位', { exact: true }).waitFor();
  assert.equal(await drawer.getByText('已采集', { exact: true }).count(), 0);
  state = 'waiting';
  await drawer.getByTestId('image-region-rule-detail').click();
  await drawer.getByText('等待设备', { exact: true }).waitFor();
  assert.equal(detailCount, 1);
  await drawer.getByTestId('image-region-rule-disable').click();
  await page
    .locator('.ant-modal-confirm-btns button')
    .filter({ hasText: /停\s*用/ })
    .click();
  await drawer.getByText('已停用', { exact: true }).waitFor();
  assert.equal(disableCount, 1);
  await page.locator('.ant-modal-confirm').waitFor({ state: 'hidden' });
  await drawer
    .getByRole('button', { name: '返回规则列表', exact: true })
    .focus();
  await page.keyboard.press('Escape');
  await drawer.waitFor({ state: 'hidden' });
  await page.setViewportSize({ width: 390, height: 780 });
  await launch.click();
  await drawer.getByTestId('image-region-rule-new').click();
  assert.ok(await drawer.getByTestId('image-region-rule-save').isVisible());
  replay.verify();
  log(
    'REGIONAL_CAPTURE_UI_PASS: feature gating, Chongqing zero-camera save, validation, in-flight dismissal protection, idempotent replay, detail, disable, no fixed-camera submission.',
  );
} finally {
  release?.();
  await browser.close();
}
