import assert from 'node:assert/strict';

const base = '/api/tianyan/v1/';

export function registerTracking(
  { add, from, original },
  { initial, get, member, reads, id },
) {
  const detail = get('observedDetail', member);
  const data = detail.body.data;
  assert.equal(data.taskId, id);
  const observations = get('observations', `${member}/observations`, {
    limit: '100',
  });
  const [last, first] = observations.body.data.items;
  const items = {
    caps: initial.caps,
    map: initial.map,
    events: initial.events,
    aggregates: initial.aggregates,
    recent: initial.recent,
    trackingList: get('observedList', 'tasks', { limit: '100' }),
    detail,
    observations,
    taskFeed: {
      ...original.contract.responses.stream,
      query: { taskId: id, after: data.snapshotCursor },
    },
    route: from(
      'pair:tianyan:route',
      'POST',
      `${base + member}/reference-routes:resolve`,
    ),
  };
  assert.equal(items.trackingList.body.data.items[0].taskId, id);
  assert.equal(data.observedLatest.observationId, last.observationId);
  for (const [row, suffix] of [
    [last, 'B'],
    [first, ''],
  ]) {
    const name = `open${suffix}`;
    const open = from(
      `pair:tianyan:${name}`,
      'POST',
      `${base}evidence/${row.evidenceId}:open`,
    );
    const { captureAt, mediaUrl } = open.body.data;
    assert.equal(row.observedAt, captureAt);
    assert.match(mediaUrl, /^\/api\/tianyan\/v1\/media\/[0-9a-f]{64}$/);
    items[name] = open;
    items[`png${suffix}`] = {
      ...from(`pair:tianyan:png${suffix}`, 'GET', mediaUrl),
      repeat: true,
    };
  }
  add(
    {
      id: 'tracking-evidence',
      fixedTime: true,
      title: '跟踪任务从最新机位回看前一条证据',
      steps: [
        '读取两条观测及路线不可用结果，区分参考线与实际命中',
        '从最新机位切回首个命中，核对两张截图凭据与时间',
      ],
      snapshots: ['latest', 'earlier'],
      responses: [
        'caps',
        'map',
        'trackingList',
        'stream',
        ...reads,
        'detail',
        'observations',
        'taskFeed',
        'route',
        'openB',
        'openB',
        'open',
        'pngB',
        'png',
        'open',
      ],
    },
    'search',
    items,
  );
}

export async function runTracking(ctx) {
  const { page, expect, step, scenario: s, calls, readFixture, capture } = ctx;
  const card = page.locator('.ty-current');
  const tiles = page.getByRole('region', { name: '机位抓拍' });
  const image = page.getByTestId('tianyan-evidence-image');
  async function snapshot(name) {
    await expect
      .poll(() =>
        tiles
          .locator('img')
          .evaluateAll(
            (nodes) =>
              nodes.filter((i) => i.complete && i.naturalWidth > 0).length,
          ),
      )
      .toBe(2);
    await page
      .getByText('加载菜单中...', { exact: true })
      .waitFor({ state: 'hidden' });
    await page.mouse.move(0, 0);
    await image.evaluate((node) =>
      node.scrollIntoView({ block: 'center', behavior: 'instant' }),
    );
    await expect(image).toBeInViewport({ ratio: 1 });
    await capture(name, image);
  }
  const media = (open) => readFixture(open).mediaUrl;
  const check = async (name, key) => {
    await expect(card).toContainText(name);
    await expect(image).toHaveAttribute('src', new RegExp(`${media(key)}$`));
    await expect
      .poll(() => image.evaluate((el) => [el.naturalWidth, el.naturalHeight]))
      .toEqual([320, 180]);
  };
  await step(s.steps[0], async () => {
    await expect(card).toContainText('部分路线不可用');
    await expect(card).toContainText('非实际轨迹');
    await expect(tiles.getByRole('button')).toHaveCount(2);
    const [last, first] = readFixture('observations').items;
    const { body } = calls.find((c) => c.id === 'route');
    expect(body.fromObservationId).toBe(first.observationId);
    expect(body.toObservationId).toBe(last.observationId);
    expect(readFixture('route').referenceOnly).toBe(true);
    expect(readFixture('route').status).toBe('UNAVAILABLE');
    await check(last.cameraName, 'openB');
    await snapshot('latest');
  });
  await step(s.steps[1], async () => {
    const [, first] = readFixture('observations').items;
    await tiles.getByText(first.cameraName, { exact: true }).click();
    await check(first.cameraName, 'open');
    expect(media('openB')).not.toBe(media('open'));
    await expect(card).toContainText('11:58:03');
    for (const call of calls.filter((c) => c.id.startsWith('open'))) {
      expect(call.body.kind).toBe('IMAGE');
      expect(Object.keys(call.body)).toEqual(['kind']);
    }
    await expect(card.getByRole('button', { name: '回到最新' })).toBeVisible();
    await snapshot('earlier');
  });
}
