import assert from 'node:assert/strict';

import { registerTracking, runTracking } from './tracking.mjs';

export const flow = import.meta.filename;
const base = '/api/tianyan/v1/';
const list = `${base}tasks`;

export function register({ add, from, original }) {
  function get(key, path, query) {
    return { ...from(`pair:tianyan:${key}`, 'GET', base + path), query };
  }
  const failure = from(
    'pair:tianyan:temporary',
    'GET',
    `${base}events`,
    503,
    'TEMPORARILY_UNAVAILABLE',
  );
  assert.equal(failure.body.retryable, true);
  const create = from('pair:tianyan:created', 'POST', list, 201);
  create.idempotent = true;
  const target = create.body.data;
  const { regionVersion: version, regionCode: code, taskId: id } = target;
  assert.match(id, /^[0-9a-f]{32}$/);
  const member = `tasks/${id}`;
  const stop = (key, status, expected = 0) => ({
    ...from(
      `pair:tianyan:${key}`,
      'POST',
      `${base + member}:stop`,
      status,
      expected,
    ),
    idempotent: true,
  });
  const created = get('createdDetail', member);
  const caps = get('caps', 'capabilities');
  assert.equal(caps.body.data.regionVersion, version);
  const province = get('province', 'regions', { version, limit: '50' });
  const parentCode = province.body.data.items[0].code;
  const regions = get('regions', 'regions', {
    version,
    limit: '50',
    parentCode,
  });
  assert.ok(
    regions.body.data.items.some(
      (r) => r.code === code && r.parentCode === parentCode,
    ),
  );
  const neighbors = get('neighbors', `regions/${code}/neighbors`, {
    version,
  });
  const initial = {
    caps,
    province,
    regions,
    neighbors,
    create,
    created,
    map: get('mapOff', 'map-config'),
    tasksEmpty: get('tasksEmpty', 'tasks', { limit: '100' }),
    observations: get('observationsEmpty', `${member}/observations`, {
      limit: '100',
    }),
    taskFeed: {
      ...original.contract.responses.stream,
      query: { taskId: id, after: created.body.data.snapshotCursor },
    },
    createdList: get('createdList', 'tasks', { limit: '100' }),
    stoppedList: get('stoppedList', 'tasks', { limit: '100' }),
    stoppedDetail: get('detail', member),
  };
  const reads = [];
  for (const [key, path, limit] of [
    ['events', 'events', '50'],
    ['aggregates', 'event-aggregates'],
    ['recent', 'recent-evidence', '5'],
  ]) {
    const query = { regionVersion: version, ...(limit && { limit }) };
    initial[key] = get(`${key}Empty`, path, query);
    initial[`${key}City`] = get(
      `city${key[0].toUpperCase()}${key.slice(1)}`,
      path,
      { ...query, regionCode: code },
    );
    reads.push(key);
  }
  registerTracking(
    { add, from, original },
    { initial, get, member, reads, id },
  );
  const tiles = [];
  for (const event of initial.recentCity.body.data.items) {
    const label = event.cameraId;
    const open = `cityOpen${label}`;
    const media = `cityMedia${label}`;
    const reply = from(
      `pair:tianyan:${open}`,
      'POST',
      `${base}evidence/${event.evidenceId}:open`,
    );
    assert.equal(reply.body.data.captureAt, event.occurredAt);
    assert.match(
      reply.body.data.mediaUrl,
      /^\/api\/tianyan\/v1\/media\/[0-9a-f]{64}$/,
    );
    initial[open] = reply;
    initial[media] = from(
      `pair:tianyan:png${label === 'A' ? '' : label}`,
      'GET',
      reply.body.data.mediaUrl,
    );
    tiles.push(open, media);
  }
  const entry = [
    'caps',
    'map',
    'tasksEmpty',
    'stream',
    ...reads,
    'province',
    'regions',
    'neighbors',
    ...reads.map((k) => `${k}City`),
    ...tiles,
  ];
  const recovery = Object.fromEntries(
    entry
      .filter((name) => name !== 'stream')
      .map((name) => [name, initial[name]]),
  );
  recovery.events = { ...failure, query: initial.events.query };
  add(
    {
      id: 'catalog-recovery',
      title: '事件目录暂时不可用，选择城市后恢复',
      target,
      parentCode,
      fixedTime: true,
      responses: entry,
      steps: [
        '初始事件目录返回 503 并提供重试提示',
        '关闭提示并选择广州，重查后展示三张同版证据',
      ],
      snapshots: ['error', 'city'],
    },
    'search',
    recovery,
  );
  for (const [key, status, denied] of [
    ['stopping', 202, false],
    ['stopped', 200, true],
  ]) {
    const responses = { ...initial, [key]: stop(key, status) };
    if (denied) responses.denied = stop('denied', 404, 'NOT_FOUND');
    const title = denied
      ? '404 拒绝后沿用幂等键，重试得到已停止'
      : '202 受理后重查至已停止';
    add(
      {
        id: `tracking-${key}`,
        title,
        target,
        parentCode,
        fixedTime: true,
        responses: [
          ...entry,
          'create',
          'createdList',
          'created',
          'observations',
          'taskFeed',
          ...(denied ? ['denied'] : []),
          key,
          'stoppedDetail',
          'stoppedList',
        ],
        steps: [
          '从省选择城市并确认演练范围',
          '201 创建车辆演练，按任务 ID 读列表、详情与观测',
          title,
          '按同一任务重查终态并核对停止按钮与列表',
        ],
        snapshots: [
          'city',
          'created',
          ...(denied ? ['denied'] : []),
          'stopped',
        ],
      },
      'search',
      responses,
    );
  }
}

export async function run(ctx) {
  const { page, step, scenario: s, expect, capture, readFixture, calls } = ctx;
  const recovery = s.id === 'catalog-recovery';
  if (s.id === 'tracking-evidence') return runTracking(ctx);
  const { target } = s;
  const room = page.locator('.ty-current');
  const task = page.getByRole('region', { name: '跟踪任务' });
  const stop = page.getByTestId('tianyan-task-stop');
  const show = page.locator('.ty-tools').getByRole('button', { name: '跟踪' });
  const wait = (id) =>
    expect.poll(() => calls.some((c) => c.id === id)).toBe(true);
  const writes = () =>
    calls.filter((c) => c.method === 'POST' && !c.id.startsWith('cityOpen'));
  const error = page.getByText('事件目录暂时不可用，稍后可重试。');
  if (recovery) {
    await step(s.steps[0], async () => {
      await wait('events');
      await expect(error).toBeVisible();
      await expect(page.locator('.ty-cards img')).toHaveCount(0);
      await capture('error', error);
      await page.getByRole('button', { name: '关闭提示' }).click();
      await expect(error).toBeHidden();
    });
  }
  await step(s.steps[recovery ? 1 : 0], async () => {
    await wait('tasksEmpty');
    expect(readFixture('tasksEmpty').items).toHaveLength(0);
    const region = page.getByTestId('tianyan-region-open');
    await region.click();
    await page.getByTestId(`tianyan-region-${s.parentCode}`).click();
    await page.getByTestId(`tianyan-region-${target.regionCode}`).click();
    await page.getByTestId('tianyan-region-apply').click();
    await expect(region).toContainText(target.regionLabel);
    await wait('eventsCity');
    const cards = page.locator('.ty-cards');
    const images = cards.locator('img');
    await expect(images).toHaveCount(3);
    await expect
      .poll(() =>
        images.evaluateAll((nodes) =>
          nodes.every((i) => i.complete && i.naturalWidth > 0),
        ),
      )
      .toBe(true);
    const recent = readFixture('recentCity').items;
    expect(readFixture('eventsCity').items.map((e) => e.eventId)).toEqual(
      recent.map((e) => e.eventId),
    );
    expect(readFixture('aggregatesCity').items[0].count).toBe(recent.length);
    for (const event of recent) {
      const open = calls.find((c) => c.id === `cityOpen${event.cameraId}`);
      expect(open.body.kind).toBe('IMAGE');
      await expect(cards).toContainText(event.title);
    }
    await expect(error).toBeHidden();
    await capture('city', cards);
    if (recovery) {
      expect(writes()).toHaveLength(0);
      return;
    }
    await show.click();
    await expect(task).toContainText(target.regionLabel);
    await expect(page.getByTestId('tianyan-task-target-type')).toHaveValue(
      target.targetType,
    );
    await expect(page.getByTestId('tianyan-task-target-id')).toHaveValue(
      target.targetRef,
    );
    expect(writes()).toHaveLength(0);
  });
  if (recovery) return undefined;
  await step(s.steps[1], async () => {
    await page.getByTestId('tianyan-task-create').click();
    await wait('taskFeed');
    await expect(room.locator('h1')).toContainText(target.targetRef);
    await expect(room.locator('header')).toContainText('启动中');
    await expect(stop).toBeEnabled();
    expect(writes().map((c) => c.id)).toEqual(['create']);
    const [create] = writes();
    expect(create.uuid).toBe(true);
    expect(Object.keys(create.body).toSorted()).toEqual([
      'regionCode',
      'regionVersion',
      'targetRef',
      'targetType',
    ]);
    for (const key of Object.keys(create.body))
      expect(create.body[key]).toBe(target[key]);
    for (const record of [
      readFixture('create'),
      readFixture('createdList').items[0],
      readFixture('created'),
    ]) {
      expect(record.taskId).toBe(target.taskId);
      expect(record.state).toBe('STARTING');
      expect(record.revision).toBe(target.revision);
    }
    expect(readFixture('observations').items).toHaveLength(0);
    await capture('created', room);
  });
  await step(s.steps[2], async () => {
    const denied = s.id === 'tracking-stopped';
    if (denied) {
      await stop.click();
      await expect(room.getByRole('alert')).toHaveText(
        '停止请求未确认，可以原样重试。',
      );
      await expect(stop).toBeEnabled();
      await expect(room.locator('header')).toContainText('启动中');
      expect(writes().map((c) => c.id)).toEqual(['create', 'denied']);
      await capture('denied', room);
    }
    await stop.click();
    await wait('stoppedList');
    const reply = denied ? 'stopped' : 'stopping';
    expect(writes().map((c) => c.id)).toEqual([
      'create',
      ...(denied ? ['denied'] : []),
      reply,
    ]);
    for (const call of writes().slice(1)) {
      expect(call.uuid).toBe(true);
      expect(call.keyIndex).toBe(1);
      expect(Object.keys(call.body)).toHaveLength(0);
    }
    const record = readFixture(reply);
    expect(record.taskId).toBe(target.taskId);
    expect(record.state).toBe(denied ? 'STOPPED' : 'STOPPING');
    expect(record.revision).toBeGreaterThan(target.revision);
  });
  await step(s.steps[3], async () => {
    for (const record of [
      readFixture('stoppedDetail'),
      readFixture('stoppedList').items[0],
    ]) {
      expect(record.taskId).toBe(target.taskId);
      expect(record.state).toBe('STOPPED');
      expect(record.cleanupState).toBe('DONE');
    }
    await expect(room.locator('header')).toContainText('已停止');
    await expect(room.getByRole('alert')).toHaveCount(0);
    await expect(stop).toHaveCount(0);
    await capture('stopped', room);
    await show.click();
    await expect(
      page.getByTestId(`tianyan-task-${target.taskId}`),
    ).toContainText('已停止');
  });
  return undefined;
}
