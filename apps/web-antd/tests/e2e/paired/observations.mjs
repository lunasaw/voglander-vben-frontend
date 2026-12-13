import assert from 'node:assert/strict';

import { controls } from '../pages/vision/helper.mjs';

const api = '/api/api/v1/synthetic-vision';

export function register({ add, from }) {
  const bind = (id, path, status = 200) =>
    from(
      `pair:vision:${id}`,
      'GET',
      api + path,
      status,
      status === 200 ? 0 : status,
    );
  const rows = bind('observedList', '/tasks');
  const [task] = rows.body.data.items;
  const path = `/tasks/${task.id}`;
  const detail = bind('observedDetail', path);
  assert.deepEqual(detail.body.data, task);
  assert.match(task.id, /^btask_[0-9a-f]{32}$/);
  assert.match(task.lastExecutionId, /^bexec_[0-9a-f]{32}$/);
  const page = bind('recent', `${path}/event-page`);
  const older = bind('older', `${path}/event-page`);
  const full = bind('fullPage', `${path}/event-page`);
  const events = bind('events', `${path}/events`);
  const recent = page.body.data.items[0];
  const prior = older.body.data.items[0];
  assert.deepEqual(events.body.data, [prior, recent]);
  assert.deepEqual(full.body.data.items, [recent, prior]);
  assert.equal(full.body.data.before, null);
  assert.equal(page.body.data.before, recent.eventId);
  assert.equal(older.body.data.before, null);
  for (const record of events.body.data) {
    assert.match(record.eventId, /^[0-9a-f]{64}$/);
    assert.equal(record.taskId, task.id);
    assert.equal(record.executionId, task.lastExecutionId);
    assert.match(record.still, /^[\w-]+\.jpg$/);
  }
  const size = { size: '200' };
  const common = {
    available: bind('availableChannels', '/tasks/channels'),
    observed: { ...rows, repeat: true },
    observedDetail: { ...detail, repeat: true },
    batch: bind('batch', `${path}/batch/${task.lastExecutionId}`),
    shot: bind('jpeg', `/evidence/${recent.still}`),
    prior: bind('jpeg', `/evidence/${prior.still}`),
  };
  for (const mode of ['full', 'paged', 'legacy']) {
    const legacy = mode === 'legacy';
    const paged = mode === 'paged';
    let responses, scope, title;
    if (legacy) {
      responses = {
        noPage: {
          ...bind('noEventPage', `${path}/event-page`, 404),
          query: size,
          repeat: true,
        },
        events: { ...events, query: size, repeat: true, after: 'noPage' },
      };
      title = '仅兼容验证 · 分页 404 才回旧版事件';
      scope = 'compatibility';
    } else if (paged) {
      responses = {
        first: { ...page, query: size, repeat: true },
        older: {
          ...older,
          query: { ...size, before: page.body.data.before },
          after: 'first',
        },
      };
      title = '仅交互验证 · 固定小页验证游标操作';
      scope = 'ui-only';
    } else {
      responses = { first: { ...full, query: size, repeat: true } };
      title = '按 size=200 读回完整事件页，不提供无效游标';
      scope = 'paired';
    }
    add(
      {
        id: `events-${mode}`,
        title,
        compatibility: legacy,
        scope,
        snapshots: ['batch', 'prior'],
        steps: [
          '读任务、批次和最近证据，核对真实 JPEG 解码',
          title,
          '手动切换后图像与选中事件一致',
        ],
        responses: [
          'cap',
          'map',
          'available',
          'observed',
          'observedDetail',
          ...(legacy ? ['noPage', 'events'] : ['first']),
          'shot',
          'batch',
          ...(paged ? ['older'] : []),
          'prior',
        ],
      },
      'create',
      { ...common, ...responses },
    );
  }
}

export async function run(ctx) {
  const { page, step, capture, calls, scenario: s, expect, readFixture } = ctx;
  const legacy = s.id === 'events-legacy';
  const paged = s.id === 'events-paged';
  const { button, decoded, writes } = controls(ctx);
  const image = page.getByAltText('事件原始截图');
  const load = button('加载更早事件');
  const batch = page.locator('.mission-batch');
  const ticks = page.locator('.task-tick');
  const active = page.locator('.task-tick.selected');
  await step(s.steps[0], async () => {
    if (legacy) {
      await expect.poll(() => calls.some((c) => c.id === 'noPage')).toBe(true);
      await expect.poll(() => calls.some((c) => c.id === 'events')).toBe(true);
    }
    await decoded(image, [96, 64]);
    const latest = legacy
      ? readFixture('events').at(-1)
      : readFixture('first').items[0];
    await expect(active).toHaveAttribute('data-event-id', latest.eventId);
    await expect(page.locator('.mission-evidence-id')).toContainText(
      '11:58:02',
    );
    await expect(batch).toContainText('最近一轮机位结果');
    await batch.locator('summary').click();
    const results = readFixture('batch').results;
    await expect(batch.locator('.ant-tag')).toHaveCount(results.length);
    await expect(batch.locator('.ant-tag').first()).toContainText('命中');
    await capture('batch', batch);
  });
  await step(s.steps[1], async () => {
    if (legacy) {
      await expect(load).toHaveCount(0);
      expect(calls.findIndex((c) => c.id === 'noPage')).toBeLessThan(
        calls.findIndex((c) => c.id === 'events'),
      );
    } else if (paged) {
      await expect(ticks).toHaveCount(1);
      await load.click();
      await expect(load).toHaveCount(0);
      expect(calls.find((c) => c.id === 'older').query.before).toBe(
        readFixture('first').before,
      );
    } else {
      await expect(load).toHaveCount(0);
      expect(readFixture('first').before).toBeNull();
      expect(calls.find((c) => c.id === 'first').query.size).toBe('200');
    }
    await expect(ticks).toHaveCount(2);
  });
  await step(s.steps[2], async () => {
    await button('上一条').click();
    let record;
    if (legacy) record = readFixture('events')[0];
    else if (paged) record = readFixture('older').items[0];
    else record = readFixture('first').items.at(-1);
    await expect(active).toHaveAttribute('data-event-id', record.eventId);
    await expect(active).toHaveAttribute('aria-pressed', 'true');
    await expect(button('上一条')).toBeDisabled();
    await expect(page.locator('.mission-evidence-id')).toContainText(
      '11:58:01',
    );
    await decoded(image, [96, 64]);
    expect(
      calls.filter((c) => ['prior', 'shot'].includes(c.id)).map((c) => c.id),
    ).toEqual(['shot', 'prior']);
    await capture('prior', active);
    writes();
  });
}
