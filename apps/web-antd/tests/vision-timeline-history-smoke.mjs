/** Seed a disposable archive with over 200 synthetic records before running. */
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const host = process.env.VOG_BASE_URL || 'http://127.0.0.1:8080';
const task = process.env.VOG_TIMELINE_TASK;
assert(task && process.env.VOG_ADMIN_PASSWORD);
const browser = await chromium.launch({executablePath: process.env.CHROMIUM_EXECUTABLE || undefined});
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
try {
  await page.route('**/*', route => new URL(route.request().url()).origin === new URL(host).origin
    ? route.continue() : route.abort());
  await page.goto(host);
  await page.getByRole('textbox', {name:'请输入用户名'}).fill('admin');
  await page.locator('input[type=password]').fill(process.env.VOG_ADMIN_PASSWORD);
  const posted = page.waitForResponse(r => r.url().endsWith('/api/auth/login') && r.request().method()==='POST');
  await page.getByRole('button', { name:'login', exact:true }).click();
  const response = await (await posted).json();
  assert.equal(response.code, 0);
  const headers = {Authorization: 'Bearer ' + response.data.accessToken};
  const endpoint = host + '/api/api/v1/synthetic-vision/tasks/' + task;
  const list = (url) => page.request.get(url, {headers}).then(r => r.json()).then(r => r.data);
  const latest = await list(endpoint + '/event-page?size=200');
  assert.equal(latest.items.length, 200);
  assert(latest.before);
  const history = await list(endpoint + '/event-page?size=200&before=' + latest.before);
  assert(history.items.length > 0 && history.before === null);
  const newestId = latest.items[0].eventId;
  const oldId = history.items.at(-1).eventId;
  await page.getByText('视觉任务', {exact:true}).first().click();
  await page.locator('.mission-context .ant-select').click();
  await page.getByText(new RegExp(task.slice(-8))).last().click();
  await page.locator(`[data-event-id="${newestId}"][aria-pressed=true]`).waitFor();
  assert.equal(await page.locator('[data-event-id]').count(), 200);
  await page.waitForFunction(() => document.querySelector('.mission-replay')?.videoWidth === 640);
  const original = await page.locator('.mission-replay').elementHandle();
  await page.getByRole('button', {name:'加载更早事件'}).click();
  const older = page.locator(`[data-event-id="${oldId}"]`);
  await older.waitFor();
  assert(await original.evaluate(video => video === document.querySelector('.mission-replay')));
  await older.click();
  await page.locator(`[data-event-id="${oldId}"][aria-pressed=true]`).waitFor();
  await page.waitForFunction(() => document.querySelector('.mission-replay')?.videoWidth === 640);
  await page.getByRole('button', {name:'跟随最新：关'}).click();
  await page.locator(`[data-event-id="${newestId}"][aria-pressed=true]`).waitFor();
  assert.equal(await page.locator('[data-event-id]').count(), 200);
  console.log(`PASS: latest 200, ${history.items.length} earlier events, original replay and return to latest.`);
} catch (error) {
  console.error(await page.locator('.mission-replay').evaluateAll(items => items.map(v => ({
    width:v.videoWidth, height:v.videoHeight, network:v.networkState, ready:v.readyState,
    error:v.error?.message, mime:v.getAttribute('src')?.split(':')[0],
  }))));
  throw error;
} finally {
  await browser.close();
}
