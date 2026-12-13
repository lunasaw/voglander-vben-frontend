import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

import { chromium, expect } from '@playwright/test';

import { loadApifox } from './apifox.mjs';
import { currentSource, distHash, prepareBuild } from './page-build.mjs';
import { digest, viewports } from './page-suite.mjs';
import { createBroker, launchOptions } from './pages/runtime.mjs';
import { receipt } from './request-cases.mjs';

const root = fileURLToPath(new URL('../../../../', import.meta.url));
process.umask(0o077);
const paired = process.argv.includes('--paired');
const snapshot = loadApifox();
if (paired)
  assert.equal(
    process.env.VOG_APIFOX_SHA256,
    snapshot.source.sha256,
    'Set VOG_APIFOX_SHA256 for paired sessions',
  );
const source = currentSource(root);
const { dist, distSha256 } = prepareBuild(
  root,
  join(root, '.page-reports'),
  source,
);
const directory = mkdtempSync(join(root, '.page-reports', 'sessions-'));
const report = {
  ...source,
  mode: paired ? 'paired' : 'historical',
  apifox: snapshot.source,
  distSha256,
  results: [],
  status: 'running',
};
const save = () =>
  writeFileSync(join(directory, 'run.json'), JSON.stringify(report, null, 2));
console.warn('Report:', directory);
save();
const read = (path) =>
  JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const shared = read('./pages/shared.json');
const { origin } = shared;
const workspace = (operation) => `bootstrap:Workspace:quick:${operation}`;
const login = workspace('POST /api/auth/login');
const info = workspace('GET /api/user/info');
const codes = workspace('GET /api/auth/codes');
const menus = workspace('GET /api/system/menu/permissions');
const tokenFor = (key) =>
  snapshot.response(key, 'POST', '/auth/login').body.data.accessToken;
const first = tokenFor(login);
const second = tokenFor('page:Login:accepted');
const refreshed = snapshot.response(
  'preview:468952855',
  'POST',
  '/auth/refresh',
).body.data.data;
assert.equal(new Set([first, refreshed, second]).size, 3);
const initial = snapshot.mocks.find((m) => m.id === snapshot.bindings[login]);
const credentials = Object.fromEntries(
  initial.conditions
    .filter((c) => c.location === 'body')
    .map((c) => [c.name, c.value]),
);
const nextCredentials = read('./pages/public/Login/contract.json').responses
  .accepted.exactRequest;

async function exercise(browser, viewport, mode) {
  const context = await browser.newContext({
    viewport,
    serviceWorkers: 'block',
    locale: shared.language,
    timezoneId: shared.timezone,
    reducedMotion: 'reduce',
    colorScheme: 'light',
  });
  const result = { blocked: [], errors: [] };
  const row = {
    mode,
    ...viewport,
    status: 'running',
    trace: [],
    steps: [],
    images: [],
  };
  report.results.push(row);
  const checkpoint = (step) => {
    row.steps.push(step);
    save();
  };
  let delivered = 0;
  const broker = createBroker({
    scenario: { responses: [] },
    dist,
    shared,
    result,
    root,
    globalResponses: {},
  });
  const pendingLogout = Promise.withResolvers();
  const pendingRefresh = Promise.withResolvers();
  const firstInfo = Promise.withResolvers();
  const expiredInfo = Promise.withResolvers();
  const late = mode.startsWith('late');
  const revoked = mode.endsWith('revoked');
  const calls = [];
  const count = (url) => calls.filter((s) => s === url).length;
  const page = await context.newPage();
  page.setDefaultTimeout(15_000);
  page.on('pageerror', () => result.errors.push('Page error'));
  await context.routeWebSocket('**/*', (ws) => {
    result.errors.push('Unexpected socket');
    ws.close();
  });
  await context.route('**/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin || !url.pathname.startsWith('/api/'))
      return broker.handle(route);
    const path = url.pathname.slice(4);
    const n = count(path);
    const signedInAgain = count('/auth/login') === 2;
    let expected = signedInAgain ? second : first;
    let rule;
    let hold;
    switch (path) {
      case '/auth/login': {
        rule = n === 0 ? login : 'page:Login:accepted';
        expected = null;
        break;
      }
      case '/auth/codes': {
        rule = codes;
        break;
      }
      case '/system/menu/permissions': {
        rule = menus;
        if (!late) expected = refreshed;
        break;
      }
      case '/user/info': {
        rule = info;
        if (late && n === 0) hold = firstInfo;
        else if (n === (late ? 1 : 0)) {
          rule = paired ? 'pair:login:expired' : 'auth:info:expired';
          if (late) hold = expiredInfo;
        } else if (!late) expected = refreshed;
        break;
      }
      case '/auth/refresh': {
        const failed = paired ? 'pair:login:revoked' : 'auth:refresh:revoked';
        rule = revoked ? failed : 'preview:468952855';
        if (late) hold = pendingRefresh;
        break;
      }
      case '/auth/logout': {
        rule = 'preview:468952854';
        if (late) hold = pendingLogout;
        break;
      }
      default: {
        result.errors.push('Unknown API');
        return route.abort();
      }
    }
    const headers = await request.allHeaders();
    const { authorization: header } = headers;
    if (
      url.search ||
      n >= 3 ||
      header !== (expected ? `Bearer ${expected}` : undefined)
    ) {
      result.errors.push(`Unexpected credentials or request at ${path}`);
      return route.abort();
    }
    if (
      path === '/auth/login'
        ? !isDeepStrictEqual(
            request.postDataJSON(),
            n === 0 ? credentials : nextCredentials,
          )
        : request.postData() !== null
    ) {
      result.errors.push(`Unexpected request body ${path}`);
      return route.abort();
    }
    const record = snapshot.response(rule, request.method(), path);
    const { status, body } = record;
    const apifox = receipt(
      record,
      request.method(),
      url,
      request.postData() === null ? undefined : request.postDataJSON(),
      headers,
    );
    if (rule.startsWith('pair:login:') && apifox.matchingSteps.length === 0)
      result.errors.push('Unexpected session request variant');
    let owner = 'anonymous';
    if (expected === first) owner = 'first';
    else if (expected === refreshed) owner = 'refreshed';
    else if (expected === second) owner = 'second';
    const event = {
      ...apifox,
      method: request.method(),
      path,
      status,
      code: body.code,
      session: owner,
    };
    row.trace.push(event);
    calls.push(path);
    if (hold) await hold.promise;
    await route.fulfill({ status, json: body });
    event.completed = ++delivered;
    return undefined;
  });
  const account = page.getByPlaceholder('请输入用户名');
  const ready = page.getByText('快捷导航', { exact: true });
  async function signIn(input) {
    await account.fill(input.username);
    await page.locator('input[type=password]').fill(input.password);
    await page.getByRole('button', { name: 'login', exact: true }).click();
  }
  const received = (path, n = 1) =>
    expect.poll(() => count(path), { timeout: 15_000 }).toBe(n);
  try {
    await page.clock.install({ time: new Date(shared.now) });
    await page.goto(`${origin}/#/auth/login`);
    await account.waitFor();
    await page.evaluate(() => {
      const key = Object.keys(localStorage).find((k) =>
        k.endsWith('-preferences'),
      );
      const saved = JSON.parse(localStorage.getItem(key));
      saved.value.app.enableRefreshToken = true;
      localStorage.setItem(key, JSON.stringify(saved));
    });
    await page.reload();
    await signIn(credentials);
    checkpoint('使用第一组契约凭据登录');
    if (late) {
      // One profile request completes the login. The concurrent navigation
      // encounters a 401 only after the workspace becomes operable.
      await received('/user/info');
      await page.clock.install({ time: new Date(shared.now) });
      await page.goto(`${origin}/#/workspace`, { waitUntil: 'commit' });
      await received('/user/info', 2);
      firstInfo.resolve();
      await ready.waitFor();
      await page
        .locator('.ant-notification-notice')
        .first()
        .waitFor({ state: 'hidden' });
      expiredInfo.resolve();
      await received('/auth/refresh');
      const logout = page
        .locator('header button:visible')
        .filter({ has: page.locator('svg.lucide-log-out') });
      await logout.click();
      await page.getByRole('button', { name: /^取\s*消$/ }).click();
      await expect(
        page.getByText('是否退出登录？', { exact: true }),
      ).toBeHidden();
      assert.equal(count('/auth/logout'), 0);
      checkpoint('刷新挂起时取消退出，不发送退出请求');
      await logout.click();
      await page.getByRole('button', { name: /^确\s*认$/ }).click();
      await received('/auth/logout');
      await signIn(nextCredentials);
      await ready.waitFor();
      await received('/system/menu/permissions', 2);
      const before = calls.length;
      checkpoint('确认退出且第二次登录完成，旧刷新与退出仍挂起');
      const done = Promise.all(
        ['/auth/logout', '/auth/refresh'].map((suffix) =>
          page
            .waitForResponse((r) => r.url().endsWith(suffix))
            .then((r) => r.finished()),
        ),
      );
      pendingRefresh.resolve();
      pendingLogout.resolve();
      await done;
      await page.waitForLoadState('networkidle');
      await expect(ready).toBeVisible();
      assert.equal(calls.length, before);
      checkpoint('迟到响应不覆盖新会话，也不重放旧请求');
    } else if (revoked) {
      await received('/auth/logout');
      await expect(account).toBeVisible();
      checkpoint('已撤销刷新触发退出并返回登录页');
    } else {
      await ready.waitFor();
      checkpoint('更新令牌后重试身份请求并进入工作台');
    }
    assert.equal(count('/auth/refresh'), 1);
    assert.equal(count('/auth/logout'), Number(late || revoked));
    assert.equal(count('/user/info'), late ? 3 : 2 - Number(revoked));
    assert.equal(count('/auth/codes'), late ? 2 : 1);
    assert.equal(
      count('/system/menu/permissions'),
      late ? 2 : Number(!revoked),
    );
    assert.deepEqual(result.errors, []);
    assert.equal(count('/auth/login'), late ? 2 : 1);
    await expect.poll(() => delivered).toBe(calls.length);
    const expired = row.trace.find((e) => e.status === 401);
    const refresh = row.trace.find((e) => e.path === '/auth/refresh');
    assert.ok(expired?.path === '/user/info' && expired.code === 600_104);
    assert.equal(refresh.code, revoked ? 500 : 0);
    assert.ok(refresh.completed > expired.completed);
    if (late) {
      const signInAgain = row.trace.findLast((e) => e.path === '/auth/login');
      assert.ok(refresh.completed > signInAgain.completed);
      assert.ok(
        row.trace.find((e) => e.path === '/auth/logout').completed >
          signInAgain.completed,
      );
    }
    checkpoint('核对请求体、凭据归属、刷新与退出次数及响应顺序');
    if (paired) {
      const state = revoked && !late ? 'signed-out' : 'signed-in';
      const target = state === 'signed-out' ? account : ready;
      await expect(target).toBeVisible();
      await page
        .locator('.ant-notification-notice,.ant-message-notice')
        .first()
        .waitFor({ state: 'hidden' });
      // The workspace can paint labels before its offline icon requests
      // finish. Keep the broker active until static assets have settled.
      await page.waitForLoadState('networkidle');
      await page.evaluate(() => document.fonts.ready);
      await page.mouse.move(0, 0);
      const options = { animations: 'disabled', caret: 'hide' };
      const name = `${mode}-${viewport.width}x${viewport.height}`;
      const actual = `${name}-target.png`;
      const full = `${name}.png`;
      const targetSha256 = digest(
        await target.screenshot({ ...options, path: join(directory, actual) }),
      );
      const fullSha256 = digest(
        await page.screenshot({ ...options, path: join(directory, full) }),
      );
      const reference = `session-${state}-${viewport.width}x${
        viewport.height
      }.png`;
      const file = new URL(`paired/snapshots/${reference}`, import.meta.url);
      const expectedSha256 = existsSync(file)
        ? digest(readFileSync(file))
        : null;
      const matched = fullSha256 === expectedSha256;
      row.images.push({
        actual,
        full,
        targetSha256,
        fullSha256,
        reference,
        expectedSha256,
        matched,
      });
      if (!matched) process.exitCode = 1;
    }
    await broker.drain();
    broker.finish();
    assert.deepEqual(result.errors, []);
    row.status = row.images.every((image) => image.matched)
      ? 'passed'
      : 'visual-failed';
    save();
    console.warn(mode, viewport.width, row.status);
  } catch (error) {
    row.status = 'failed';
    save();
    console.warn({ mode, calls, errors: result.errors });
    throw error;
  } finally {
    for (const hold of [pendingLogout, pendingRefresh, firstInfo, expiredInfo])
      hold.resolve();
    await context.close();
  }
}

console.warn(source.head, snapshot.source.sha256, distSha256);
const browser = await chromium.launch(launchOptions);
try {
  for (const mode of ['success', 'revoked', 'late-success', 'late-revoked']) {
    for (const viewport of viewports) await exercise(browser, viewport, mode);
  }
  assert.equal(distHash(dist), distSha256);
  assert.deepEqual(currentSource(root), source);
  report.status = report.results.every((row) => row.status === 'passed')
    ? 'passed'
    : 'failed';
} finally {
  await browser.close();
  if (report.status === 'running') report.status = 'incomplete';
  save();
}
