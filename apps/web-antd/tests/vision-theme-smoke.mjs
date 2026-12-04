/** Use a seeded isolated fixture deployment; this test does not create tasks. */
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';

const host = process.env.VOG_BASE_URL || 'http://localhost:8080';
const out = process.env.VOG_SMOKE_OUTPUT || 'test-results/vision-theme';
let failTiles = process.env.VOG_FAIL_BASE_TILES === '1';
const recoveryCheck = failTiles;
assert(process.env.VOG_ADMIN_PASSWORD);
await mkdir(out, { recursive: true });
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_EXECUTABLE || undefined,
  proxy: process.env.HTTPS_PROXY
    ? { server: process.env.HTTPS_PROXY, bypass: 'localhost,127.0.0.1' }
    : undefined,
  args: ['--enable-unsafe-swiftshader', '--disable-features=HttpsUpgrades'],
});
const page = await browser.newPage({
  colorScheme: 'light',
  ignoreHTTPSErrors: true,
  reducedMotion: 'reduce',
  viewport: { width: 1460, height: 1260 },
});
try {
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    const provider = /(^|\.)(amap|autonavi)\.com$/.test(url.hostname);
    if (failTiles && (provider || url.pathname.startsWith('/_AMapService/'))
      && (/\/(appmaptile|tile|satellite)([/.]|$)/i.test(url.pathname) || /^webst\d*\./i.test(url.hostname))) {
      return route.abort();
    }
    return url.origin === new URL(host).origin || provider ? route.continue() : route.abort();
  });
  await page.goto(host);
  await page.getByRole('textbox', { name: '请输入用户名' }).fill('admin');
  await page.locator('input[type=password]').fill(process.env.VOG_ADMIN_PASSWORD);
  const loggedIn = page.waitForResponse((r) => r.url().endsWith('/api/auth/login') && r.request().method() === 'POST');
  await page.getByRole('button', { name: 'login', exact: true }).click();
  const authentication = await (await loggedIn).json();
  assert.equal(authentication.code, 0);
  const headers = { Authorization: 'Bearer ' + authentication.data.accessToken };
  const api = host + '/api/api/v1/synthetic-vision/tasks';
  const data = await (await page.request.get(api, { headers })).json();
  const task = data.data.items.find((item) => item.result?.template === 'ARCHIVE'
    && item.result?.detector === 'SYNTHETIC_FACE' && item.result?.hits >= 5);
  assert(task, 'Seed a five-hit archive before checking themes');
  await page.getByText('视觉任务', { exact: true }).first().click();
  await page.locator('.mission-context .ant-select').click();
  await page.getByText(new RegExp(task.id.slice(-8))).last().click();
  const hits = page.locator('button.task-tick');
  await hits.first().waitFor();
  await hits.first().click();
  await page.waitForFunction(() => {
    const video = document.querySelector('.mission-replay');
    return video?.videoWidth === 640 && video.readyState >= 2;
  });

  if (process.env.VOG_EXPECT_MAP === '1') {
    await page.locator('[data-testid="planned-routes"][data-segments="4"]').waitFor({ timeout: 75_000 });
    await page.getByRole('button', { name: '全部命中', exact: true }).click();
    const satellite = page.getByRole('button', { name: '卫星视图', exact: true });
    // Test the stable road viewport before optionally exercising satellite tiles.
    if (await satellite.getAttribute('aria-pressed') === 'true') await satellite.click();
    const badge = page.getByTestId('map-base-status');
    if (recoveryCheck) {
      await badge.getByText('底图不可用 · 仅显示定位图层', { exact: true }).waitFor({timeout: 20_000});
      const selectedBefore = await page.locator('button.task-tick[aria-pressed=true]').innerText();
      const replayBefore = await page.locator('.mission-replay').elementHandle();
      await replayBefore.evaluate(video => video.play());
      await page.locator('.task-map-shell').screenshot({ path: join(out, '04-tiles-unavailable.png') });
      failTiles = false;
      await page.getByRole('button', { name: '重试底图', exact: true }).click();
      assert.equal(await page.locator('button.task-tick[aria-pressed=true]').innerText(), selectedBefore);
      assert(await replayBefore.evaluate(video => video === document.querySelector('.mission-replay')
        && video.videoWidth === 640 && video.currentTime > 0));
    }
    try {
      await badge.getByText('路网底图 · 高德', { exact: true }).waitFor({timeout: 30_000});
    } catch (error) {
      console.log('Road layer diagnostics:', await page.locator('.task-map img').evaluateAll(images =>
        [...new Set(images.slice(0, 25).map(img => {
          const url = new URL(img.currentSrc || img.src, location.href);
          return [url.hostname, url.pathname, url.searchParams.get('style'), img.naturalWidth,
            img.getBoundingClientRect().width, getComputedStyle(img).opacity].join(' ');
        }))]));
      throw error;
    }
  }
  // Gate evidence on painted pixels, independently of the application's status.
  if (process.env.VOG_EXPECT_MAP === '1') {
    const mapViewport = page.locator('.task-map');
    const verifyPaint = async (minimumColors) => {
      for (let attempt = 0; attempt < 10; attempt++) {
        const screenshot = await mapViewport.screenshot({ animations: 'disabled' });
        const varied = await page.evaluate(async ({ src, minimumColors }) => {
          const image = new Image();
          image.src = src;
          await image.decode();
          const canvas = document.createElement('canvas');
          canvas.width = 18;
          canvas.height = 12;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(image, 0, 0, 18, 12);
          const pixels = ctx.getImageData(0, 0, 18, 12).data;
          const colors = new Set();
          for (let i = 0; i < pixels.length; i += 4) colors.add(pixels.slice(i, i + 3).join(','));
          return colors.size >= minimumColors;
        }, { src: 'data:image/png;base64,' + screenshot.toString('base64'), minimumColors });
        if (varied) return screenshot;
        await new Promise((resolve) => setTimeout(resolve, 1_000));
      }
      assert.fail('Expected painted AMap basemap, not just map controls and route overlays');
    };
    await verifyPaint(50);
    if (process.env.VOG_EXPECT_SATELLITE === '1') {
      const satellite = page.getByRole('button', { name: '卫星视图', exact: true });
      await satellite.click();
      await page.getByTestId('map-base-status').getByText('卫星底图 · 高德', { exact: true }).waitFor({timeout: 26_000});
      await mapViewport.screenshot({ path: join(out, '05-satellite.png'), animations: 'disabled' });
      await verifyPaint(85);
      await satellite.click();
      await page.getByTestId('map-base-status').getByText('路网底图 · 高德', { exact: true }).waitFor();
    }
  }
  const map = await page.locator('.task-map').elementHandle();
  const replay = await page.locator('.mission-replay').elementHandle();
  const selected = await page.locator('button.task-tick[aria-pressed=true]').innerText();
  await page.locator('.mission-header').evaluate((element) => element.scrollIntoView({ block: 'start' }));
  const toolbar = page.locator('button.theme-toggle:visible').first();
  const theme = (dark) => page.waitForFunction((value) => document.documentElement.classList.contains('dark') === value, dark);
  const readColors = () => page.evaluate(() => {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    const getLuminance = (css) => {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = css;
      ctx.fillRect(0, 0, 1, 1);
      const [r, g, b] = Array.from(ctx.getImageData(0, 0, 1, 1).data).slice(0, 3).map((n) => {
        const s = n / 255;
        return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      });
      return r * 0.2126 + g * 0.7152 + b * 0.0722;
    };
    const s = (selector) => getComputedStyle(document.querySelector(selector));
    const ratio = (fg, bg) => {
      const values = [getLuminance(fg), getLuminance(bg)].sort((a, b) => a - b);
      return (values[1] + 0.05) / (values[0] + 0.05);
    };
    return {
      card: getLuminance(s('.mission-evidence').backgroundColor),
      selectedContrast: ratio(s('.task-tick.selected small').color, s('.task-tick.selected').backgroundColor),
      labelContrast: ratio(s('.mission-evidence-id small').color, s('.mission-evidence').backgroundColor),
      header: s('.mission-header').backgroundImage,
    };
  });
  const checkState = async () => {
    assert(await map.evaluate((element) => element === document.querySelector('.task-map')));
    assert(await replay.evaluate((element) => element === document.querySelector('.mission-replay') && element.videoWidth === 640));
    assert.equal(await page.locator('button.task-tick[aria-pressed=true]').innerText(), selected);
    if (process.env.VOG_EXPECT_MAP === '1') {
      assert.equal(await page.locator('[data-testid="planned-routes"]').getAttribute('data-segments'), '4');
    }
  };
  await theme(false);
  const light = await readColors();
  await page.screenshot({ path: join(out, '01-light.png'), animations: 'disabled' });
  await toolbar.click();
  await theme(true);
  const dark = await readColors();
  await checkState();
  assert(light.card > 0.75 && dark.card < 0.15, 'The workbench shell must match the global palette');
  assert.notEqual(light.header, dark.header);
  for (const item of [light, dark]) {
    assert(item.labelContrast >= 4.5, 'Evidence metadata must remain readable');
    assert(item.selectedContrast >= 4.5, 'Selected timeline metadata must remain readable');
  }
  await page.screenshot({ path: join(out, '02-dark.png'), animations: 'disabled' });

  const visibleDropdown = page.locator('.ant-select-dropdown:visible');
  await page.locator('.mission-context .ant-select').click();
  await visibleDropdown.waitFor();
  const darkPopup = await visibleDropdown.evaluate((element) => getComputedStyle(element).backgroundColor);
  await page.keyboard.press('Escape');
  await toolbar.click();
  await theme(false);
  await checkState();
  await page.locator('.mission-context .ant-select').click();
  await visibleDropdown.waitFor();
  const lightPopup = await visibleDropdown.evaluate((element) => getComputedStyle(element).backgroundColor);
  assert.notEqual(darkPopup, lightPopup, 'The body-mounted Select popup must follow the same theme');
  await page.keyboard.press('Escape');

  const preferencesButton = page.locator('button:has(svg.lucide-settings):visible').first();
  await preferencesButton.click();
  await page.getByText('跟随系统', { exact: true }).click();
  await page.keyboard.press('Escape');
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
  await theme(true);
  await checkState();
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
  await theme(false);
  await checkState();

  await page.keyboard.press('Tab');
  await hits.first().focus();
  assert(await hits.first().evaluate((element) =>
    element.matches(':focus-visible') && getComputedStyle(element).outlineWidth === '2px'));
  await page.setViewportSize({ width: 412, height: 900 });
  await page.waitForFunction(() => Array.from(document.querySelectorAll('.mission-console,.task-observation-grid'))
    .every((element) => element.scrollWidth <= element.clientWidth + 1));
  await page.screenshot({ path: join(out, '03-mobile.png'), animations: 'disabled', fullPage: true });
  console.log('PASS: light, dark, and system modes; contrast; themed dropdown; map, video and selection preserved; 412px.');
} catch (error) {
  await page.screenshot({ path: join(out, 'theme-failure.png') }).catch(() => {});
  throw error;
} finally {
  await browser.close();
}
