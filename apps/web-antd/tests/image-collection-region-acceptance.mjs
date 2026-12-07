// Real browser + paired services. Run only against an isolated synthetic
// instance. Existing fixture bindings are required; one task is created.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';

import { chromium } from '@playwright/test';

const required = (name) => {
  const value = process.env[name]?.trim();
  assert.ok(value, `Required fixture setting: ${name}`);
  return value;
};
const site = new URL(required('VOG_E2E_URL'));
assert.ok(
  ['localhost', '127.0.0.1', '[::1]'].includes(site.hostname) &&
    ['http:', 'https:'].includes(site.protocol),
  'Point the harness at an isolated loopback fixture deployment',
);
assert.equal(process.env.VOG_E2E_SYNTHETIC, '1', 'Explicitly confirm synthetic data');
const password = (await readFile(required('VOG_E2E_PASSWORD_FILE'), 'utf8')).trim();
const username = process.env.VOG_E2E_USERNAME ?? 'admin';
const regionVersion = required('VOG_E2E_REGION_VERSION');
const path = required('VOG_E2E_REGION_PATH').split(',');
assert.ok(path.length && path.every((part) => /^\d{6}$/.test(part)));
const regionCode = path.at(-1);
const expectedDevice = required('VOG_E2E_DEVICE_ID');
const expectedChannel = required('VOG_E2E_CHANNEL_ID');
const excludedDevice = required('VOG_E2E_EXCLUDED_DEVICE_ID');
assert.notEqual(expectedDevice, excludedDevice);
const name = `SYNTHETIC region acceptance ${randomUUID().slice(0, 8)}`;
const url = (hash) => new URL(`/#/${hash}`, site).href;

const browser = await chromium.launch({
  ...(process.env.VOG_E2E_CHROMIUM ? { executablePath: process.env.VOG_E2E_CHROMIUM } : {}),
});
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
  page.setDefaultTimeout(15_000);
  const browserErrorTypes = [];
  page.on('pageerror', (error) => browserErrorTypes.push(error.name));
  const response = (method, pathEnd) =>
    page.waitForResponse((item) =>
      new URL(item.url()).pathname.endsWith(pathEnd) && item.request().method() === method,
    );
  async function result(res) {
    const payload = await res.json();
    assert.ok(res.ok(), `Unexpected HTTP ${res.status()}`);
    assert.equal(payload.code, 0, 'Unexpected service business code');
    return payload.data;
  }

  await page.goto(url('tianyan'));
  await page.getByRole('textbox', { name: '请输入用户名' }).fill(username);
  await page.locator('input[type=password]').fill(password);
  const [login] = await Promise.all([
    response('POST', '/auth/login'),
    page.getByRole('button', { name: 'login', exact: true }).click(),
  ]);
  await result(login);
  await page.goto(url('tianyan'));
  await page.getByTestId('tianyan-region-open').click();
  for (const code of path) {
    await page.getByTestId(`tianyan-region-${code}`).click();
  }
  const [history] = await Promise.all([
    response('POST', '/image-collection-tasks/getPage'),
    page.getByTestId('tianyan-open-region-collection').click(),
  ]);
  await result(history);
  const route = new URLSearchParams(new URL(page.url()).hash.split('?')[1]);
  assert.deepEqual([...route.keys()].toSorted(), ['regionCode', 'regionVersion']);
  assert.equal(route.get('regionCode'), regionCode);
  assert.equal(route.get('regionVersion'), regionVersion);
  assert.equal(history.request().postDataJSON()?.regionCode, regionCode);
  assert.equal(history.request().postDataJSON()?.regionVersion, regionVersion);
  console.log('PASS Tianyan transfers only region code/version and capture history is scoped');

  const [cameraResponse] = await Promise.all([
    response('GET', `/image-collection-tasks/regions/${regionCode}/cameras`),
    page.getByTestId('image-collection-create').click(),
  ]);
  assert.equal(new URL(cameraResponse.url()).searchParams.get('regionVersion'), regionVersion);
  const candidates = await result(cameraResponse);
  assert.equal(candidates.regionVersion, regionVersion);
  assert.ok(candidates.items.every((item) => item.deviceId !== excludedDevice), 'Out-of-region fixture appeared');
  const camera = candidates.items.find((item) => item.deviceId === expectedDevice && item.channelId === expectedChannel);
  assert.ok(camera, 'Expected enrolled synthetic camera is not eligible');
  const options = page.getByTestId('image-collection-region-camera');
  await options.click();
  const label = `${camera.deviceName || camera.deviceId} / ${camera.channelName || camera.channelId} · ${camera.regionCode}`;
  await page.getByText(label, { exact: true }).filter({ visible: true }).click();
  await page.getByTestId('image-collection-task-name').fill(name);
  console.log('PASS only eligible scoped channels are selectable');

  const drawer = page.getByRole('dialog');
  const submitButton = drawer.getByRole('button', { name: /^\s*新\s*建\s*采\s*集\s*$/ });
  const attempt = response('POST', '/image-collection-tasks')
    .then((item) => ({ item }), (error) => ({ error }));
  let created;
  try {
    await submitButton.click({ timeout: 5_000 });
    console.log('INFO clicked the collection drawer submit action');
    const outcome = await attempt;
    if (outcome.error) throw outcome.error;
    created = outcome.item;
  } catch (error) {
    console.error('Collection submit diagnostics:', JSON.stringify({
      alerts: (await drawer.getByRole('alert').allTextContents()).map((item) => item.trim()),
      browserErrorTypes,
      buttons: (await drawer.getByRole('button').allTextContents()).map((item) => item.trim()),
      namePresent: (await page.getByTestId('image-collection-task-name').inputValue({ timeout: 2_000 }).catch(() => '')) === name,
    }));
    throw error;
  }
  const create = created.request().postDataJSON();
  assert.equal(create.regionCode, regionCode);
  assert.equal(create.regionVersion, regionVersion);
  assert.equal(create.deviceId, expectedDevice);
  assert.equal(create.channelId, expectedChannel);
  assert.ok(created.request().headers()['idempotency-key']);
  const task = await result(created);
  assert.ok(task.taskId);
  const row = page.getByRole('row').filter({ hasText: name });
  await row.waitFor();
  await page.reload();
  await row.waitFor();
  assert.ok((await row.innerText()).includes(regionVersion));
  assert.ok((await row.innerText()).includes(camera.regionCode));
  if (process.env.VOG_E2E_SCREENSHOT) await page.screenshot({ path: process.env.VOG_E2E_SCREENSHOT });
  console.log('PASS browser task creation and persisted regional history after hard reload');
} finally {
  await browser.close();
}
