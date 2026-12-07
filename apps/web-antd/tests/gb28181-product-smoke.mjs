import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';

const base = process.env.VOG_BASE_URL ?? 'http://127.0.0.1:8080';
const secret = process.env.VOG_ADMIN_PASSWORD;
const output = process.env.VOG_SMOKE_OUTPUT ?? 'test-results/gb28181-product';
assert(secret, 'Set VOG_ADMIN_PASSWORD for an isolated simulator instance');
await mkdir(output, { recursive: true });

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_EXECUTABLE || undefined,
  args: ['--allow-loopback-in-peer-connection', '--force-webrtc-ip-handling-policy=default_public_and_private_interfaces'],
});
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const device = '34020000001320000011';
  const channel = '34020000001320000001';
  const channelName = /FFmpeg-1/;
  const who = await page.request.post(base + '/api/api/v1/live/start', {data: {deviceId:device,channelId:channel}});
  assert.equal(who.status(), 401, 'the formal playback API rejects anonymous access');

  // Wait for the document, then assert the actual login and media UI below.
  await page.goto(base, { waitUntil: 'domcontentloaded' });
  await page.getByRole('textbox', { name: '请输入用户名' }).fill('admin');
  await page.locator('input[type=password]').fill(secret);
  const login = page.waitForResponse(r => r.url().endsWith('/api/auth/login') && r.request().method() === 'POST');
  await page.getByRole('button', { name: 'login', exact: true }).click();
  assert.equal((await (await login).json()).code, 0);
  await page.waitForURL(url => !url.hash.startsWith('#/auth/'));
  await page.goto(`${base}/#/device/list`, { waitUntil: 'domcontentloaded' });
  await page.getByText(device, { exact: true }).first().waitFor();
  console.log('PASS: operator login and simulated device in device list');

  // Visit the same route reached by the device list's channel-count action.
  await page.goto(`${base}/#/device/channel/${device}`, { waitUntil: 'domcontentloaded' });
  const row = page.getByRole('row').filter({ hasText: channelName });
  // Optional one-shot browser transport interruption; subsequent requests hit the
  // real server/simulator and the assertion below requires decoded video.
  const exerciseRecovery = process.env.VOG_TEST_PLAYBACK_RECOVERY === '1';
  let retryRequest;
  if (exerciseRecovery) {
    await page.route('**/api/v1/live/*/webrtc', (route) => route.abort('connectionreset'), { times: 1 });
    retryRequest = page.waitForRequest((r) => r.url().endsWith('/api/v1/live/start')
      && r.method() === 'POST' && r.postDataJSON()?.recover === true, { timeout: 35_000 });
  }
  await row.getByRole('button', { name: '实时点播', exact: true }).click();
  await page.getByRole('dialog').waitFor();
  const video = page.locator('video[aria-label="通道视频"]');
  const newFrame = () => page.waitForFunction(() => {
    const el = document.querySelector('video[aria-label="通道视频"]');
    return el?.videoWidth > 0 && el.readyState >= 2 && el.currentTime > 0;
  }, undefined, { timeout: 30_000 });
  const sample = () => video.evaluate((el) => {
    const canvas = document.createElement('canvas');
    canvas.width = 12;
    canvas.height = 8;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(el, 0, 0, 12, 8);
    return { width: el.videoWidth, height: el.videoHeight, rgb: [...ctx.getImageData(0, 0, 12, 8).data] };
  });
  if (exerciseRecovery) {
    await page.getByText('浏览器无法完成 WebRTC 协商。', { exact: false }).waitFor();
    await page.screenshot({ path: join(output, 'recovering.png') });
    await retryRequest;
  }
  await newFrame();
  if (exerciseRecovery) console.log('PASS: browser negotiation interruption, automatic recovery request, fresh decoded frames');
  const live = await sample();
  assert.equal(live.width, 640);
  await page.screenshot({ path: join(output, 'live.png') });
  console.log('PASS: product channel live WebRTC first frame', live.width, live.height);

  await page.getByRole('button', { name: '录像回放', exact: true }).click();
  await page.getByLabel('开始').fill('2026-01-01T08:59');
  await page.getByLabel('结束').fill('2026-01-01T09:01');
  await page.getByRole('button', { name: '查询录像' }).click();
  const play = page.getByRole('button', { name: '播放此段' });
  await play.waitFor({timeout:20_000});
  const firstArchiveResponse = page.waitForResponse(r => r.url().endsWith('/api/v1/playback/session') && r.request().method() === 'POST');
  await play.click();
  const firstArchive = await firstArchiveResponse;
  const firstRequest = firstArchive.request().postDataJSON();
  const firstStream = (await firstArchive.json()).data.streamId;
  await newFrame();
  const archive = await sample();
  assert.equal(archive.width, 640);
  assert.notDeepEqual(live.rgb, archive.rgb, 'recorded test pattern must differ from the live source');
  await page.screenshot({ path: join(output, 'archive.png') });
  console.log('PASS: SIP RecordInfo and Playback INVITE produce a distinct archived video');

  const scrubber = page.getByRole('slider', { name: '录像定位' });
  await scrubber.focus();
  await scrubber.press('ArrowRight');
  const closedArchive = page.waitForResponse(r => r.url().endsWith('/api/v1/live/stop')
    && r.request().method() === 'POST' && r.request().postDataJSON().streamId === firstStream);
  const seekResponse = page.waitForResponse(r => r.url().endsWith('/api/v1/playback/session') && r.request().method() === 'POST');
  await page.getByRole('button', { name: '从此处播放' }).click();
  assert.equal((await (await closedArchive).json()).code, 0);
  const secondArchive = await seekResponse;
  const sought = secondArchive.request().postDataJSON();
  assert.equal(sought.startTime, new Date(Date.parse(firstRequest.startTime + 'Z') + 1000).toISOString().slice(0, 19));
  assert.equal(sought.endTime, firstRequest.endTime);
  assert.notEqual((await secondArchive.json()).data.streamId, firstStream);
  await newFrame();
  await page.screenshot({ path: join(output, 'archive-seek.png') });
  console.log('PASS: archive scrub releases the old session, opens a fresh exact-window INVITE and renders new frames');

  const stop = page.waitForResponse(r => r.url().endsWith('/api/v1/live/stop') && r.request().method() === 'POST');
  await page.getByRole('button', { name: /^停\s*止$/ }).click();
  assert.equal((await (await stop).json()).code, 0);
  assert.equal(await video.evaluate(el => el.srcObject), null);
  console.log('PASS: stop releases the browser media and acknowledges the server stop');

  await page.getByLabel('开始').fill('2026-01-02T08:59');
  await page.getByLabel('结束').fill('2026-01-02T09:01');
  await page.getByRole('button', { name: '查询录像' }).click();
  await page.getByText('设备在此时间范围内没有录像。').waitFor({timeout:20_000});
  console.log('PASS: empty recording interval is not a playback failure');
} catch (e) {
  const page = browser.contexts()[0]?.pages()[0];
  if (page) {
    await page.screenshot({path:join(output,'failed.png')}).catch(() => {});
    console.error((await page.locator('body').ariaSnapshot()).slice(-7500));
  }
  throw e;
} finally {
  await browser.close();
}
