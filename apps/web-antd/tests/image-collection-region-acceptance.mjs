// Real browser + paired services. Run only against an isolated synthetic
// instance. Existing fixture bindings are required; one task is created.
// VOG_E2E_OFFLINE_LOOKUP=1 exercises both shared code selectors and the
// creation-snapshot history filter. VOG_E2E_SCHEDULED=1 keeps a fixture
// camera from being contacted now by starting a day in the future.
// Optional VOG_E2E_EXPECT_REGION_SNAPSHOT_PATH=province,city,district
// asserts the server returned the exact stored ancestry for the task.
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
assert.equal(
  process.env.VOG_E2E_SYNTHETIC,
  '1',
  'Explicitly confirm synthetic data',
);
const password = (
  await readFile(required('VOG_E2E_PASSWORD_FILE'), 'utf8')
).trim();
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

const offlineLookup = process.env.VOG_E2E_OFFLINE_LOOKUP === '1';
const scheduled = process.env.VOG_E2E_SCHEDULED === '1';
const expectedSnapshotPath =
  process.env.VOG_E2E_EXPECT_REGION_SNAPSHOT_PATH?.split(',');

const browser = await chromium.launch({
  ...(process.env.VOG_E2E_CHROMIUM
    ? { executablePath: process.env.VOG_E2E_CHROMIUM }
    : {}),
});
try {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 960 },
  });
  page.setDefaultTimeout(15_000);
  const browserErrorTypes = [];
  page.on('pageerror', (error) => browserErrorTypes.push(error.name));
  const response = (method, pathEnd) =>
    page.waitForResponse(
      (item) =>
        new URL(item.url()).pathname.endsWith(pathEnd) &&
        item.request().method() === method,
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
  async function searchCanonicalCode(scope, pathEnd) {
    await scope
      .getByRole('searchbox', { name: '搜索全部行政区' })
      .fill(regionCode);
    const [lookup] = await Promise.all([
      response('GET', pathEnd),
      scope.getByRole('button', { name: '查找', exact: true }).click(),
    ]);
    const query = new URL(lookup.url()).searchParams;
    assert.equal(query.get('source'), 'offline');
    assert.equal(query.get('q'), regionCode);
    assert.equal(query.get('regionVersion'), regionVersion);
    assert.equal(query.has('key'), false);
    const body = await result(lookup);
    assert.equal(body.providerStatus, 'NOT_REQUESTED');
    assert.equal(body.regionVersion, regionVersion);
    assert.ok(body.items.some((item) => item.code === regionCode));
    await scope.getByTestId(`region-catalog-result-${regionCode}`).click();
  }

  await page.getByTestId('tianyan-region-open').click();
  if (offlineLookup) {
    await searchCanonicalCode(
      page.getByRole('region', { name: '行政区域筛选' }),
      '/tianyan/v1/regions/lookup',
    );
  } else {
    for (const code of path) {
      await page.getByTestId(`tianyan-region-${code}`).click();
    }
  }
  const [history] = await Promise.all([
    response('POST', '/image-collection-tasks/getPage'),
    page.getByTestId('tianyan-open-region-collection').click(),
  ]);
  await result(history);
  const route = new URLSearchParams(new URL(page.url()).hash.split('?')[1]);
  assert.deepEqual([...route.keys()].toSorted(), [
    'regionCode',
    'regionVersion',
  ]);
  assert.equal(route.get('regionCode'), regionCode);
  assert.equal(route.get('regionVersion'), regionVersion);
  assert.equal(history.request().postDataJSON()?.regionCode, regionCode);
  assert.equal(history.request().postDataJSON()?.regionVersion, regionVersion);
  console.log(
    'PASS Tianyan transfers only region code/version and capture history is scoped',
  );

  if (offlineLookup) {
    const historyPicker = page
      .getByTestId('image-region-control')
      .filter({ visible: true });
    await historyPicker.getByTestId('image-region-open').click();
    await historyPicker.getByTestId('shared-region-catalog-picker').waitFor();
    for (const code of path) {
      await historyPicker.getByTestId(`image-region-${code}`).click();
    }
    const [scopeChange] = await Promise.all([
      response('POST', '/image-collection-tasks/getPage'),
      historyPicker.getByTestId('image-region-apply').click(),
    ]);
    assert.equal(scopeChange.request().postDataJSON()?.regionCode, regionCode);
    assert.equal(
      scopeChange.request().postDataJSON()?.regionVersion,
      regionVersion,
    );
    await result(scopeChange);
    await historyPicker
      .getByTestId('shared-region-catalog-picker')
      .waitFor({ state: 'hidden' });
  }

  const [cameraResponse] = await Promise.all([
    response('GET', `/image-collection-tasks/regions/${regionCode}/cameras`),
    page.getByTestId('image-collection-create').click(),
  ]);
  assert.equal(
    new URL(cameraResponse.url()).searchParams.get('regionVersion'),
    regionVersion,
  );
  const candidates = await result(cameraResponse);
  assert.equal(candidates.regionVersion, regionVersion);
  assert.ok(
    candidates.items.every((item) => item.deviceId !== excludedDevice),
    'Out-of-region fixture appeared',
  );
  const camera = candidates.items.find(
    (item) =>
      item.deviceId === expectedDevice && item.channelId === expectedChannel,
  );
  assert.ok(camera, 'Expected enrolled synthetic camera is not eligible');
  if (offlineLookup) {
    const drawer = page.getByRole('dialog');
    await drawer.getByTestId('image-region-open').click();
    await drawer.getByTestId('shared-region-catalog-picker').waitFor();
    await searchCanonicalCode(drawer, '/image-collection-tasks/regions/lookup');
    const [updatedCandidates] = await Promise.all([
      response('GET', `/image-collection-tasks/regions/${regionCode}/cameras`),
      drawer.getByTestId('image-region-apply').click(),
    ]);
    await result(updatedCandidates);
    await drawer
      .getByTestId('shared-region-catalog-picker')
      .waitFor({ state: 'hidden' });
    console.log(
      'PASS both page entry points search the same canonical code/version offline',
    );
  }
  const options = page.getByTestId('image-collection-region-camera');
  await options.click();
  const label = `${camera.deviceName || camera.deviceId} / ${camera.channelName || camera.channelId} · ${camera.regionCode}`;
  await page
    .getByText(label, { exact: true })
    .filter({ visible: true })
    .click();
  await page.getByTestId('image-collection-task-name').fill(name);
  console.log('PASS only eligible scoped channels are selectable');

  const drawer = page.getByRole('dialog');
  if (scheduled) {
    await drawer.getByText('定时', { exact: true }).click();
    const range = drawer.locator('.ant-picker-range');
    const dateAt = (days) =>
      new Date(Date.now() + days * 24 * 60 * 60 * 1000)
        .toISOString()
        .slice(0, 10);
    const [start, end] = await range.getByRole('textbox').all();
    assert.ok(start && end, 'Schedule range requires two visible inputs');
    for (const [field, date] of [
      [start, dateAt(1)],
      [end, dateAt(2)],
    ]) {
      await field.click();
      const popup = page.locator('.ant-picker-dropdown:visible');
      await popup.locator(`.ant-picker-cell-in-view[title="${date}"]`).click();
      await popup.getByRole('button', { name: /^\s*确\s*定\s*$/ }).click();
    }
    await drawer.getByRole('spinbutton').fill('3600');
  }
  const submitButton = drawer.getByRole('button', {
    name: /^\s*新\s*建\s*采\s*集\s*$/,
  });
  const attempt = response('POST', '/image-collection-tasks').then(
    (item) => ({ item }),
    (error) => ({ error }),
  );
  let created;
  try {
    await submitButton.click({ timeout: 5_000 });
    console.log('INFO clicked the collection drawer submit action');
    const outcome = await attempt;
    if (outcome.error) throw outcome.error;
    created = outcome.item;
  } catch (error) {
    console.error(
      'Collection submit diagnostics:',
      JSON.stringify({
        alerts: (await drawer.getByRole('alert').allTextContents()).map(
          (item) => item.trim(),
        ),
        browserErrorTypes,
        buttons: (await drawer.getByRole('button').allTextContents()).map(
          (item) => item.trim(),
        ),
        namePresent:
          (await page
            .getByTestId('image-collection-task-name')
            .inputValue({ timeout: 2_000 })
            .catch(() => '')) === name,
      }),
    );
    throw error;
  }
  const create = created.request().postDataJSON();
  assert.equal(create.regionCode, regionCode);
  assert.equal(create.regionVersion, regionVersion);
  assert.equal(create.deviceId, expectedDevice);
  assert.equal(create.channelId, expectedChannel);
  if (scheduled) {
    assert.equal(create.collectionMode, 'SCHEDULED');
    assert.equal(create.intervalSeconds, 3600);
    assert.ok(create.scheduleStartTime > Date.now() + 60 * 60 * 1_000);
  }
  assert.ok(created.request().headers()['idempotency-key']);
  const task = await result(created);
  assert.ok(task.taskId);
  const row = page.getByRole('row').filter({ hasText: name });
  await row.waitFor();
  await page.reload();
  await row.waitFor();
  assert.ok((await row.innerText()).includes(regionVersion));
  assert.ok((await row.innerText()).includes(camera.regionCode));
  if (offlineLookup) {
    const [filtered] = await Promise.all([
      response('POST', '/image-collection-tasks/getPage'),
      row
        .getByRole('button', { name: '按创建时区划筛选', exact: true })
        .click(),
    ]);
    const filter = filtered.request().postDataJSON();
    assert.equal(filter.regionCode, camera.regionCode);
    assert.equal(filter.regionVersion, regionVersion);
    const historyPage = await result(filtered);
    if (expectedSnapshotPath) {
      const snapshot = historyPage.items.find(
        (item) => item.taskId === task.taskId,
      );
      assert.deepEqual(
        snapshot.regionPath.map(({ code }) => code),
        expectedSnapshotPath,
      );
      assert.ok(snapshot.regionLabel);
    }
    console.log('PASS history uses the row creation-time code and version');
  }
  if (process.env.VOG_E2E_SCREENSHOT)
    await page.screenshot({ path: process.env.VOG_E2E_SCREENSHOT });
  console.log(
    'PASS browser task creation and persisted regional history after hard reload',
  );
} finally {
  await browser.close();
}
