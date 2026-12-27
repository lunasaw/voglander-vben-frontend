import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { chromium, expect } from '@playwright/test';

import { loadApifox } from './apifox.mjs';
import { currentSource, distHash, prepareBuild } from './page-build.mjs';
import { viewports } from './page-suite.mjs';
import { createBroker, launchOptions } from './pages/runtime.mjs';

const root = fileURLToPath(new URL('../../../../', import.meta.url));
const source = currentSource(root);
const { dist, distSha256 } = prepareBuild(
  root,
  join(root, '.page-reports'),
  source,
);
const snapshot = loadApifox();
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
  const broker = createBroker({
    scenario: { responses: [] },
    dist,
    shared,
    result,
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
          rule = 'auth:info:expired';
          if (late) hold = expiredInfo;
        } else if (!late) expected = refreshed;
        break;
      }
      case '/auth/refresh': {
        rule = revoked ? 'auth:refresh:revoked' : 'preview:468952855';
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
    const { authorization: header } = await request.allHeaders();
    if (
      url.search ||
      n >= 3 ||
      header !== (expected ? `Bearer ${expected}` : undefined)
    ) {
      result.errors.push(`Unexpected credentials or request at ${path}`);
      return route.abort();
    }
    const { status, body } = snapshot.response(rule, request.method(), path);
    calls.push(path);
    if (hold) await hold.promise;
    return route.fulfill({ status, json: body });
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
    // The outgoing page can still flush its debounced preferences on reload.
    // Apply the fixture before the next document reads them, only for this boot.
    const preferenceKey = await page.evaluate(() =>
      Object.keys(localStorage).find((key) => key.endsWith('-preferences')),
    );
    assert.ok(preferenceKey);
    const preference = await page.addInitScript((key) => {
      if (window !== window.top) return;
      const saved = JSON.parse(localStorage.getItem(key));
      saved.value.app.enableRefreshToken = true;
      localStorage.setItem(key, JSON.stringify(saved));
    }, preferenceKey);
    try {
      await page.reload();
    } finally {
      await preference.dispose();
    }
    await account.waitFor();
    const refreshEnabled = await page.evaluate(
      (key) =>
        JSON.parse(localStorage.getItem(key)).value.app.enableRefreshToken,
      preferenceKey,
    );
    assert.equal(refreshEnabled, true);
    await signIn(credentials);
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
      await logout.click();
      await page.getByRole('button', { name: /^确\s*认$/ }).click();
      await received('/auth/logout');
      await signIn(nextCredentials);
      await ready.waitFor();
      await received('/system/menu/permissions', 2);
      const before = calls.length;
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
    } else if (revoked) {
      await received('/auth/logout');
      await expect(account).toBeVisible();
    } else {
      await ready.waitFor();
    }
    assert.equal(count('/auth/refresh'), 1);
    assert.equal(count('/auth/logout'), Number(late || revoked));
    assert.equal(count('/user/info'), late ? 3 : 2 - Number(revoked));
    assert.equal(count('/auth/codes'), late ? 2 : 1);
    assert.equal(
      count('/system/menu/permissions'),
      late ? 2 : Number(!revoked),
    );
    broker.finish();
    assert.deepEqual(result.errors, []);
    console.warn(mode, viewport.width, 'passed');
  } catch (error) {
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
} finally {
  await browser.close();
}
