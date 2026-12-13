import assert from 'node:assert/strict';

import { button } from '../pages/protocol/helper.mjs';

export const flow = import.meta.filename;

export function register({ from, getCase, add, original }) {
  const { timeline, reject } = original.contract.responses;
  const events = (key, after, flags) => ({
    ...from(`pair:gb:${key}`, 'GET', timeline.path),
    query: { after: String(after) },
    ...flags,
  });
  const initial = events('timeline', 0);
  const cursor = initial.body.data.nextAfter;
  assert.ok(Number.isSafeInteger(cursor) && cursor > 0);
  assert.equal(cursor, initial.body.data.items.at(-1).seq);
  const next = events('next', cursor, { repeat: true });
  assert.equal(next.body.data.nextAfter, cursor);
  const command = (key, status, code = 0) => ({
    ...from(key, 'POST', reject.path, status, code),
    exactRequest: reject.exactRequest,
  });
  const refused = command('pair:gb:reject', 409, 409);
  const accepted = command('preview:547579764', 202);
  const negative = command('pair:gb:negativeFlag', 202);
  assert.equal(accepted.body.data.accepted, true);
  assert.equal(negative.body.data.accepted, false);
  for (const first of ['refused', 'negative']) {
    const title =
      first === 'refused'
        ? '409 拒绝后重试目录查询'
        : '仅前端容错 · 202 且 accepted 为假';
    add(
      {
        id: `catalog-${first}`,
        title,
        kind: 'recovery',
        compatibility: first === 'negative',
        responses: ['managed', 'initial', 'next', first, 'accepted'],
        steps: [title, '仅 202 且 accepted 为真显示受理，清除前次错误'],
        snapshots: ['rejected', 'accepted'],
      },
      'managed',
      {
        initial,
        next,
        [first]: first === 'refused' ? refused : negative,
        accepted,
      },
    );
  }
  const media = '/api/api/v1/lab/client/platform/media.flv';
  const register = original.contract.responses.register;
  add(
    {
      id: 'media-recovery',
      title: '内置设备注册后开始点播，媒体未就绪与连接忙重试',
      steps: [
        '注册并发起点播，不能把命令受理当成首帧',
        '404 与 429 后重连，停止后不再访问媒体',
      ],
      snapshots: ['retry', 'stopped'],
      responses: [
        'managed',
        'initial',
        'next',
        'register',
        'play',
        'noPlayback',
        'busy',
        'stop',
      ],
    },
    'managed',
    {
      initial,
      next,
      register: {
        ...from('pair:gb:registered', 'POST', register.path),
        exactRequest: register.exactRequest,
      },
      play: from('preview:547579764', 'POST', reject.path, 202),
      stop: from('preview:547579764', 'POST', reject.path, 202),
      noPlayback: from('pair:gb:noPlayback', 'GET', media, 404, 404),
      busy: { ...from('pair:gb:busy', 'GET', media, 429, 429), repeat: true },
    },
  );
  const reset = events('reset', cursor, { after: 'nextHeld' });
  assert.equal(reset.body.data.reset, true);
  assert.equal(reset.body.data.nextAfter, 0);
  const reads = ['regionMap', 'regionRoute', 'labOn', 'regionEmpty'];
  const { entry } = getCase('settings-entry');
  add(
    {
      id: 'timeline-cursor',
      title: '从业务设置进入时间线，按游标轮询并在离开后停止',
      entry,
      responses: [
        ...reads,
        'managed',
        'held',
        'nextHeld',
        'reset',
        'restart',
        'resumed',
        ...reads,
      ],
      steps: [
        '接收首个注册事件并按 1500 毫秒轮询',
        '空增量保留事件，重置后清空并从零开始',
        '返回设置后不再请求时间线',
      ],
      snapshots: ['registered', 'returned'],
    },
    'settings-entry',
    {
      held: { ...initial, hold: true },
      nextHeld: { ...next, repeat: false, hold: true },
      reset,
      restart: { ...initial, after: 'reset' },
      resumed: { ...next, after: 'restart' },
    },
  );
}

export async function run(ctx) {
  const {
    scenario: s,
    page,
    step,
    capture,
    calls,
    readFixture,
    expect,
    release,
    measure,
  } = ctx;
  const lab = page.getByTestId('managed-gb-lab');
  const status = lab.getByTestId('managed-timeline-status');
  const event = lab.locator('.timeline-item.dir-out');
  const command = lab.getByTestId('managed-platform-catalog');
  const alert = lab.getByRole('alert');
  const wait = (id) =>
    expect.poll(() => calls.some((c) => c.id === id)).toBe(true);
  const posts = () => calls.filter((c) => c.method === 'POST').map((c) => c.id);
  const polls = () => calls.filter((c) => c.path.endsWith('/timeline'));
  if (s.id === 'media-recovery') {
    const preview = lab.getByTestId('managed-preview');
    const notice = preview.getByRole('status');
    await step(s.steps[0], async () => {
      await lab.getByTestId('managed-device-register').click();
      await expect(lab).toContainText('注册内置设备：请求已受理');
      await lab.getByTestId('managed-platform-play').click();
      await expect(lab).toContainText('开始点播：请求已受理');
      await wait('noPlayback');
      await expect(notice).toHaveText('媒体连接中断，正在重连');
      expect(calls.find((c) => c.id === 'play').body.action).toBe('PLAY');
      await capture('retry', notice);
    });
    await step(s.steps[1], async () => {
      await wait('busy');
      await expect(notice).toHaveText('媒体连接中断，正在重连');
      await lab.getByTestId('managed-platform-stop').click();
      await expect(notice).toHaveText('已请求停止');
      expect(calls.find((c) => c.id === 'stop').body.action).toBe('STOP');
      expect(posts()).toEqual(['register', 'play', 'stop']);
      const reads = () => calls.filter((c) => c.id === 'busy').length;
      const before = reads();
      await page.clock.runFor(5100);
      expect(reads()).toBe(before);
      await capture('stopped', notice);
    });
    return;
  }
  if (s.id !== 'timeline-cursor') {
    const first = s.responses[3];
    await step(s.steps[0], async () => {
      await expect(status).toContainText('已连接');
      await expect(event).toContainText('设备注册');
      await command.click();
      await expect(alert).toHaveText('查询目录失败，请检查内置验证台状态。');
      await expect(lab).not.toContainText('请求已受理');
      expect(posts()).toEqual([first]);
      await capture('rejected', alert);
    });
    await step(s.steps[1], async () => {
      await command.click();
      const message = lab
        .getByRole('status')
        .filter({ hasText: '查询目录：请求已受理' });
      await expect(message).toBeVisible();
      await expect(alert).toHaveCount(0);
      expect(posts()).toEqual([first, 'accepted']);
      expect(readFixture('accepted').accepted).toBe(true);
      await wait('next');
      await capture('accepted', message);
    });
    return;
  }
  const tab = page.getByTestId('settings-tab-protocol');
  const group = page.locator('#settings-protocol');
  await step(s.steps[0], async () => {
    await tab.click();
    await button(group, '打开协议验证台').click();
    await expect(page).toHaveURL(/#\/protocol-lab\/gb28181$/);
    await wait('held');
    await expect(status).toContainText('正在连接');
    await page.clock.pauseAt(
      new Date(await page.evaluate(() => Date.now() + 5000)),
    );
    await release('held');
    await expect(status).toContainText('已连接');
    await expect(event).toContainText('设备注册');
    const started = await page.evaluate(() => Date.now());
    await page.clock.runFor(1499);
    expect(polls()).toHaveLength(1);
    await page.clock.runFor(1);
    await wait('nextHeld');
    const duration = (await page.evaluate(() => Date.now())) - started;
    measure('poll-interval-ms', duration);
    expect(duration).toBe(1500);
    expect(polls()[1].query.after).toBe(String(readFixture('held').nextAfter));
  });
  await step(s.steps[1], async () => {
    const received = page.waitForResponse((r) =>
      new URL(r.url()).pathname.endsWith('/timeline'),
    );
    await release('nextHeld');
    const response = await received;
    await response.finished();
    await expect(event).toHaveCount(1);
    await page.clock.resume();
    await wait('reset');
    await expect(event).toHaveCount(0);
    await wait('restart');
    await expect(event).toHaveCount(1);
    await expect(event).toContainText('设备注册');
    expect(
      polls()
        .slice(0, 4)
        .map((c) => c.query.after),
    ).toEqual(['0', '1', '1', '0']);
    // A live page keeps polling even while Chrome composites its screenshot.
    // Verify the next cursor after restart and every repeat before teardown.
    await wait('resumed');
    await expect(event).toHaveCount(1);
    await capture('registered', event);
  });
  await step(s.steps[2], async () => {
    await page.goBack();
    await expect(page).toHaveURL(/#\/business-settings$/);
    await expect(lab).toBeHidden();
    const count = polls().length;
    expect(count).toBeGreaterThanOrEqual(5);
    for (const call of polls().slice(4)) {
      expect(call.id).toBe('resumed');
      expect(call.query.after).toBe(String(readFixture('restart').nextAfter));
    }
    await tab.click();
    await expect(button(group, '打开协议验证台')).toBeEnabled();
    await page.clock.runFor(3100);
    expect(polls()).toHaveLength(count);
    expect(posts()).toEqual([]);
    await capture('returned', button(group, '打开协议验证台'));
  });
}
