import assert from 'node:assert/strict';

import { run as offline } from '../pages/vision/VisionOffline/flow.mjs';

export const flow = import.meta.filename;

export function register({ from, getCase, add, original }) {
  const status = '/api/api/v1/synthetic-vision/workspace';
  const workspace = (key) => ({
    ...from(`pair:vision:${key}`, 'GET', status),
    repeat: true,
  });
  const disabled = workspace('workspaceOff');
  assert.equal(disabled.body.data.storage, 'LOCAL');
  if (original.route.id === 'VisionOffline') {
    const list = from(
      'pair:vision:offlineEmpty',
      'GET',
      '/api/api/v1/synthetic-vision/offline',
    );
    add({ ...getCase('disabled'), useOriginalImages: true }, 'disabled', {
      off: disabled,
      list: { ...list, repeat: true },
    });
    const create = from('preview:547581471', 'POST', list.path);
    const found = from('pair:vision:offlineList', 'GET', list.path);
    const { exactRequest } = original.contract.responses.create;
    const [result] = found.body.data;
    assert.match(create.body.data.id, /^[0-9a-f]{32}$/);
    assert.equal(result.id, create.body.data.id);
    assert.equal(result.rows[0].offset, 2);
    add(
      {
        id: 'archive-hit',
        title: '离线检索创建后按列表命中定位录像',
        steps: [
          '使用合成录像的可检索区间',
          '在同一任务读回命中并跳转录像第二秒',
        ],
        responses: ['ws', 'list', 'create', 'ws', 'found', 'clip'],
        snapshots: ['hit', 'offset'],
      },
      'archive',
      {
        ws: workspace('workspace'),
        list: { ...list, repeat: true },
        create: { ...create, exactRequest },
        found: { ...found, after: 'create', repeat: true },
      },
    );
    return;
  }
  const { exactRequest, path, method } = original.contract.responses.toggle;
  const toggle = { ...from('pair:vision:toggle', method, path), exactRequest };
  add(
    {
      id: 'plugin-storage',
      title: '读取 LOCAL 存储，停用合成分析并重查',
      steps: ['启用状态原样显示存储类型', '停用后状态重读且存储类型保持不变'],
      snapshots: ['enabled', 'disabled'],
      responses: ['off', 'ws', 'toggle', 'disabled'],
    },
    'disabled',
    {
      ws: workspace('workspace'),
      toggle,
      disabled: { ...disabled, after: 'toggle' },
    },
  );
}

export async function run(ctx) {
  const { page, scenario: s, step, capture, expect, readFixture, calls } = ctx;
  if (s.id === 'disabled') return offline(ctx);
  if (s.id === 'archive-hit') {
    const button = (name) => page.getByRole('button', { name, exact: true });
    await step(s.steps[0], async () => {
      await expect(
        page.getByText('尚未创建任务', { exact: true }),
      ).toBeVisible();
      await button('使用已有录像时间').click();
      await expect(page.getByLabel('开始时间')).toHaveValue(
        /^2026-01-15T11:30/,
      );
      await expect(page.getByLabel('结束时间')).toHaveValue(
        /^2026-01-15T11:40/,
      );
      expect(readFixture('list')).toHaveLength(0);
    });
    await step(s.steps[1], async () => {
      await button('创建任务').click();
      const result = page.locator('.hit');
      await expect(result).toContainText('南侧大厅');
      await expect(page.locator('.queued')).toHaveCount(1);
      const [record] = readFixture('found');
      expect(record.id).toBe(readFixture('create').id);
      const submitted = calls.find((c) => c.id === 'create').body;
      for (const key of ['role', 'begin', 'end'])
        expect(record[key]).toBe(submitted[key]);
      await capture('hit', result.locator('div').first());
      await button('跳到录像').click();
      const dialog = page.getByRole('dialog');
      await expect(dialog).toContainText('定位到片段 2.00 秒');
      const video = dialog.locator('video');
      await expect
        .poll(() =>
          video.evaluate(
            (v) => v.readyState === 4 && !v.seeking && v.currentTime === 2,
          ),
        )
        .toBe(true);
      await capture('offset', dialog.getByText(/定位到片段 2.00 秒/).first());
      expect(calls.filter((c) => c.method !== 'GET').map((c) => c.id)).toEqual([
        'create',
      ]);
    });
    return;
  }
  const toggle = page.getByRole('switch', { name: '启用分析插件' });
  const panel = page.locator('.ant-descriptions');
  await step(s.steps[0], async () => {
    await expect(toggle).toBeChecked();
    await expect(panel).toContainText('LOCAL');
    expect(readFixture('ws').enabled).toBe(true);
    await capture('enabled', panel);
  });
  await step(s.steps[1], async () => {
    await toggle.click();
    await expect(toggle).not.toBeChecked();
    await expect(panel).toContainText('未启用');
    await expect(panel).toContainText('LOCAL');
    expect(readFixture('disabled').enabled).toBe(false);
    expect(calls.filter((c) => c.method === 'POST').map((c) => c.id)).toEqual([
      'toggle',
    ]);
    await capture('disabled', panel);
  });
}
