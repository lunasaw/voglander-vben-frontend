import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';

const base = process.env.VOG_BASE_URL ?? 'http://127.0.0.1:8080';
const secret = process.env.VOG_ADMIN_PASSWORD;
const output = process.env.VOG_SMOKE_OUTPUT ?? 'test-results/synthetic-vision';
assert(secret, 'Set VOG_ADMIN_PASSWORD; use an isolated, empty vision instance');
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE || undefined });
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
const api = base + '/api/api/v1/synthetic-vision';
try {
  const anon = await page.request.get(api + '/status');
  assert.equal(anon.status(), 401);
  await page.goto(base);
  await page.getByRole('textbox', { name: '请输入用户名' }).fill('admin');
  await page.locator('input[type=password]').fill(secret);
  const login = page.waitForResponse((r) => r.url().endsWith('/api/auth/login') && r.request().method() === 'POST');
  await page.getByRole('button', { name: 'login', exact: true }).click();
  assert.equal((await (await login).json()).code, 0);
  await page.getByText('合成视频检索', { exact: true }).first().click();
  await page.getByRole('switch', { name: '启用合成分析插件' }).click();
  await page.getByText('已启用', { exact: true }).waitFor();
  await page.getByRole('button', { name: '开始分析' }).click();
  await page.getByText('已完成', { exact: true }).waitFor({ timeout: 55_000 });
  await page.getByRole('button', { name: '猎户', exact: true }).click();
  await page.getByText('未找到该角色的出现记录').waitFor();
  await page.getByRole('button', { name: '阿特拉斯', exact: true }).click();
  await page.getByText(/阿特拉斯 · 一层 · 北侧入口/).waitFor();
  assert.equal(await page.locator('[data-zone="north"].zone-active').count(), 1);
  await page.screenshot({ path: join(output, 'search.png'), fullPage: true });
  await page.getByRole('button', { name: '跳到录像' }).click();
  await page.waitForFunction(() => {
    const el = document.querySelector('video.archive');
    return el && !el.seeking && el.videoWidth === 192 && el.readyState >= 2 && el.currentTime > 0.5;
  });
  const clip = await page.locator('video.archive').evaluate((el) => {
    const canvas = document.createElement('canvas');
    canvas.width = el.videoWidth;
    canvas.height = el.videoHeight;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(el, 0, 0);
    const rgba = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    let atlas = 0;
    for (let i = 0; i < rgba.length; i += 4) {
      if (rgba[i] > 195 && rgba[i + 1] > 85 && rgba[i + 1] < 200 && rgba[i + 2] < 125) atlas++;
    }
    return { time: el.currentTime, atlas, width: el.videoWidth };
  });
  assert(clip.atlas > 190, 'seek actually decoded the orange robot');
  const message = await page.getByText(/定位到片段 [\d.]+ 秒/).textContent();
  assert(Math.abs(clip.time - Number(message.match(/[\d.]+/)[0])) < 0.27);
  await page.screenshot({ path: join(output, 'playback.png') });
  console.log('PASS: authenticated plugin, RTSP archive, empty result, map pin, exact video seek', clip);
} catch (error) {
  console.error((await page.locator('body').ariaSnapshot()).slice(-6500));
  await page.screenshot({ path: join(output, 'failed.png') }).catch(() => {});
  throw error;
} finally {
  await browser.close();
}
