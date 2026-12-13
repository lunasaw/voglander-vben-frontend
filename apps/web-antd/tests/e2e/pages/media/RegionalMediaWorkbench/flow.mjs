import { ui } from '../helper.mjs';

export async function run(ctx) {
  const { page, scenario, capture, expect, release, calls } = ctx;
  const { button, next, text, called } = ui(ctx);
  const policy = button('策略与拓扑');
  const runPlan = button('计算路由');
  const device = page.getByPlaceholder('国标或 ONVIF 设备 ID');
  const card = (title) =>
    page.locator('.ant-card').filter({
      has: page
        .locator('.ant-card-head-title')
        .getByText(title, { exact: true }),
    });
  const alert = (message) =>
    page.locator('.ant-alert').filter({ hasText: message });
  const route = async () => {
    await runPlan.click();
    await expect(text('命中设备归属区域')).toBeVisible();
    await expect(card('决策路径')).toContainText('node-A');
    await expect(card('候选节点')).toContainText('已选中');
    const decision = card('决策路径');
    if (ctx.width === 390) {
      // Use the same position after editing and after a read-only retry.
      await decision.scrollIntoViewIfNeeded();
      await decision.evaluate((node) =>
        node.scrollIntoView({ block: 'center', behavior: 'instant' }),
      );
      await expect(decision).toBeInViewport({ ratio: 1 });
    }
    await capture('route', decision);
  };
  if (scenario.id === 'disabled')
    return next(0, async () => {
      await expect(text('路由预演未启用')).toBeVisible();
      await expect(policy).toBeHidden();
      await expect(runPlan).toBeDisabled();
      await capture('disabled', alert('路由预演未启用'));
    });
  if (scenario.id === 'readonly') {
    await next(0, async () => {
      await expect(
        text('当前部署仅支持只读预演，不改变现有媒体路径。'),
      ).toBeVisible();
      await expect(policy).toBeHidden();
      await expect(runPlan).toBeDisabled();
    });
    await next(1, async () => {
      await device.fill('camera-1');
      await runPlan.click();
      const denial = alert('仅启用的站点管理员可以操作集群编排');
      await expect(denial).toBeVisible();
      await expect(device).toHaveValue('camera-1');
      await capture('denied', denial);
    });
    return next(2, route);
  }
  if (scenario.id === 'runtime') {
    await next(0, async () => {
      await button('会话与审计').click();
      await expect(text('当前没有区域会话')).toBeVisible();
      await expect(text('还没有策略变更记录')).toBeVisible();
    });
    return next(1, async () => {
      await button('刷新快照').click();
      await expect
        .poll(
          () =>
            calls.filter((c) => ['allocations', 'audit'].includes(c.id)).length,
        )
        .toBe(4);
      await expect(text('当前没有区域会话')).toBeVisible();
      await expect(text('还没有策略变更记录')).toBeVisible();
      const audit = card('策略变更审计');
      await audit.scrollIntoViewIfNeeded();
      await audit.evaluate((el) =>
        el.scrollIntoView({
          block: 'center',
          inline: 'nearest',
          behavior: 'instant',
        }),
      );
      await expect(audit).toBeInViewport({ ratio: 1 });
      if (ctx.width === 390) {
        const top = page.locator('button.fixed.z-popup.rounded-full');
        await expect(top).toBeVisible();
        await expect(top).toHaveCSS('opacity', '1');
        await expect(top).toHaveCSS('transform', 'none');
      }
      const message = text('还没有策略变更记录');
      await expect
        .poll(() =>
          message.evaluate((el) => {
            const range = document.createRange();
            range.selectNodeContents(el);
            const r = range.getBoundingClientRect();
            return (
              r.width > 0 &&
              [r.left + 1, r.right - 1].every((x) =>
                el.contains(document.elementFromPoint(x, r.y + r.height / 2)),
              )
            );
          }),
        )
        .toBe(true);
      await capture('runtime', audit);
    });
  }
  const toggle = page.getByRole('switch', { name: '启用区域调度' });
  const save = button('保存策略');
  const publish = async () => {
    await save.click();
    await button('确认保存').click();
  };
  await next(0, async () => {
    await policy.click();
    await expect(card('已发布区域拓扑')).toContainText('east');
    await expect(toggle).not.toBeChecked();
    await expect(save).toBeDisabled();
    await toggle.click();
    await expect(toggle).toBeChecked();
    const draft = card('调度策略');
    // The expanded warning moves the switch. Let the card settle, then
    // verify that both the revision and the draft control are in view.
    await expect(draft).toContainText('草稿基于修订 14');
    await draft.scrollIntoViewIfNeeded();
    await draft.evaluate((el) =>
      el.scrollIntoView({
        block: 'center',
        inline: 'nearest',
        behavior: 'instant',
      }),
    );
    await expect(draft).toBeInViewport({ ratio: 1 });
    await expect(toggle).toBeInViewport({ ratio: 1 });
    const revision = draft.getByText('草稿基于修订 14', { exact: true });
    await expect
      .poll(() =>
        revision.evaluate((el) => {
          const r = el.getBoundingClientRect();
          return el.contains(
            document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2),
          );
        }),
      )
      .toBe(true);
    await capture('draft', draft);
  });
  await next(1, async () => {
    await button('选路预演').click();
    await expect(alert('请先保存或放弃当前草稿')).toBeVisible();
    await button('放弃草稿').click();
    await button(/^放\s*弃$/).click();
    await expect(toggle).not.toBeChecked();
    await expect(save).toBeDisabled();
  });
  await next(2, async () => {
    await toggle.click();
    await publish();
    await called('reject');
    await expect(toggle).toBeDisabled();
    await release('reject');
    const failure = alert('保存未确认');
    await expect(failure).toBeVisible();
    await expect(toggle).toBeChecked();
    await expect(save).toBeEnabled();
    await capture('error', failure);
  });
  await next(3, async () => {
    await publish();
    await expect(text('策略已保存，修订 15。')).toBeVisible();
    await expect(save).toBeDisabled();
    await capture('saved', card('区域调度状态'));
    await button('选路预演').click();
    await device.fill('camera-1');
    await route();
    expect(calls.map((c) => c.id)).toEqual(scenario.responses);
  });
  return undefined;
}
