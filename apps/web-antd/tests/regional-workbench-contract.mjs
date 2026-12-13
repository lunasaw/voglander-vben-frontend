import assert from 'node:assert/strict';
import { log } from 'node:console';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import process from 'node:process';

import { chromium } from 'playwright';

import { legacyReplay, origin } from './e2e/legacy-apifox.mjs';

const replay = legacyReplay(import.meta.url);
const password = 'fixture-only';
const output =
  process.env.VOG_SMOKE_OUTPUT ?? 'test-results/regional-workbench-contract';
assert.ok(process.env.DIST, 'Set DIST to built web-antd/dist');
await mkdir(output, { recursive: true });

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_EXECUTABLE || undefined,
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
});
const page = await browser.newPage({
  serviceWorkers: 'block',
  viewport: { width: 1440, height: 1040 },
  locale: 'zh-CN',
});
let readOnly = true;
let writes = 0;
try {
  await replay.install(page, (path, req, auth) => {
    if (auth)
      return `bootstrap:RegionalMediaWorkbench:policy:${req.method()} /api${path}`;
    assert.ok(path.startsWith('/api/v1/media-orchestration/'));
    const action = path.split('/').at(-1);
    switch (action) {
      case 'status': {
        if (readOnly) return 'readonly';
        return writes === 2 ? 'running' : 'editable';
      }
      case 'topology': {
        assert.ok(
          !readOnly,
          'Read-only deployment must never fetch the policy editor or write',
        );
        if (req.method() === 'GET')
          return ['initial', 'latest-tags', 'saved'][writes];
        assert.equal(req.method(), 'PUT');
        const body = req.postDataJSON();
        assert.equal(body.revision, 14 + writes);
        writes++;
        if (writes === 1) return 'conflict';
        assert.deepEqual(body.fallbacks.east, ['west', 'south']);
        assert.equal(body.dispatchEnabled, true);
        return 'save';
      }
      case 'plan': {
        assert.equal(req.method(), 'GET');
        return 'plan';
      }
      case 'allocations': {
        return 'allocations';
      }
      case 'audit': {
        return 'audit';
      }
      case 'node-options': {
        return 'page:RegionalMediaWorkbench:options';
      }
      default: {
        throw new Error(`Unexpected orchestration call: ${action}`);
      }
    }
  });
  await page.goto(origin);
  await page.getByRole('textbox', { name: '请输入用户名' }).fill('admin');
  await page.locator('input[type=password]').fill(password);
  const response = page.waitForResponse((r) =>
    r.url().endsWith('/api/auth/login'),
  );
  await page.getByRole('button', { name: 'login', exact: true }).click();
  const loginReply = await response;
  const loginJson = await loginReply.json();
  assert.equal(loginJson.code, 0);
  await page.waitForURL((url) => !url.hash.startsWith('#/auth/'));
  const visit = async () => {
    await page.goto('about:blank');
    await page.goto(`${origin}/#/media-orchestration`);
  };
  const plan = async () => {
    await page
      .getByRole('textbox', { name: '已纳管设备 ID' })
      .fill('camera-east');
    await page.getByRole('button', { name: '计算路由' }).click();
    await page.getByText('按策略切换至备用区域', { exact: true }).waitFor();
    await page.getByText('节点当前不可接入', { exact: true }).waitFor();
  };
  await visit();
  await page.getByText('当前部署仅支持只读预演', { exact: false }).waitFor();
  assert.equal(
    await page.getByRole('button', { name: '策略与拓扑' }).count(),
    0,
  );
  await plan();
  assert.equal(writes, 0);
  await page.screenshot({ path: join(output, 'read-only-preview.png') });

  readOnly = false;
  await visit();
  await page.getByRole('button', { name: '策略与拓扑' }).click();
  await page.getByRole('switch', { name: '启用区域调度' }).click();
  assert.equal(writes, 0, 'editor toggle changes a draft only');
  await page.getByRole('button', { name: '保存策略', exact: true }).click();
  await page.getByRole('button', { name: '确认保存' }).click();
  await page.getByText('此处草稿仍保留', { exact: false }).waitFor();
  assert.ok(
    await page
      .getByRole('button', { name: '保存策略', exact: true })
      .isDisabled(),
  );
  await page.screenshot({ path: join(output, 'conflict.png') });
  await page.getByRole('button', { name: '载入最新策略' }).click();
  await page.getByRole('button', { name: '载入最新', exact: true }).click();
  await page.getByText('草稿基于修订 15').waitFor();
  await page.getByRole('switch', { name: '启用区域调度' }).click();
  await page
    .getByRole('combobox', { name: '添加备用区域标签' })
    .selectOption('south');
  await page.getByRole('button', { name: '保存策略', exact: true }).click();
  await page.getByRole('button', { name: '确认保存' }).click();
  await page.getByText('策略已保存，修订 16。').waitFor();
  await page.getByText('调度运行中', { exact: true }).waitFor();
  await page.screenshot({ path: join(output, 'policy.png') });

  await page.getByRole('button', { name: '会话与审计' }).click();
  await page.getByText('会话绑定 ID：allocated-lease-fixture').waitFor();
  await page.getByText('媒体会话 ID：media-session-fixture').waitFor();
  await page.getByText('操作者：fixture-operator').waitFor();
  await page.screenshot({ path: join(output, 'runtime.png') });
  await page.setViewportSize({ width: 412, height: 900 });
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  );
  assert.equal(writes, 2);
  replay.verify();
  log(
    'PASS (fixture): read-only plan, active policy revision, stale conflict, topology, bindings/audit, 412px viewport.',
  );
} finally {
  await browser.close();
}
