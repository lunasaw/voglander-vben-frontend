import assert from 'node:assert/strict';

const api = '/api/api/v1/vision/plugins/tasks';
const regions = '/api/api/v1/image-collection-tasks/regions';

export function register({ add, from }) {
  const read = (key, path) => from(`pair:plugin:${key}`, 'GET', path);
  const created = from('pair:plugin:created', 'POST', api, 201);
  const record = created.body;
  assert.match(record.id, /^vplan_[0-9a-f]{32}$/);
  assert.equal(record.state, 'WAITING_FOR_DEVICES');
  assert.equal(record.deviceEvaluation, 'NOT_STARTED');
  const list = read('list', api);
  const detail = read('detail', `${api}/${record.id}`);
  assert.deepEqual(list.body, [record]);
  assert.deepEqual(detail.body, record);
  const caps = read('caps', `${api}/capabilities`);
  assert.equal(caps.body.runtimeAvailable, false);
  assert.equal(caps.body.createAvailable, true);
  const province = read('province', regions);
  const parentCode = province.body.data.items[0].code;
  const regionVersion = province.body.data.regionVersion;
  assert.equal(record.regionVersion, regionVersion);
  const catalog = read('catalog', `${api}/catalog`);
  add(
    {
      id: 'held-plan',
      title: '保存 Python 任务计划并重读，保持待评估状态',
      steps: [
        '切换任务计划，在授权目录中选择插件与城市',
        '提交计划后核对配置与设备未评估提示',
        '刷新列表并重新打开详情，确认没有订阅与回放',
      ],
      snapshots: ['draft', 'saved', 'reopened'],
      responses: [
        'caps',
        'map',
        'channels',
        'empty',
        'caps',
        'plans',
        'catalog',
        'province',
        'regions',
        'savePlan',
        'caps',
        'reloaded',
        'catalog',
        'planDetail',
      ],
      record,
      parentCode,
      choice: catalog.body[0],
    },
    'readonly',
    {
      caps,
      catalog,
      province,
      channels: from(
        'pair:vision:availableChannels',
        'GET',
        '/api/api/v1/synthetic-vision/tasks/channels',
      ),
      empty: {
        ...from(
          'pair:vision:empty',
          'GET',
          '/api/api/v1/synthetic-vision/tasks',
        ),
        repeat: true,
      },
      plans: { ...read('empty', api), query: { limit: '50' } },
      regions: {
        ...read('regions', regions),
        query: { parentCode, regionVersion },
      },
      savePlan: { ...created, idempotent: true },
      reloaded: { ...list, after: 'savePlan', query: { limit: '50' } },
      planDetail: { ...detail, after: 'reloaded' },
    },
  );
}

export async function run(ctx) {
  const { page, step, scenario: s, expect, calls, capture } = ctx;
  const { record } = s;
  const button = (name) => page.getByRole('button', { name, exact: true });
  const drawer = page.getByRole('dialog', { name: '新建视觉任务计划' });
  const list = page.locator('.plan-list');
  const detail = page.locator('.plan-detail');
  const row = page.locator('.plan-item').filter({ hasText: record.title });
  const inactive = page.getByText(
    '保存的计划不是执行任务，不能订阅事件或播放录像。',
    { exact: true },
  );
  const wait = (id) =>
    expect.poll(() => calls.some((c) => c.id === id)).toBe(true);
  async function verify() {
    await expect(row).toContainText('等待设备（未评估）');
    for (const key of [
      'detectorId',
      'pluginId',
      'profileId',
      'version',
      'regionLabel',
    ])
      await expect(detail).toContainText(record[key]);
    await expect(detail).toContainText('尚未评估');
    await expect(inactive).toBeVisible();
    await expect(page.getByTestId('plugin-task-events')).toHaveCount(0);
    await expect(button('跳到命中帧')).toHaveCount(0);
  }
  await step(s.steps[0], async () => {
    await wait('empty');
    await button('Python 任务计划').click();
    await expect(list).toContainText('暂无已保存计划。');
    await button('新建计划').click();
    await drawer.getByLabel('计划名称').fill(record.title);
    await drawer.getByLabel('检测类型与版本').selectOption({ index: 1 });
    await drawer.getByTestId('image-region-open').click();
    await drawer.getByTestId(`image-region-${s.parentCode}`).click();
    await drawer.getByTestId(`image-region-${record.regionCode}`).click();
    await drawer.getByTestId('image-region-apply').click();
    await expect(drawer).toContainText(record.regionLabel);
    await capture('draft', drawer);
  });
  await step(s.steps[1], async () => {
    await button('保存计划').click();
    await expect(drawer).toBeHidden();
    await expect(list).toContainText('计划已保存，尚未运行。');
    const write = calls.find((c) => c.id === 'savePlan');
    expect(write.uuid).toBe(true);
    const keys = [
      ...Object.keys(s.choice),
      'title',
      'regionCode',
      'regionVersion',
    ].toSorted();
    expect(Object.keys(write.body).toSorted()).toEqual(keys);
    for (const key of keys) expect(write.body[key]).toBe(record[key]);
    await verify();
    await capture('saved', detail);
  });
  await step(s.steps[2], async () => {
    await button('刷新计划').click();
    await wait('reloaded');
    await row.click();
    await wait('planDetail');
    await verify();
    expect(calls.filter((c) => c.method !== 'GET').map((c) => c.id)).toEqual([
      'savePlan',
    ]);
    await capture('reopened', inactive);
  });
}
