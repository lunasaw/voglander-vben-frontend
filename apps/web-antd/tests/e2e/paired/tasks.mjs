import assert from 'node:assert/strict';

import { controls } from '../pages/vision/helper.mjs';
import * as observations from './observations.mjs';
import * as plan from './plan.mjs';
export const flow = import.meta.filename;
const api = '/api/api/v1/synthetic-vision/tasks';

export function register({ from, add }) {
  observations.register({ add, from });
  plan.register({ add, from });
  function task(key, method = 'GET', path = api, status = 200) {
    return from(
      `pair:vision:${key}`,
      method,
      path,
      status,
      status === 200 ? 0 : status,
    );
  }
  const created = task('created', 'POST');
  assert.equal(created.exactRequest.template, 'SINGLE_LIVE');
  assert.equal(created.exactRequest.detector, 'PERSON');
  assert.deepEqual(Object.keys(created.exactRequest).toSorted(), [
    'detector',
    'template',
  ]);
  created.idempotent = true;
  const id = created.body.data.id;
  assert.match(id, /^btask_[0-9a-f]{32}$/);
  const member = `${api}/${id}`;
  const list = (key) => ({ ...task(key), repeat: true });
  const detail = (key) => ({ ...task(key, 'GET', member), repeat: true });
  const page = {
    ...task('pageEmpty', 'GET', `${member}/event-page`),
    repeat: true,
    query: { size: '200' },
  };
  const available = task('availableChannels', 'GET', `${api}/channels`);
  const responses = {
    available,
    empty: list('empty'),
    created,
    running: { ...list('taskList'), after: 'created' },
    detail: { ...detail('taskDetail'), after: 'running' },
    recent: { ...page, after: 'running' },
    stop: { ...task('stopping', 'POST', `${member}/stop`), after: 'detail' },
    stopping: { ...list('stoppingList'), after: 'stop' },
    afterStop: { ...detail('afterStop'), after: 'stopping' },
    recentAgain: { ...page, after: 'stopping' },
  };
  for (const key of ['running', 'stopping']) {
    const current =
      responses[key === 'running' ? 'detail' : 'afterStop'].body.data;
    assert.equal(current.id, id);
    assert.equal(current.mode, 'ONCE');
    assert.equal(current.state, key === 'running' ? 'RUNNING' : 'CANCELLING');
    assert.deepEqual(responses[key].body.data.items, [current]);
  }
  assert.deepEqual(responses.stop.body.data, responses.afterStop.body.data);
  add(
    {
      id: 'task-lifecycle',
      title: '全机位单次在线人形检测，创建并停止',
      steps: [
        '选择在线快照与人形检测，默认全部机位',
        '核对幂等请求、新任务 ID、详情与事件页',
        '停止后按同一 ID 重查，仍在取消中',
      ],
      snapshots: ['person', 'running', 'stopping'],
      responses: [
        'cap',
        'map',
        'available',
        'empty',
        'created',
        'running',
        'detail',
        'recent',
        'stop',
        'stopping',
        'afterStop',
        'recentAgain',
      ],
    },
    'create',
    responses,
  );
  add(
    {
      id: 'task-denied',
      title: '任务列表拒绝读取',
      kind: 'permission',
      steps: ['读取被拒时警告同步中断，不得伪造任务或提交写入'],
      snapshots: ['denied'],
      responses: ['cap', 'map', 'channels', 'denied'],
    },
    'create',
    {
      channels: task('channels', 'GET', `${api}/channels`),
      denied: { ...task('denied', 'GET', api, 403), repeat: true },
    },
  );
}

export async function run(ctx) {
  const { scenario: s, page, calls, capture, step, expect, readFixture } = ctx;
  if (s.id.startsWith('events-')) return observations.run(ctx);
  if (s.id === 'held-plan') return plan.run(ctx);
  const { button, writes } = controls(ctx);
  const drawer = page.getByRole('dialog');
  const stop = button('停止任务');
  const panel = page.locator('.mission-status');
  const context = panel.locator('.mission-context');
  const progress = panel.locator('.mission-progress');
  if (s.id === 'task-denied')
    return step(s.steps[0], async () => {
      const alert = page
        .locator('.ant-alert')
        .filter({ hasText: '任务同步中断' });
      await expect(alert).toContainText('不代表实时状态');
      await expect(stop).toHaveCount(0);
      await expect(progress).toHaveCount(0);
      await capture('denied', alert);
      writes();
    });
  await step(s.steps[0], async () => {
    await expect(context).toContainText('选择任务');
    await expect.poll(() => calls.some((c) => c.id === 'empty')).toBe(true);
    expect(readFixture('empty').items).toHaveLength(0);
    await button('+ 新建任务').click();
    await expect(button(/在线快照/)).toBeFocused();
    await expect(button(/在线快照/)).toHaveAttribute('aria-pressed', 'true');
    await expect(drawer).toContainText('全部授权合成机位');
    const detector = drawer.getByLabel('检测类型');
    await detector.press('ArrowDown');
    await expect(detector).toBeFocused();
    await expect(detector).toHaveAttribute('aria-expanded', 'true');
    await expect(
      page.locator(
        '.ant-select-dropdown:visible .ant-select-item-option-active',
      ),
    ).toContainText('YOLO 人形检测');
    await detector.press('Enter');
    await expect(drawer).toContainText('人形检测仅识别人形');
    await expect(detector).toHaveAttribute('aria-expanded', 'false');
    await expect(detector).toBeFocused();
    await expect(drawer.getByLabel('合成角色')).toHaveCount(0);
    expect(readFixture('available').length).toBeGreaterThan(0);
    writes();
    // Return to the selected template using the reverse of the keyboard
    // path through the drawer. Moving focus must not change either choice.
    for (const target of [/录像检索/, /持续观察/, /在线快照/]) {
      await page.keyboard.press('Shift+Tab');
      await expect(button(target)).toBeFocused();
      await expect(button(/在线快照/)).toHaveAttribute('aria-pressed', 'true');
      await expect(drawer).toContainText('YOLO 人形检测');
      writes();
    }
    await capture('person', drawer);
    writes();
  });
  async function status(key, detail, event, label) {
    await expect(progress).toContainText(label);
    const { id } = readFixture('created');
    const record = readFixture(detail);
    expect(record.id).toBe(id);
    expect(record.mode).toBe('ONCE');
    expect(readFixture(key).items).toEqual([record]);
    expect(readFixture(event).items).toEqual([]);
    expect(readFixture(event).before).toBeNull();
    await expect(context).toContainText(record.name);
    await expect(context).toContainText(id.slice(-8));
    await expect(context).toContainText(label);
    await capture(key, context);
  }
  await step(s.steps[1], async () => {
    await button('发起检测').click();
    await expect(drawer).toBeHidden();
    await expect(stop).toBeEnabled();
    writes('created');
    const created = calls.find((c) => c.id === 'created');
    expect(created.uuid).toBe(true);
    expect(Object.keys(created.body).toSorted()).toEqual([
      'detector',
      'template',
    ]);
    await status('running', 'detail', 'recent', '运行中');
  });
  await step(s.steps[2], async () => {
    await stop.click();
    await expect(stop).toHaveCount(0);
    await status('stopping', 'afterStop', 'recentAgain', '正在停止');
    writes('created', 'stop');
    expect(readFixture('stop')).toEqual(readFixture('afterStop'));
    expect(Object.keys(calls.find((c) => c.id === 'stop').body)).toHaveLength(
      0,
    );
  });
  return undefined;
}
