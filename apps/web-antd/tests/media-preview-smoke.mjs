import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';

const base = process.env.VOG_BASE_URL ?? 'http://127.0.0.1:8080';
const secret = process.env.VOG_ADMIN_PASSWORD;
const out = process.env.VOG_SMOKE_OUTPUT ?? 'test-results/media-preview';
const deviceId = '34020000001320000011';
const channelId = '34020000001320000001';
const statusUrl = (tail) => `${base}/api/api/v1/${tail}`;
assert(secret, 'Set the isolated simulator administrator password');
await mkdir(out, { recursive: true });

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_EXECUTABLE || undefined,
  args: ['--allow-loopback-in-peer-connection', '--force-webrtc-ip-handling-policy=default_public_and_private_interfaces'],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 1024 } });
let streamId;
let headers;
try {
  await page.goto(base);
  await page.getByRole('textbox', { name: '请输入用户名' }).fill('admin');
  await page.locator('input[type=password]').fill(secret);
  const login = page.waitForResponse(r => r.url().endsWith('/api/auth/login') && r.request().method() === 'POST');
  await page.getByRole('button', { name: 'login', exact: true }).click();
  const loginResult = await (await login).json();
  assert.equal(loginResult.code, 0);
  headers = { Authorization: `Bearer ${loginResult.data.accessToken}` };

  const session = await page.request.post(statusUrl('live/start'), { headers, data: { deviceId, channelId } });
  const payload = await session.json();
  assert.equal(payload.code, 0);
  streamId = payload.data.streamId;

  const selected = new URLSearchParams({ node: 'zlm-product', vhost: '__defaultVhost__', app: 'rtp', stream: streamId });
  const denied = await page.request.get(statusUrl(`media-preview/flv?${selected}`));
  assert.equal(denied.status(), 401, 'anonymous stream requests cannot forward');
  await page.goto(`${base}/#/media/list`);
  const row = page.getByRole('row').filter({ hasText: streamId }).first();
  await row.waitFor({ timeout: 20000 });
  // Some vxe-table versions duplicate fixed actions into a separate visible layer.
  const details = row.getByText('查看', { exact: true }).first();
  const flv = page.waitForResponse(r => r.url().includes('/media-preview/flv?') && r.request().method() === 'GET');
  await (await details.count() ? details : page.getByText('查看', { exact: true }).first()).click();
  const transport = await flv;
  assert.equal(transport.status(), 200);
  assert.match(transport.url(), new RegExp(`stream=${streamId}`));
  assert.ok(transport.request().headers().authorization, 'preview must carry authentication');
  const dialog = page.getByRole('dialog');
  await dialog.waitFor();
  await page.waitForFunction(() => {
    const video = document.querySelector('[role=dialog] .flv-player video');
    return video?.videoWidth === 640 && video.videoHeight === 360 && video.currentTime > 0.25;
  }, undefined, { timeout: 18000 });
  await page.screenshot({ path: join(out, 'media-list-flv.png') });
  console.log('PASS: media-list same-origin HTTP-FLV produced 640 × 360 browser frames');

  const sdp = page.waitForResponse(r => r.url().includes('/media-preview/webrtc?') && r.request().method() === 'POST');
  await dialog.getByRole('button', { name: 'WebRTC', exact: true }).click();
  const answer = await (await sdp).json();
  assert.equal(answer.code, 0);
  assert.ok(answer.data.startsWith('v=0'));
  await page.waitForFunction(() => {
    const video = document.querySelector('[role=dialog] video[aria-label="流媒体 WebRTC 视频"]');
    return video?.videoWidth === 640 && video.videoHeight === 360 && video.currentTime > 0.25 && !!video.srcObject;
  }, undefined, { timeout: 15000 });
  assert.equal(await dialog.locator('.flv-player video').count(), 0, 'switching protocols removes the prior player');
  await page.screenshot({ path: join(out, 'media-list-webrtc.png') });
  console.log('PASS: media-list WebRTC negotiated and produced 640 × 360 browser frames');

  const oldVideo = await dialog.getByLabel('流媒体 WebRTC 视频').elementHandle();
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  // Ant Design disposes the modal DOM after its leave animation.
  await page.locator('video[aria-label="流媒体 WebRTC 视频"]').waitFor({ state: 'detached' });
  assert.equal(await oldVideo?.evaluate(video => video.srcObject), null);
  console.log('PASS: closing stream details detaches the preview and releases its media');

} catch (error) {
  await page.screenshot({ path: join(out, 'media-preview-failure.png') }).catch(() => {});
  throw error;
} finally {
  if (streamId && headers) {
    await page.request.post(statusUrl('live/stop'), { headers, data: { streamId } }).catch(() => {});
  }
  await browser.close();
}
