import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';

const base = process.env.VOG_BASE_URL ?? 'http://127.0.0.1:8080';
const password = process.env.VOG_ADMIN_PASSWORD;
const storage = process.env.VOG_TEST_STORAGE ?? 'LOCAL';
const out = process.env.VOG_SMOKE_OUTPUT ?? 'test-results/synthetic-search';
assert(password, 'Use a clean learning instance with VOG_ADMIN_PASSWORD set');
await mkdir(out, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE || undefined });
const page = await browser.newPage({ viewport: { width: 1460, height: 1060 }, reducedMotion: 'reduce' });
const api = base + '/api/api/v1/synthetic-vision';
const loginResponse = (event) => event.url().endsWith('/api/auth/login') && event.request().method() === 'POST';
const nav = async (name) => page.getByText(name, { exact: true }).first().click();

async function json(response) {
  const body = await response.json();
  assert.equal(body.code, 0, JSON.stringify(body));
  return body.data;
}

try {
  assert.equal((await page.request.get(api + '/workspace')).status(), 401);
  assert.notEqual((await page.request.put(base + '/api/internal/vision-evidence/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.jpg',
    { data: 'example' })).status(), 204);
  await page.goto(base);
  await page.getByRole('textbox', { name: '请输入用户名' }).fill('admin');
  await page.locator('input[type=password]').fill(password);
  const login = page.waitForResponse(loginResponse);
  await page.getByRole('button', { name: 'login', exact: true }).click();
  const { accessToken } = await json(await login);
  const headers = { Authorization: 'Bearer ' + accessToken };
  const get = async (path) => json(await page.request.get(api + path, { headers }));
  await nav('插件管理');
  await page.getByRole('switch', { name: '启用分析插件' }).click();
  await page.getByText('已启用', { exact: true }).waitFor();
  await page.getByText('北门 · 在线', { exact: true }).waitFor({ timeout: 45_000 });
  await page.getByText('实验室 · 在线', { exact: true }).waitFor({ timeout: 45_000 });
  await page.getByText('南厅 · 在线', { exact: true }).waitFor({ timeout: 45_000 });
  await page.getByText(storage, { exact: true }).waitFor();
  await page.screenshot({ path: join(out, '01-plugins.png'), fullPage: true });

  await nav('在线检索');
  const started = page.waitForResponse((r) => r.url() === api + '/online' && r.request().method() === 'POST');
  await page.getByRole('button', { name: '扫描在线机位' }).click();
  const { id: live } = await json(await started);
  await page.getByText('命中 2', { exact: true }).waitFor({ timeout: 40_000 });
  await page.locator('[data-camera="south"][data-state="miss"]').waitFor();
  await page.getByRole('button', { name: '北门 · 已命中' }).click();
  await page.waitForFunction(() => document.querySelector('.snapshot img')?.naturalWidth === 192);
  await page.locator('.snapshot .detection').waitFor();
  const online = await get('/online/' + live);
  assert.equal(online.state, 'complete');
  assert.equal(online.done, 3);
  assert.deepEqual(online.rows.filter((row) => row.state === 'hit').map((row) => row.id).sort(), ['north','studio']);
  const photo = online.rows.find((row) => row.id === 'north').photo;
  assert.equal((await page.request.get(api + '/evidence/' + photo)).status(), 401);
  const jpeg = await page.request.get(api + '/evidence/' + photo, { headers });
  assert.equal(jpeg.headers()['content-type'], 'image/jpeg');
  assert.deepEqual((await jpeg.body()).subarray(0, 2), Buffer.from([255, 216]));
  await page.screenshot({ path: join(out, '02-online.png'), fullPage: true });
  console.log(`PASS [${storage}] native ZLM JPEG, two red camera points, non-hit, actual detection box`);

  let state;
  for (let i=0; i<38; i++) {
    state = await get('/workspace');
    if (state.archiveCount >= 6 && state.archiveEnd - state.archiveStart >= 8) break;
    await new Promise((done) => setTimeout(done, 850));
  }
  assert(state.archiveCount >= 6, 'Recording precedes offline search');
  await nav('离线检索');
  await page.getByRole('button', { name: '使用已有录像时间' }).click();
  const before = Date.now()/1000;
  const submitted = page.waitForResponse((r) => r.url() === api + '/offline' && r.request().method() === 'POST');
  await page.getByRole('button', { name: '创建任务' }).click();
  const { id: offline } = await json(await submitted);
  await page.reload();
  await page.getByRole('button', { name: '跳到录像' }).first().waitFor({ timeout: 65_000 });
  let task;
  for (let i=0; i<55; i++) {
    task = await get('/offline/' + offline);
    if (['complete', 'partial', 'failed'].includes(task.state)) break;
    await new Promise((done) => setTimeout(done, 850));
  }
  assert(['complete', 'partial'].includes(task.state), JSON.stringify(task));
  assert.equal(task.failed, 0);
  assert.equal(task.done, task.planned);
  assert(task.planned >= 3);
  assert(task.end < before);
  assert.deepEqual([...new Set(task.rows.map((r) => r.camera))].sort(), ['north','studio']);
  assert(task.rows.every((r) => r.at >= task.begin-0.01 && r.until <= task.end));
  await page.getByText(`${task.done} / ${task.planned} 段已处理`, { exact: true }).waitFor();
  await page.screenshot({ path: join(out, '03-offline.png'), fullPage: true });
  await page.getByRole('button', { name: '跳到录像' }).first().click();
  await page.waitForFunction(() => {
    const element = document.querySelector('video.archive');
    return element && !element.seeking && element.readyState >= 2 && element.videoWidth === 192;
  });
  const clip = await page.locator('video.archive').evaluate((video) => {
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const context = canvas.getContext('2d');
    context.drawImage(video, 0, 0);
    const rgb = context.getImageData(0, 0, canvas.width, canvas.height).data;
    let orange = 0;
    for (let i=0; i<rgb.length; i+=4) if (rgb[i] > 195 && 85 < rgb[i+1] && rgb[i+1] < 200 && rgb[i+2] < 125) orange++;
    return { offset: video.currentTime, orange };
  });
  assert(clip.orange > 190, JSON.stringify(clip));
  assert(Math.abs(clip.offset - task.rows[0].offset) < .27, JSON.stringify(clip));
  await page.screenshot({ path: join(out, '04-playback.png') });
  const past = await json(await page.request.post(api + '/offline', { headers, data: {
    role:'atlas', begin: Math.floor(before)-7200, end: Math.floor(before)-7100,
  } }));
  await page.waitForFunction(async ({ url, accessToken }) => {
    const res = await fetch(url, { headers: { Authorization: 'Bearer ' + accessToken } });
    return (await res.json()).data?.state === 'no_archive';
  }, { url: api + '/offline/' + past.id, accessToken });
  await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
  const boundedStart = Math.min(task.rows[0].at + .75, task.end - 3);
  const mid = await json(await page.request.post(api + '/offline', { headers, data: {
    role:'atlas', begin: boundedStart, end: boundedStart + 2,
  } }));
  let narrowed;
  for (let i=0; i<30; i++) {
    narrowed = await get('/offline/' + mid.id);
    if (['complete', 'partial', 'failed'].includes(narrowed.state)) break;
    await new Promise((done) => setTimeout(done, 650));
  }
  const earliest = narrowed.rows.find((row) => row.offset >= .5);
  assert(earliest && narrowed.rows.every((row) => row.at >= boundedStart - .01));
  const all = await page.locator('.queued').all();
  assert(all.length > 0);
  await all[0].click();
  const hitCard = page.locator('.hit').filter({ hasText: `片段 ${earliest.offset.toFixed(2)} 秒` }).first();
  await hitCard.getByRole('button', { name: '跳到录像' }).click();
  await page.waitForFunction((offset) => {
    const el = document.querySelector('video.archive');
    return el && !el.seeking && el.readyState >= 2 && Math.abs(el.currentTime - offset) < .27;
  }, earliest.offset);
  await page.screenshot({ path: join(out, '04-playback.png'), animations: 'disabled' });
  console.log(`PASS [${storage}] persisted offline task, browser reload, ${task.done} segments, two cameras, seek ${earliest.offset}, empty timeline`);
} catch (error) {
  console.error((await page.locator('body').ariaSnapshot()).slice(-7800));
  await page.screenshot({ path: join(out, 'failed.png') }).catch(() => {});
  throw error;
} finally {
  await browser.close();
}
