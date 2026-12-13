/** Browser smoke for an isolated synthetic-fixture deployment with persisted task history. */
import assert from 'node:assert/strict';
import { log } from 'node:console';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import process from 'node:process';

import { chromium } from 'playwright';

import { loadApifox } from './e2e/apifox.mjs';

// Explicit live integration only. This checks persisted video and provider tiles.
// Use test:pages VisionTasks for the fully isolated scenario suite.
const host = process.env.VOG_BASE_URL || 'http://localhost:8080';
const out = process.env.VOG_SMOKE_OUTPUT || 'test-results/vision-tasks';
const api = `${host}/api/api/v1/synthetic-vision/tasks`;
assert.ok(
  process.env.VOG_ADMIN_PASSWORD,
  'Use only a seeded isolated deployment',
);
const map = loadApifox().response(
  'legacy:plugin-vision-integrated-browser:map',
  'GET',
  '/api/v1/device-map',
);
await mkdir(out, { recursive: true });
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_EXECUTABLE || undefined,
  proxy: process.env.HTTPS_PROXY
    ? { server: process.env.HTTPS_PROXY, bypass: 'localhost,127.0.0.1' }
    : undefined,
  args: ['--enable-unsafe-swiftshader', '--disable-features=HttpsUpgrades'],
});
const page = await browser.newPage({
  viewport: { width: 1460, height: 1300 },
  reducedMotion: 'reduce',
  ignoreHTTPSErrors: true,
});
try {
  const walkingRequests = new Set();
  let satelliteTile = false;
  let satelliteMode = false;
  page.on('response', async (response) => {
    if (!response.ok()) return;
    const url = new URL(response.url());
    if (
      satelliteMode &&
      /(^|\.)(amap|autonavi)\.com$/.test(url.hostname) &&
      (/^webst/i.test(url.hostname) ||
        /satellite/i.test(url.pathname) ||
        url.searchParams.get('style') === '6') &&
      response.headers()['content-type']?.startsWith('image/')
    )
      satelliteTile = true;
    if (!url.pathname.includes('/walking')) return;
    try {
      const body = await response.text();
      const json = body.startsWith('{')
        ? body
        : body.match(/^[\w$.]+\(([\s\S]*)\);?\s*$/)?.[1];
      if (!json) return;
      const payload = JSON.parse(json);
      const paths = payload.route?.paths;
      const geometry =
        paths
          ?.flatMap((path) => path.steps ?? [])
          .filter((step) => typeof step.polyline === 'string').length ?? 0;
      if (geometry > 0)
        walkingRequests.add(
          [
            url.searchParams.get('origin'),
            url.searchParams.get('destination'),
          ].join('→'),
        );
      log(
        'AMap walking status:',
        String(payload.infocode ?? payload.status ?? 'unknown'),
        'geometry steps:',
        geometry,
      );
    } catch {
      /* Report a failed acceptance gate, not request content. */
    }
  });
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    return url.origin === new URL(host).origin ||
      /(^|\.)(amap|autonavi)\.com$/.test(url.hostname)
      ? route.continue()
      : route.abort();
  });
  await page.goto(host);
  await page.getByRole('textbox', { name: '请输入用户名' }).fill('admin');
  await page
    .locator('input[type=password]')
    .fill(process.env.VOG_ADMIN_PASSWORD);
  const login = page.waitForResponse(
    (r) =>
      r.url().endsWith('/api/auth/login') && r.request().method() === 'POST',
  );
  await page.getByRole('button', { name: 'login', exact: true }).click();
  const loginReply = await login;
  const authenticated = await loginReply.json();
  assert.equal(authenticated.code, 0);
  const headers = { Authorization: `Bearer ${authenticated.data.accessToken}` };
  const taskReply = await page.request.get(api, { headers });
  const taskPage = await taskReply.json();
  const archive = taskPage.data.items.find(
    (t) =>
      t.name === '演练 · 录像检测' &&
      t.result?.detector === 'SYNTHETIC_FACE' &&
      t.result?.hits > 0,
  );
  assert.ok(archive, 'Run backend fixture acceptance before browser smoke');
  await page.getByText('视觉任务', { exact: true }).first().click();
  await page.locator('.mission-context .ant-select').click();
  await page
    .getByText(new RegExp(archive.id.slice(-8)))
    .last()
    .click();
  await page
    .getByRole('button', { name: /通道.*已定位/ })
    .first()
    .waitFor({ timeout: 30_000 });
  const hits = page.locator('.task-tick');
  assert.ok((await hits.count()) >= 5);
  await hits.first().click();
  const video = page.locator('.task-observation-grid video');
  await video.waitFor();
  await page.waitForFunction(() =>
    [...document.querySelectorAll('.task-observation-grid video')].some(
      (v) => v.videoWidth === 640 && v.videoHeight === 360 && v.readyState >= 2,
    ),
  );
  await page.screenshot({
    path: join(out, '01-archive-events.png'),
    animations: 'disabled',
  });
  await hits.last().click();
  await page.waitForFunction(() =>
    [...document.querySelectorAll('.task-observation-grid video')].some(
      (v) => v.videoWidth === 640 && v.currentTime > 0,
    ),
  );
  await page.screenshot({
    path: join(out, '02-event-replay.png'),
    animations: 'disabled',
  });
  if (process.env.VOG_EXPECT_MAP === '1') {
    await page.locator('.task-event-pin').first().waitFor({ timeout: 55_000 });
    const allRoutes = page.locator(
      '[data-testid="planned-routes"][data-segments="4"]',
    );
    await allRoutes.waitFor({ timeout: 75_000 });
    assert.ok(
      walkingRequests.size >= 4,
      'Expected genuine walking geometry for each of the four segments',
    );
    await page.getByRole('button', { name: '全部命中', exact: true }).click();
    await allRoutes.waitFor();
    await hits.first().click();
    await hits.last().click();
    await allRoutes.waitFor();
    await page.getByRole('button', { name: '全部命中', exact: true }).click();
    log('PASS: four provider routes survive timeline scrubbing');
    await page.screenshot({
      path: join(out, '03-walking-planner.png'),
      animations: 'disabled',
    });
    const satellite = page.getByRole('button', {
      name: '卫星视图',
      exact: true,
    });
    const readyBase = page.getByText('卫星底图 · 高德', { exact: true });
    satelliteMode = true;
    // The default satellite view can already be warming. Give it a chance to finish,
    // then exercise the retry after a provider timeout if needed.
    for (
      let attempt = 0;
      attempt < 2 && !(await readyBase.isVisible());
      attempt++
    ) {
      if ((await satellite.getAttribute('aria-pressed')) !== 'true')
        await satellite.click();
      try {
        await readyBase.waitFor({ timeout: 27_000 });
      } catch (error) {
        if (attempt === 1) throw error;
      }
    }
    await page.waitForFunction(
      () => {
        const host = document.querySelector('.task-map');
        if (!host) return false;
        const box = host.getBoundingClientRect();
        const visible = [
          ...host.querySelectorAll('.amap-layer-tile img'),
        ].flatMap((image) => {
          const url = new URL(image.src, location.href);
          const rect = image.getBoundingClientRect();
          const style = getComputedStyle(image);
          return /^webst/i.test(url.hostname) &&
            image.complete &&
            image.naturalWidth >= 128 &&
            rect.width >= 100 &&
            rect.height >= 100 &&
            style.visibility === 'visible' &&
            Number(style.opacity) > 0
            ? [rect]
            : [];
        });
        let covered = 0;
        for (let ix = 1; ix <= 6; ix++)
          for (let iy = 1; iy <= 4; iy++) {
            const x = box.left + (box.width * ix) / 7;
            const y = box.top + (box.height * iy) / 5;
            if (
              visible.some(
                (r) => x >= r.left && x < r.right && y >= r.top && y < r.bottom,
              )
            )
              covered++;
          }
        return covered >= 21;
      },
      null,
      { timeout: 30_000 },
    );
    assert.ok(
      satelliteTile || (await readyBase.isVisible()),
      'Satellite telemetry or loaded provider layer must be present',
    );
    await readyBase.waitFor({ timeout: 15_000 });
    // Allow the browser to paint the visible satellite layer before capturing evidence.
    await page.evaluate(
      () =>
        new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(resolve)),
        ),
    );
    await allRoutes.waitFor();
    await page.screenshot({
      path: join(out, '04-satellite.png'),
      animations: 'disabled',
    });
    log(
      'PASS: AMap satellite imagery covers at least 21/24 viewport samples with all four routes retained',
    );
  }
  await page.getByRole('button', { name: '上一条', exact: true }).click();
  assert.equal(
    await page.locator('button.task-tick[aria-pressed=true]').count(),
    1,
  );
  assert.equal(
    await page
      .getByRole('button', { name: '跟随最新：关', exact: true })
      .getAttribute('aria-pressed'),
    'false',
  );
  await page.getByRole('button', { name: '跟随最新：关', exact: true }).click();
  assert.equal(await hits.last().getAttribute('aria-pressed'), 'true');
  await page.setViewportSize({ width: 412, height: 900 });
  await page.waitForFunction(() =>
    [
      ...document.querySelectorAll('.mission-console,.task-observation-grid'),
    ].every((el) => el.scrollWidth <= el.clientWidth + 1),
  );
  await page.screenshot({
    path: join(out, '05-mobile.png'),
    animations: 'disabled',
    fullPage: true,
  });
  await page.setViewportSize({ width: 1460, height: 1150 });
  await page.getByRole('button', { name: '+ 新建任务', exact: true }).click();
  await page.getByRole('button', { name: /录像检索/ }).click();
  await page.locator('input[aria-label=开始时间]').waitFor();
  await page.getByRole('button', { name: /持续观察/ }).click();
  await page.getByRole('spinbutton', { name: '扫描间隔（秒）' }).waitFor();
  await page.screenshot({
    path: join(out, '06-task-templates.png'),
    animations: 'disabled',
  });
  await page.goto(`${host}/#/synthetic-vision/face-route`);
  await page
    .getByRole('button', { name: '打开天眼工作台', exact: true })
    .click();
  await page
    .getByRole('heading', { name: '天眼 · 视觉任务', exact: true })
    .waitFor();
  await page.route('**/api/api/v1/device-map', (route) =>
    route.fulfill({
      status: map.status,
      contentType: map.contentType,
      json: map.body,
    }),
  );
  await page.reload();
  await page.getByText('暂时无法加载地图', { exact: true }).waitFor();
  await page.locator('.mission-context .ant-select').click();
  await page
    .getByText(new RegExp(archive.id.slice(-8)))
    .last()
    .click();
  await page.locator('button.task-tick').first().click();
  await page.waitForFunction(() =>
    [...document.querySelectorAll('.mission-replay')].some(
      (v) => v.videoWidth === 640 && v.readyState >= 2,
    ),
  );
  await page.screenshot({
    path: join(out, '07-map-recovery.png'),
    animations: 'disabled',
  });
  log(
    'PASS: legacy entry takes operators to the workbench; loss of map configuration does not break original playback',
  );
  await page.getByRole('button', { name: '+ 新建任务', exact: true }).click();
  await page.getByRole('button', { name: /录像检索/ }).click();
  const eventReply = await page.request.get(`${api}/${archive.id}/events`, {
    headers,
  });
  const eventJson = await eventReply.json();
  const archivedEvents = eventJson.data;
  const epochs = archivedEvents.map((event) => Date.parse(event.occurredAt));
  const range = await page.evaluate(
    ([first, last]) => {
      const localMinute = (epoch) =>
        new Date(epoch - new Date(epoch).getTimezoneOffset() * 60_000)
          .toISOString()
          .slice(0, 16);
      return [
        localMinute(first - 120_000),
        localMinute(Math.min(Date.now(), last + 120_000)),
      ];
    },
    [Math.min(...epochs), Math.max(...epochs)],
  );
  await page.locator('input[aria-label=开始时间]').fill(range[0]);
  await page.locator('input[aria-label=结束时间]').fill(range[1]);
  const created = page.waitForResponse(
    (response) =>
      response.url() === api && response.request().method() === 'POST',
  );
  await page.getByRole('button', { name: '发起检测', exact: true }).click();
  const dispatchReply = await created;
  const dispatch = await dispatchReply.json();
  assert.equal(
    dispatch.code,
    0,
    'Submitting the archive template should create a persisted task',
  );
  assert.notEqual(dispatch.data.id, archive.id);
  await page
    .locator('.mission-context .ant-select')
    .getByText(new RegExp(dispatch.data.id.slice(-8)))
    .waitFor();
  await page.waitForFunction(
    () => document.querySelectorAll('button.task-tick').length > 0,
    null,
    { timeout: 65_000 },
  );
  log(
    'PASS: submitted an archive from the UI and opened persisted hit evidence',
  );
  log(
    'PASS: task templates, evidence stepping, follow/resume, and mobile layout',
  );
  log(
    'PASS: menu, persisted task selection, five hits, and two original 640×360 playback seeks',
  );
} finally {
  await browser.close();
}
