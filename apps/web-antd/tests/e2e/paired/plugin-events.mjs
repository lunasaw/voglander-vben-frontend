import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { chromium, expect } from '@playwright/test';

import { loadApifox } from '../apifox.mjs';
import { buildFixture } from '../components/bundle.mjs';
import { currentSource } from '../page-build.mjs';
import { digest, viewports } from '../page-suite.mjs';
import { launchOptions } from '../pages/runtime.mjs';
import { receipt } from '../request-cases.mjs';
import { fromApifox } from './bindings.mjs';

process.umask(0o077);
process.env.NODE_ENV ??= 'production';
const path = (relative) => fileURLToPath(new URL(relative, import.meta.url));
const root = path('../../../../../');
const source = currentSource(root);
const snapshot = loadApifox();
assert.equal(
  process.env.VOG_APIFOX_SHA256,
  snapshot.source.sha256,
  'Set VOG_APIFOX_SHA256 for plugin events',
);
const shared = JSON.parse(readFileSync(path('../pages/shared.json'), 'utf8'));
const { origin } = shared;
assert.equal(new URL(origin).hostname, '127.0.0.1');
const first = snapshot.response('page:Login:accepted', 'POST', '/auth/login');
const token = first.body.data.accessToken;
const api = '/api/api/v1/vision/plugins/tasks/';
const grantId = snapshot.bindings['pair:plugin:grant'];
const sample = snapshot.mocks.find((m) => m.id === grantId);
const { taskId } = JSON.parse(sample.response.bodyData);
assert.match(taskId, /^[\w-]+$/);
assert.ok(!taskId.startsWith('vplan_'));
const base = `${api + taskId}/events`;
const read = (name, target) =>
  fromApifox(snapshot, `pair:plugin:${name}`, 'GET', target);
const events = read('events', base);
const [event] = events.body.events;
assert.equal(typeof event.cursor, 'string');
assert.ok(BigInt(event.cursor) > BigInt(Number.MAX_SAFE_INTEGER));
const grant = read('grant', `${base}/${event.cursor}/evidence`);
assert.equal(grant.body.eventId, event.eventId);
assert.equal(grant.body.eventCursor, event.cursor);
assert.equal(
  grant.body.recordingStartMs + grant.body.offsetMs,
  event.acceptedAtMs,
);
const cases = new Map([
  ['available', read('available', `${base}/evidence-capability`)],
  ['clip', read('clip', `/api${grant.body.mediaPath}`)],
  ['events', events],
  ['grant', grant],
  ['stream', read('streamIdle', `${base}/stream`)],
]);
const bundle = await buildFixture({
  entry: path('./plugin-entry.mjs'),
  context: path('./plugin-context.mjs'),
});
const assets = new Map([
  [
    '/',
    [
      'text/html; charset=utf-8',
      '<!doctype html><html lang="zh-CN"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"><div id="app"></div><script type="module" src="/fixture.js"></script></html>',
    ],
  ],
  ['/fixture.css', ['text/css', bundle.css]],
  ['/fixture.js', ['text/javascript', bundle.js]],
]);
const reports = join(root, '.component-reports');
mkdirSync(reports, { recursive: true });
const dir = mkdtempSync(join(reports, 'events-'));
const report = {
  ...source,
  mode: 'plugin-events',
  apifox: snapshot.source,
  results: [],
  status: 'running',
};
const save = () =>
  writeFileSync(join(dir, 'run.json'), JSON.stringify(report, null, 2));
console.warn('Report:', dir);
save();
async function replay(browser, viewport) {
  const context = await browser.newContext({
    viewport,
    locale: shared.language,
    timezoneId: shared.timezone,
    colorScheme: 'light',
    serviceWorkers: 'block',
    reducedMotion: 'reduce',
  });
  const row = {
    ...viewport,
    steps: [],
    trace: [],
    images: [],
    errors: [],
    status: 'running',
  };
  report.results.push(row);
  const page = await context.newPage();
  page.setDefaultTimeout(12_000);
  page.on('pageerror', () => row.errors.push('Page error'));
  await context.routeWebSocket('**/*', (ws) => {
    row.errors.push('Unexpected socket');
    ws.close();
  });
  await context.route('**/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    try {
      assert.equal(url.origin, origin);
      assert.equal(request.method(), 'GET');
      const asset = assets.get(url.pathname);
      if (asset) {
        await route.fulfill({ contentType: asset[0], body: asset[1] });
        return;
      }
      const [id, response] =
        [...cases].find(([, c]) => c.path === url.pathname) ?? [];
      assert.ok(response);
      const headers = await request.allHeaders();
      assert.ok(headers.authorization === `Bearer ${token}`);
      assert.equal(request.postData(), null);
      const expected =
        { events: ['after', 'limit'], stream: ['limit'] }[id] ?? [];
      assert.deepEqual([...url.searchParams.keys()].toSorted(), expected);
      if (expected.includes('limit'))
        assert.equal(url.searchParams.get('limit'), '100');
      if (id === 'events') assert.equal(url.searchParams.get('after'), '0');
      if (id === 'stream') {
        assert.equal(headers.accept, 'text/event-stream');
        assert.equal(headers['last-event-id'], event.cursor);
      }
      if (id === 'clip') assert.equal(headers.range, undefined);
      let payload;
      if (response.base64)
        payload = { body: Buffer.from(response.base64, 'base64') };
      else if (response.text) payload = { body: response.text };
      else payload = { json: response.body };
      await route.fulfill({
        status: response.status,
        contentType: response.contentType,
        ...payload,
      });
      const entry = receipt(
        response,
        request.method(),
        url,
        undefined,
        headers,
      );
      assert.ok(
        entry.requestCaseIds.length,
        `Missing plugin request case ${id}`,
      );
      row.trace.push({ id, ...entry });
    } catch {
      row.errors.push('Unexpected request or response');
      await route.abort().catch(() => {});
    }
  });
  async function capture(name, locator) {
    await page.mouse.move(0, 0);
    const options = { animations: 'disabled', caret: 'hide' };
    const file = `plugin-event-${name}-${viewport.width}x${
      viewport.height
    }.png`;
    const full = `viewport-${file}`;
    const actualSha256 = digest(
      await locator.screenshot({ ...options, path: join(dir, file) }),
    );
    const viewportSha256 = digest(
      await page.screenshot({ ...options, path: join(dir, full) }),
    );
    const reference = path(`snapshots/${file}`);
    const expectedSha256 = existsSync(reference)
      ? digest(readFileSync(reference))
      : null;
    row.images.push({
      file,
      full,
      viewportSha256,
      actualSha256,
      expectedSha256,
      matched: actualSha256 === expectedSha256,
    });
  }
  try {
    await page.clock.setFixedTime(new Date(shared.now));
    await page.addInitScript(
      ({ taskId, token }) => {
        window.fixtureTask = taskId;
        window.fixtureSession = token;
      },
      { taskId, token },
    );
    await page.goto(origin);
    const list = page.getByRole('region', { name: '命中事件列表' });
    const hit = list.getByRole('button', {
      name: event.detectionType,
      exact: true,
    });
    await expect(hit).toBeEnabled();
    await expect
      .poll(() => row.trace.some((item) => item.id === 'stream'))
      .toBe(true);
    await expect(list.getByRole('listitem')).toHaveCount(1);
    await expect(list.locator('time')).toHaveAttribute(
      'datetime',
      new Date(event.acceptedAtMs).toISOString(),
    );
    await expect(
      page.getByRole('region', { name: '命中事件回看' }),
    ).toHaveCount(0);
    await capture('event', list.getByRole('listitem'));
    row.steps.push(
      '事件流按列表的高精度游标续订，空闲帧不增加记录，选择前不取授权',
    );
    const sequence = () => [...new Set(row.trace.map((c) => c.id))];
    assert.deepEqual(sequence(), ['events', 'stream']);
    await hit.click();
    const replay = page.getByRole('region', { name: '命中事件回看' });
    const seek = replay.getByRole('button', { name: '跳到命中帧' });
    await expect(seek).toBeEnabled();
    assert.deepEqual(sequence(), ['events', 'stream', 'available', 'grant']);
    row.steps.push('单击事件后按任务和高精度游标读取回放能力与定位授权');
    await seek.click();
    const state = replay.getByRole('status');
    await expect(state).toHaveText('已定位到命中帧，录像已暂停。');
    const video = replay.locator('video');
    await expect(video).toBeVisible();
    const playback = await video.evaluate((v) => ({
      duration: v.duration,
      position: v.currentTime,
      paused: v.paused,
      ready: v.readyState >= 2 && !v.seeking,
    }));
    assert.ok(playback.ready && playback.paused);
    assert.equal(playback.position * 1000, grant.body.offsetMs);
    assert.equal(playback.duration * 1000, grant.body.durationMs);
    row.playback = playback;
    await capture('position', state);
    row.steps.push('点击定位后才取授权 MP4，在目标帧暂停');
    assert.deepEqual(sequence(), [
      'events',
      'stream',
      'available',
      'grant',
      'clip',
    ]);
    assert.deepEqual(
      row.trace.filter((c) => c.id !== 'stream').map((c) => c.id),
      ['events', 'available', 'grant', 'clip'],
    );
    assert.deepEqual(row.errors, []);
    row.status = row.images.every((i) => i.matched)
      ? 'passed'
      : 'visual-failed';
  } catch (error) {
    row.status = 'failed';
    await page
      .screenshot({ path: join(dir, `failure-${viewport.width}.png`) })
      .catch(() => {});
    throw error;
  } finally {
    await context.close();
    save();
  }
}
const browser = await chromium.launch(launchOptions);
try {
  for (const viewport of viewports) await replay(browser, viewport);
  assert.deepEqual(currentSource(root), source);
  report.status = report.results.every((r) => r.status === 'passed')
    ? 'passed'
    : 'failed';
  if (report.status !== 'passed') process.exitCode = 1;
} finally {
  await browser.close();
  if (report.status === 'running') report.status = 'incomplete';
  save();
}
