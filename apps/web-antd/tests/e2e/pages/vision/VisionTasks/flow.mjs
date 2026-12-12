import { controls } from '../helper.mjs';

export async function run(ctx) {
  const { page, expect, step, capture, width, calls, release } = ctx;
  const { button, visible, decoded, writes, id } = controls(ctx);
  const trigger = button('+ 新建任务');
  const drawer = page.getByRole('dialog');
  const submit = button('发起检测');
  const snapshot = button(/在线快照/);
  if (id === 'readonly')
    return step('切换计划模式，读取拒绝后恢复只读空态', async () => {
      await expect(trigger).toBeVisible();
      await expect
        .poll(() => calls.some((c) => c.id === 'channels'))
        .toBe(true);
      await button('Python 任务计划').click();
      const list = page.locator('.plan-list');
      await visible('当前账号不能查看视觉计划。');
      await expect(button('新建计划')).toHaveCount(0);
      await capture('denied', list);
      await button('刷新计划').click();
      await visible('当前账号仅可查看计划。');
      await visible('暂无已保存计划。');
      await expect(button('新建计划')).toHaveCount(0);
      writes();
      await capture('readonly', list);
      const geometry = await list.evaluate((section) => {
        const scroller = section.closest('[data-layout-region="page-content"]');
        const bounds = scroller.getBoundingClientRect();
        const title = section.querySelector('header').getBoundingClientRect();
        const messages = [...section.querySelectorAll('p.helper')];
        return {
          height: scroller.clientHeight,
          scrollHeight: scroller.scrollHeight,
          titleVisible: title.top < bounds.bottom && title.bottom > bounds.top,
          offsets: messages.map((message) =>
            Math.round(message.getBoundingClientRect().top - bounds.bottom),
          ),
        };
      });
      ctx.measure('height', geometry.height);
      ctx.measure('scrollHeight', geometry.scrollHeight);
      geometry.offsets.forEach((offset, i) => ctx.measure(`line-${i}`, offset));
      expect(geometry.titleVisible).toBe(true);
      expect(geometry.offsets).toHaveLength(2);
      const clipped =
        geometry.height < geometry.scrollHeight &&
        geometry.offsets.every((top) => top >= 0);
      const visibleMessages = geometry.offsets.every((top) => top < 0);
      expect(clipped || visibleMessages).toBe(true);
      await ctx.defect('plan-feedback-visible', !clipped, true);
    });
  async function open() {
    await trigger.click();
    await expect(snapshot).toBeFocused();
    await expect(snapshot).toHaveAttribute('aria-pressed', 'true');
    await expect(drawer).toContainText('橙衣角色 A');
    await expect(drawer).toContainText('全部授权合成机位');
  }
  async function closed() {
    await expect(drawer).toBeHidden();
    await expect(trigger).toBeFocused();
  }
  await step('检查空工作台与模板默认值', async () => {
    await visible('天眼 · 视觉任务');
    await expect(
      page.locator('.mission-hint').filter({ hasText: '尚无事件' }),
    ).toBeVisible();
    await expect(button('Python 任务计划')).toHaveCount(0);
    await open();
  });
  if (id === 'keyboard')
    return step('键盘选择检测类型，确认不提交任务', async () => {
      const detector = drawer.getByLabel('检测类型');
      await snapshot.press('Tab');
      await expect(button(/持续观察/)).toBeFocused();
      await page.keyboard.press('Tab');
      await expect(button(/录像检索/)).toBeFocused();
      await page.keyboard.press('Tab');
      await expect(detector).toBeFocused();
      await page.keyboard.press('ArrowDown');
      await expect(detector).toHaveAttribute('aria-expanded', 'true');
      const active = page.locator(
        '.ant-select-dropdown:visible .ant-select-item-option-active',
      );
      await expect(active).toContainText('YOLO 人形检测');
      await page.keyboard.press('ArrowUp');
      await expect(active).toContainText('合成角色匹配');
      await expect(detector).toBeFocused();
      await expect(
        page.locator(
          '.ant-select-dropdown:visible .ant-select-item-option-content',
        ),
      ).toHaveCount(2);
      await active.evaluate(async (element) => {
        const popup = element.closest('.ant-select-dropdown');
        await Promise.allSettled(
          popup
            .getAnimations({ subtree: true })
            .map((animation) => animation.finished),
        );
      });
      await page.keyboard.press('ArrowDown');
      await expect(detector).toBeFocused();
      await expect(detector).toHaveAttribute('aria-expanded', 'true');
      await expect(active).toContainText('YOLO 人形检测');
      await page.keyboard.press('Enter');
      await expect(drawer).toContainText('人形检测仅识别人形');
      await expect(drawer.getByLabel('合成角色')).toHaveCount(0);
      await expect(detector).toHaveAttribute('aria-expanded', 'false');
      writes();
      await capture('person', drawer);
      await page.keyboard.press('Escape');
      await closed();
      writes();
    });
  if (id === 'validation')
    return step('首错聚焦、空闲退出与重开', async () => {
      await button(/录像检索/).press('Enter');
      await submit.click();
      const begin = drawer.getByLabel('开始时间');
      const end = drawer.getByLabel('结束时间');
      await expect(begin).toBeFocused();
      await expect(begin).toHaveAttribute('aria-invalid', 'true');
      await begin.fill('2026-01-15T11:30');
      await end.fill('2026-01-15T11:29');
      await submit.click();
      await expect(end).toBeFocused();
      await expect(end).toHaveAttribute('aria-invalid', 'true');
      await visible('请选择有效的过去录像时段');
      await capture('invalid', drawer);
      await page.keyboard.press('Escape');
      await closed();
      await open();
      await button(/取\s*消/).click();
      await closed();
      if (width === 1440) {
        await open();
        await page.mouse.click(40, 300);
        await closed();
      }
      writes();
    });
  await step('切换检测类型后选择蓝衣角色与南厅', async () => {
    async function select(field, label) {
      await drawer
        .locator('.ant-select-selector')
        .filter({ has: page.getByLabel(field) })
        .click();
      await page
        .locator('.ant-select-dropdown:visible .ant-select-item-option-content')
        .filter({ hasText: label })
        .click();
    }
    await select('检测类型', 'YOLO 人形检测');
    await expect(drawer).toContainText('人形检测仅识别人形');
    await expect(drawer.getByLabel('合成角色')).toHaveCount(0);
    await select('检测类型', '合成角色匹配');
    await select('合成角色', '蓝衣角色 B');
    await select('扫描机位', '南厅 · 000002');
    await drawer.getByText('检测与机位').click();
    await expect(drawer).toContainText('蓝衣角色 B');
    await expect(drawer).toContainText('南厅 · 000002');
    if (id === 'create') await capture('draft', drawer);
  });
  async function send(key) {
    const buttonBounds = await submit.boundingBox();
    await submit.click();
    await expect.poll(() => calls.filter((c) => c.id === key).length).toBe(1);
    await expect(drawer.locator('form.vision-create')).toHaveJSProperty(
      'inert',
      true,
    );
    await page.mouse.click(
      buttonBounds.x + buttonBounds.width / 2,
      buttonBounds.y + buttonBounds.height / 2,
    );
    await page.keyboard.press('Escape');
    if (width === 1440) await page.mouse.click(40, 300);
    await expect(drawer).toBeVisible();
    await release(key);
  }
  if (id === 'retry')
    await step('请求失败保留角色与机位并解锁', async () => {
      await send('reject');
      await visible('未能创建任务，请检查模板参数或稍后重试。');
      await expect(submit).toBeEnabled();
      await expect(drawer).toContainText('蓝衣角色 B');
      await expect(drawer).toContainText('南厅 · 000002');
      writes('reject');
      await capture('failed', drawer);
    });
  await step('提交后读回活动任务与命中证据', async () => {
    await send('create');
    await closed();
    writes(...(id === 'retry' ? ['reject', 'create'] : ['create']));
    await expect(page.locator('.mission-status')).toContainText(
      '南厅巡查 · 已完成 · run-01',
    );
    await decoded(page.getByAltText('事件原始截图'));
    await expect(page.locator('.mission-evidence-id')).toContainText(
      '11:58:02',
    );
    await expect(page.locator('[data-event-id="hit-2"]')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });
  await step('按游标加载历史并切换证据', async () => {
    await button('加载更早事件').click();
    await expect(page.locator('.task-tick')).toHaveCount(2);
    await button('上一条').click();
    await expect(page.locator('[data-event-id="hit-1"]')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(button('上一条')).toBeDisabled();
    await decoded(page.getByAltText('事件原始截图'), [400, 225]);
    await expect(page.locator('.mission-evidence-id')).toContainText(
      '11:58:01',
    );
    expect(
      calls
        .filter((call) => ['prior', 'shot'].includes(call.id))
        .map((call) => call.id),
    ).toEqual(['shot', 'prior']);
    await capture(
      'history',
      page.locator('.mission-timeline-panel .mission-section-title'),
    );
    await capture('selected', page.locator('.task-tick.selected'));
  });
  return undefined;
}
