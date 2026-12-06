import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';

// An HTTP-contract/UI fixture, not real dispatch acceptance. Only the isolated
// auth and admin menu shell is real. No orchestration request reaches a server.
const base = new URL(process.env.VOG_BASE_URL ?? 'http://127.0.0.1:8080');
const password = process.env.VOG_ADMIN_PASSWORD;
const output = process.env.VOG_SMOKE_OUTPUT ?? 'test-results/regional-workbench-contract';
assert(password && ['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname));
await mkdir(output, { recursive: true });

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_EXECUTABLE || undefined,
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 1040 }, locale: 'zh-CN' });
const topology = {
  revision: 14,
  dispatchEnabled: false,
  deviceRegions: { 'camera-east': 'east' },
  fallbacks: { east: ['west'] },
  nodes: {
    'node-east': { region: 'east', capacity: 10, draining: false, operations: ['GB_RECEIVE'] },
    'node-west': { region: 'west', capacity: 20, draining: false, operations: ['GB_RECEIVE', 'GB_SEND'] },
  },
};
let readOnly = true;
let writes = 0;
const reply = (route, data, code = 0, status = 200) =>
  route.fulfill({ status, json: { code, data, msg: code ? 'simulated contract conflict' : 'ok' } });
const regionRoute = {
  path: '/media-orchestration', name: 'RegionalContractFixture', component: '/media/orchestration/index',
  meta: { title: '集群编排', icon: 'mdi:lan-connect', order: 9989 },
};

try {
  await page.route('**/system/menu/permissions', async (route) => {
    const reply = await route.fetch();
    const body = await reply.json();
    assert(Array.isArray(body.data));
    if (!body.data.some(row => row.path === regionRoute.path)) body.data.push(regionRoute);
    await route.fulfill({ response: reply, json: body });
  });
  await page.route('**/api/v1/media-orchestration/**', async (route) => {
    const req = route.request();
    const action = new URL(req.url()).pathname.split('/').at(-1);
    switch (action) {
      case 'status': return reply(route, { enabled: true, readOnly, dispatchEnabled: topology.dispatchEnabled });
      case 'topology': {
        if (readOnly) throw new Error('Read-only deployment must never fetch the policy editor or write');
        if (req.method() === 'GET') return reply(route, topology);
        assert.equal(req.method(), 'PUT');
        const body = req.postDataJSON();
        assert.equal(body.revision, topology.revision);
        writes++;
        if (writes === 1) {
          topology.revision = 15; // a second administrator saves before this browser
          return reply(route, undefined, 409, 409);
        }
        assert.deepEqual(body.fallbacks.east, ['west', 'south']);
        assert.equal(body.dispatchEnabled, true);
        Object.assign(topology, { ...body, revision: body.revision + 1 });
        return reply(route, topology);
      }
      case 'plan': {
        assert.equal(req.method(), 'GET');
        return reply(route, {
          deviceId: 'camera-east', homeRegion: 'east', readOnly: true, required: ['GB_RECEIVE'],
          candidates: [
            { id: 'node-east', region: 'east', health: 'DRAINING', active: 1, capacity: 10 },
            { id: 'node-west', region: 'west', health: 'READY', active: 1, capacity: 20 },
          ],
          decision: { nodeId: 'node-west', region: 'west', reason: 'POLICY_FALLBACK',
            exclusions: [{ nodeId: 'node-east', reason: 'NOT_READY' }] },
        });
      }
      case 'allocations': return reply(route, [{
        leaseId: 'allocated-lease-fixture', sessionId: 'media-session-fixture', deviceId: 'camera-east',
        nodeId: 'node-west', region: 'west', operation: 'GB_RECEIVE', reason: 'POLICY_FALLBACK', createdAt: Date.now(),
      }]);
      case 'audit': return reply(route, [{
        revision: topology.revision, changedAt: Date.now(), operator: 'fixture-operator',
        summary: '启用区域调度；更新 east 的备用顺序',
      }]);
      default: throw new Error('Unexpected orchestration call: ' + action);
    }
  });
  await page.goto(base.origin);
  await page.getByRole('textbox', { name: '请输入用户名' }).fill('admin');
  await page.locator('input[type=password]').fill(password);
  const response = page.waitForResponse(r => r.url().endsWith('/api/auth/login'));
  await page.getByRole('button', { name: 'login', exact: true }).click();
  assert.equal((await (await response).json()).code, 0);
  await page.waitForURL(url => !url.hash.startsWith('#/auth/'));
  const visit = async () => {
    await page.goto('about:blank');
    await page.goto(base.origin + '/#/media-orchestration');
  };
  const plan = async () => {
    await page.getByRole('textbox', { name: '已纳管设备 ID' }).fill('camera-east');
    await page.getByRole('button', { name: '计算路由' }).click();
    await page.getByText('按策略切换至备用区域', { exact: true }).waitFor();
    await page.getByText('节点当前不可接入', { exact: true }).waitFor();
  };
  await visit();
  await page.getByText('当前部署仅支持只读预演', { exact: false }).waitFor();
  assert.equal(await page.getByRole('button', { name: '策略与拓扑' }).count(), 0);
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
  assert(await page.getByRole('button', { name: '保存策略', exact: true }).isDisabled());
  await page.screenshot({ path: join(output, 'conflict.png') });
  await page.getByRole('button', { name: '载入最新策略' }).click();
  await page.getByRole('button', { name: '载入最新', exact: true }).click();
  await page.getByText('草稿基于修订 15').waitFor();
  await page.getByRole('switch', { name: '启用区域调度' }).click();
  await page.getByRole('textbox', { name: '按优先级填写备用区域' }).fill('west, south');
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
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  assert.equal(writes, 2);
  console.log('PASS (fixture): read-only plan, active policy revision, stale conflict, topology, bindings/audit, 412px viewport.');
} finally {
  await browser.close();
}
