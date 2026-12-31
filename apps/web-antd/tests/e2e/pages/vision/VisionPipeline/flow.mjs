import { canvas, canvasRecovery } from '../pipeline-canvas.mjs';
import { orchestrate, organize, organizeReview } from '../pipeline-tasks.mjs';

// Test helpers for the isolated VisionPipeline page. The broker provides every API response.
export function pipelineControls({ page, expect, calls, release, width }) {
  const dialog = page.getByRole('dialog');
  const button = (name) =>
    page.getByRole('button', { name, exact: typeof name === 'string' });
  const received = (...ids) => expect(calls.map((c) => c.id)).toEqual(ids);
  const waitFor = (id) =>
    expect.poll(() => calls.filter((c) => c.id === id).length).toBe(1);
  const closed = async (trigger) => {
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();
  };
  const select = async (label, text) => {
    const input = dialog.getByLabel(label, { exact: true });
    await expect(input).toBeEnabled();
    await input.focus();
    await input.fill(text);
    await expect(input).toHaveAttribute('aria-expanded', 'true');
    const option = page
      .locator('.ant-select-dropdown:visible .ant-select-item-option-content')
      .filter({ hasText: text });
    await expect(option).toHaveCount(1);
    await input.press('Enter');
    await expect(input).toHaveAttribute('aria-expanded', 'false');
  };
  const locked = async (action, response) => {
    await action.click();
    await waitFor(response);
    await page.keyboard.press('Escape');
    if (width === 1440) await page.mouse.click(32, 240);
    await expect(dialog).toBeVisible();
    await expect(
      dialog.getByTestId(
        response === 'grant' ? 'grant-submit' : 'start-submit',
      ),
    ).toBeDisabled();
    await release(response);
  };
  const decoded = async (image) => {
    await expect(image).toBeVisible();
    await expect
      .poll(() =>
        image.evaluate(
          (el) => el.complete && el.naturalWidth > 0 && el.naturalHeight > 0,
        ),
      )
      .toBe(true);
  };
  const checkWidth = async (area) => {
    await expect
      .poll(() => area.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
      .toBe(true);
  };
  return {
    button,
    dialog,
    received,
    waitFor,
    closed,
    select,
    locked,
    decoded,
    checkWidth,
  };
}

const flows = { canvas, canvasRecovery, orchestrate, organize, organizeReview };

// The broker matches query subsets and can serve requests out of order. Check
// the exact sequence and every query, including an explicit empty groupName.
function orchestration(ctx) {
  const { calls, expect, page, release, scenario, width } = ctx;
  const controls = pipelineControls(ctx);
  const { dialog, received, checkWidth } = controls;
  const writes = new Set();
  const queries = new Map();
  let index = 0;
  const last = (id) => {
    const call = calls.findLast((c) => c.id === id);
    expect(call, id).toBeDefined();
    return call;
  };
  function write(id, body) {
    const call = last(id);
    expect(call.method).toBe('POST');
    expect(call.body, id).toStrictEqual(body);
    writes.add(call);
    return call.body;
  }
  function filtered(id, filters, call = last(id)) {
    expect(call.id).toBe(id);
    expect(call.path).toBe('/api/api/v1/vision/pipeline-tasks/organized');
    queries.set(call, filters);
  }
  function verify() {
    received(...scenario.responses);
    for (const call of calls) {
      const paged =
        /\/(?:pipeline-tasks|drafts|organized|events)$/.test(call.path) &&
        call.method === 'GET';
      expect(call.query, call.id).toStrictEqual(
        paged ? { pageNum: '1', pageSize: '20', ...queries.get(call) } : {},
      );
      if (call.method === 'GET') expect(call.body).toBeUndefined();
      else expect(writes.has(call), `Unchecked write ${call.id}`).toBe(true);
    }
  }
  async function next(action) {
    await ctx.step(scenario.steps[index++], async () => {
      await action();
      received(...scenario.responses.slice(0, calls.length));
      if (index === scenario.steps.length) verify();
    });
  }
  async function unlock(id, submit, count = 1) {
    await expect
      .poll(() => calls.filter((c) => c.id === id).length)
      .toBe(count);
    expect(calls.at(-1).id).toBe(id);
    const pending = calls.length;
    await page.keyboard.press('Escape');
    if (width === 1440) await page.mouse.click(32, 240);
    await expect(dialog).toBeVisible();
    if (submit) await expect(submit).toBeDisabled();
    await expect(
      dialog.getByRole('button', { name: /^(取\s*消|返回任务)$/ }),
    ).toBeDisabled();
    expect(calls).toHaveLength(pending);
    await release(id);
  }
  async function evidence(name, area = dialog) {
    // A drawer's layout width is final before its entrance translation ends.
    // Inspect the actual transition, then check the unmodified viewport bounds.
    if (area === dialog) {
      const moving = () =>
        area.evaluate((el) =>
          el
            .getAnimations()
            .some((animation) => animation.playState === 'running'),
        );
      ctx.measure(`${name} drawer moving before capture`, await moving());
      await expect.poll(moving).toBe(false);
    }
    await checkWidth(area);
    await checkWidth(page.locator('html'));
    const box = await area.boundingBox();
    expect(box).not.toBeNull();
    ctx.measure(
      `${name} fits width`,
      box.x >= -1 && box.x + box.width <= width + 1,
    );
    expect(box.x).toBeGreaterThanOrEqual(-1);
    expect(box.x + box.width).toBeLessThanOrEqual(width + 1);
    // Large lists may legitimately scroll. Always retain the whole viewport.
    await ctx.capture(name);
  }
  return { ...ctx, ...controls, next, write, filtered, last, unlock, evidence };
}

export async function run(ctx) {
  const flow = flows[ctx.scenario.id];
  if (flow) {
    await flow(orchestration(ctx));
    return;
  }
  const { page, expect, scenario, step, capture, calls, readFixture } = ctx;
  const {
    button,
    dialog,
    received,
    closed,
    select,
    locked,
    decoded,
    checkWidth,
  } = pipelineControls(ctx);
  const { id, steps, responses } = scenario;
  const startPanel = button('新建检测任务');
  const grantPanel = button('添加授权');
  const save = button('保存授权');
  const preview = button('预览画面');
  const start = button('启动检测');
  const review = button('变化事件');
  const rows = page.getByTestId('task');
  const grants = page.getByTestId('grant');
  const changes = page.getByTestId('change');
  const image = page.getByAltText('变化事件原图');
  const original = button('查看原图').first();
  const refresh = button('刷新任务');
  const cancel = button(/取\s*消/);
  const accessError = '访问权限已失效。请刷新页面确认当前授权。';
  const failed = '操作未确认，请稍后重试。';
  const noAccess = '当前没有可用模板或复核授权。请联系站点管理员。';
  const visible = async (text) =>
    expect(page.getByText(text, { exact: true })).toBeVisible();
  const verified = () => {
    received(...responses);
    for (const call of calls.filter((c) => c.id.startsWith('start'))) {
      expect(call.body).toEqual({
        ...calls.find((c) => c.id === 'preview').body,
        idempotencyKey: expect.stringMatching(/^[!-~]{1,128}$/),
      });
    }
  };
  async function fillGrant(account, right) {
    await select('授权账号', account);
    await select('设备', '北站');
    await select('通道', '东门');
    if (right === '使用模板') {
      await save.click();
      await visible('请至少选择一项权限。');
      await expect(dialog.getByRole('checkbox', { name: right })).toBeFocused();
    }
    await dialog.getByText(right, { exact: true }).click();
    await expect(dialog.getByRole('checkbox', { name: right })).toBeChecked();
    await expect(dialog.getByRole('alert')).toHaveCount(0);
    await checkWidth(dialog);
  }
  async function chooseChannel() {
    await select('检测通道', '北站 / 东门');
    await expect(dialog).toContainText('北站 / 东门');
  }
  async function previewFrame() {
    await preview.click();
    await decoded(page.getByAltText('单帧检测预览'));
    await expect(dialog).toContainText('置信度 91%');
    await expect(dialog).toContainText('耗时 126 毫秒');
    await expect(dialog).toContainText('有人');
    await expect(start).toBeEnabled();
    await checkWidth(dialog);
    expect(calls.some((c) => c.id.startsWith('start'))).toBe(false);
  }
  async function reviewOnly() {
    await expect(rows).toContainText('已停止');
    await expect(rows).toContainText('最近变化 · 有人 → 无人');
    await expect(grantPanel).toHaveCount(0);
    await expect(startPanel).toHaveCount(0);
    await expect(rows.getByRole('button')).toHaveCount(1);
    await review.click();
    await expect(dialog).toContainText('北站 / 东门');
    await expect(dialog).toContainText(
      readFixture('tasksReview').items[0].taskId,
    );
  }
  async function openImage() {
    await expect(changes).toHaveCount(2);
    await expect(changes.nth(0)).toContainText('有人 → 无人');
    await expect(changes.nth(1)).toContainText('无人 → 有人');
    await original.click();
    await decoded(image);
    await expect(image).toHaveAttribute('src', /^blob:/);
    await expect(changes.nth(0).locator('img')).toHaveCount(1);
    const evidence = readFixture('events').items[0];
    expect(calls.at(-1).path).toBe(
      `/api/api/v1/vision/pipeline-tasks/${evidence.taskId}/events/${evidence.eventId}/original`,
    );
    expect(calls.at(-1).query).toEqual({});
    await checkWidth(dialog);
  }
  if (id === 'admin') {
    await step(steps[0], async () => {
      await visible('待发布');
      await expect(startPanel).toHaveCount(0);
      await expect(grantPanel).toHaveCount(0);
      await button('发布模板').click();
      await visible('已发布');
      await visible('尚未给其他账号授权');
      await expect(refresh).toBeEnabled();
      await expect(startPanel).toBeEnabled();
      await visible('暂无检测任务');
      received(
        'templatesAdminEmpty',
        'publishAdmin',
        'templatesAdminFull',
        'grantsEmpty',
        'tasksEmpty',
      );
    });
    await step(steps[1], async () => {
      await grantPanel.click();
      await save.click();
      await visible('请选择账号、设备和通道。');
      await expect(dialog.getByLabel('授权账号')).toBeFocused();
      await fillGrant('东区巡检', '使用模板');
      await capture('grant', dialog);
      await locked(save, 'grant');
      await closed(grantPanel);
      await expect(grants).toHaveCount(1);
      await expect(grants).toContainText('使用模板');
      await expect(grants).not.toContainText('复核事件');
    });
    await step(steps[2], async () => {
      await grantPanel.click();
      await fillGrant('西区巡检', '复核事件');
      await save.click();
      await closed(grantPanel);
      await expect(grants).toHaveCount(2);
      await expect(grants.last()).toContainText('账号 32');
      await expect(grants.last()).toContainText('复核事件');
      await expect(grants.last()).not.toContainText('使用模板');
      await capture('roles', grants.first().locator('..'));
    });
    await step(steps[3], async () => {
      const revoke = button('撤销授权').first();
      await revoke.click();
      await cancel.click();
      await expect(button('确认撤销')).toBeHidden();
      expect(calls.some((c) => c.id === 'revoke')).toBe(false);
      await revoke.click();
      await button('确认撤销').click();
      await expect(grants).toHaveCount(1);
      await expect(grants).toContainText('账号 32');
      await revoke.click();
      await button('确认撤销').click();
      await visible('尚未给其他账号授权');
    });
    await step(steps[4], async () => {
      await refresh.click();
      await expect(rows).toContainText('最近变化 · 有人 → 无人');
      await expect(startPanel).toBeEnabled();
      await expect(grantPanel).toBeEnabled();
      await expect(button(/暂\s*停/)).toBeEnabled();
      await expect(button(/^停\s*止$/)).toBeEnabled();
      await review.click();
      await openImage();
      await button('关闭原图').click();
      await page.keyboard.press('Escape');
      await closed(review);
      verified();
    });
  } else if (id === 'operate') {
    await step(steps[0], async () => {
      await visible('暂无检测任务');
      await expect(grantPanel).toHaveCount(0);
      await startPanel.press('Enter');
      await preview.click();
      await visible('请选择一条在线通道。');
      await expect(dialog.getByLabel('检测通道')).toBeFocused();
      await page.keyboard.press('Escape');
      await closed(startPanel);
      received('templates', 'tasksEmpty', 'channels');
    });
    await step(steps[1], async () => {
      await startPanel.click();
      await chooseChannel();
      await previewFrame();
      await capture('preview', dialog);
      await locked(start, 'start');
      await closed(startPanel);
      await expect(rows).toHaveCount(1);
      await expect(rows).toContainText('已受理');
      await expect(rows).toContainText('等待首次分析');
      await expect(rows).not.toContainText('无人');
      await expect(review).toHaveCount(0);
      await expect(rows).not.toContainText('最近变化');
    });
    await step(steps[2], async () => {
      await refresh.click();
      await expect(rows).toContainText('运行中');
      await expect(rows).toContainText('等待首次分析');
      await refresh.click();
      await expect(rows).toContainText('最近有效分析 · 无人');
      const last = await rows.locator('time').innerText();
      await refresh.click();
      await expect(rows).toContainText('降级');
      await expect(rows).toContainText('分析暂时不可用');
      await expect(rows).toContainText('最近有效分析 · 无人');
      await expect(rows.locator('time')).toHaveText(last);
      await capture('degraded', rows);
    });
    await step(steps[3], async () => {
      await button(/暂\s*停/).click();
      await visible('已暂停');
      await button(/恢\s*复/).click();
      await visible('运行中');
      await button(/^停\s*止$/).click();
      await button('确认停止').click();
      await visible('停止中');
      await expect(rows.getByRole('button')).toHaveCount(0);
      await refresh.click();
      await visible('已停止');
      expect(
        calls.filter((c) => c.id === 'control').map((c) => c.body.action),
      ).toEqual(['PAUSE', 'RESUME', 'STOP']);
      verified();
    });
  } else if (id === 'retry') {
    await step(steps[0], async () => {
      await startPanel.click();
      const channel = dialog.getByLabel('检测通道');
      await expect(channel).toBeEnabled();
      await channel.press('ArrowDown');
      await expect(
        page.locator('.ant-select-item-option-disabled'),
      ).toContainText('离线');
      await dialog.getByText('人员出现检测', { exact: true }).click();
      await cancel.click();
      await closed(startPanel);
    });
    await step(steps[1], async () => {
      await startPanel.click();
      await chooseChannel();
      await preview.click();
      await visible(failed);
      await expect(start).toHaveCount(0);
      await expect(dialog).toContainText('北站 / 东门');
      await previewFrame();
    });
    await step(steps[2], async () => {
      await locked(start, 'start503');
      await visible(failed);
      await expect(start).toBeEnabled();
      await capture('retry', dialog);
      await locked(start, 'start');
      await closed(startPanel);
      await expect(rows).toContainText('已受理');
      expect(calls.find((c) => c.id === 'start503').body).toEqual(
        calls.find((c) => c.id === 'start').body,
      );
      verified();
    });
  } else if (id === 'review') {
    await step(steps[0], async () => {
      await reviewOnly();
      await expect(dialog).toContainText('暂无变化事件');
      await expect(original).toHaveCount(0);
    });
    await step(steps[1], async () => {
      await button('刷新事件').click();
      await openImage();
      await button('实际大小').click();
      await button('适应窗口').click();
      await capture('image', dialog);
    });
    await step(steps[2], async () => {
      await button('关闭原图').click();
      await expect(image).toHaveCount(0);
      await original.click();
      await visible('原图已过期，事件记录仍可查看。');
      await expect(changes).toHaveCount(2);
      await expect(image).toHaveCount(0);
      await button('刷新事件').click();
      await expect(changes.first()).toContainText('原图准备中');
      await expect(changes.first().getByRole('button')).toHaveCount(0);
      await page.keyboard.press('Escape');
      await closed(review);
      verified();
    });
  } else if (id === 'revoke') {
    await step(steps[0], async () => {
      await reviewOnly();
      await openImage();
      await button('关闭原图').click();
    });
    await step(steps[1], async () => {
      await original.click();
      await expect(dialog).toBeHidden();
      await visible(accessError);
      await expect(image).toHaveCount(0);
      await expect(rows).toHaveCount(0);
      await expect(review).toHaveCount(0);
      await capture('denied', page.getByRole('alert'));
      await button('刷新页面').click();
      await visible(noAccess);
      verified();
    });
  } else if (id === 'empty') {
    await step(steps[0], async () => {
      await visible(failed);
      await expect(startPanel).toHaveCount(0);
      await button('刷新页面').click();
      await visible(noAccess);
      await expect(grantPanel).toHaveCount(0);
      await expect(review).toHaveCount(0);
      await capture('empty', page.locator('.ant-empty'));
      verified();
    });
  } else throw new Error('Unexpected scenario');
}
