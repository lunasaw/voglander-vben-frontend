import { controls } from '../helper.mjs';

export async function run(ctx) {
  const { page, expect, step, capture } = ctx;
  const { button, visible, decoded, writes, id } = controls(ctx);
  const start = button('开始人脸检索');
  const panel = page.locator('.face-search');
  const open = button('打开天眼工作台');
  // Filtering the list can move the entire row behind the sticky tab bar.
  // Center it with native scrolling and verify both the input and selection.
  async function captureSelection(name) {
    await page
      .getByText('加载菜单中...', { exact: true })
      .waitFor({ state: 'hidden' });
    await page.evaluate(() => document.fonts.ready.then(() => true));
    await panel.scrollIntoViewIfNeeded();
    await panel.evaluate((el) =>
      el.scrollIntoView({
        block: 'center',
        inline: 'nearest',
        behavior: 'instant',
      }),
    );
    await expect(panel).toBeInViewport({ ratio: 1 });
    const search = page.getByLabel('搜索人脸');
    await expect(search).toBeVisible();
    if (name !== 'empty') {
      await expect(search).toHaveValue('橙衣');
      await expect(panel.locator('.actor-picked')).toHaveText('橙衣样本');
    }
    await expect
      .poll(() =>
        search.evaluate((el) => {
          const rect = el.getBoundingClientRect();
          return el.contains(document.elementFromPoint(rect.x + 6, rect.y + 4));
        }),
      )
      .toBe(true);
    await capture(name, panel);
  }

  await step('检查样本库及工作台入口', async () => {
    await visible('地图待配置');
    await expect(open).toHaveCount(id === 'route' ? 1 : 0);
    if (id === 'prepare') {
      await expect(start).toBeDisabled();
      await captureSelection('empty');
      await button('登记合成样本').click();
    }
    await decoded(page.getByAltText('橙衣样本'));
    await expect(panel.locator('.actor')).toHaveCount(2);
    await expect(panel.locator('.actor-picked')).toHaveText('青衣样本');
    await page.getByLabel('搜索人脸').fill('橙衣');
    await expect(panel.locator('.actor')).toHaveCount(1);
    await panel.locator('.actor').click();
    await expect(panel.locator('.actor-picked')).toHaveText('橙衣样本');
    await expect(start).toBeEnabled();
    if (id === 'prepare') {
      writes('prepare');
      await captureSelection('ready');
    } else if (id === 'route') await captureSelection('selection');
  });
  if (id === 'prepare') return undefined;
  if (id === 'recover') {
    const message = page.getByText('演练服务未启用或任务已经过期。', {
      exact: true,
    });
    await step('同一任务恢复后重新选择北门证据', async () => {
      await start.click();
      await expect(message).toBeVisible();
      await expect(page.locator('.route-step')).toHaveCount(0);
      await capture('interrupted', message);
      await expect
        .poll(() => ctx.calls.some((call) => call.id === 'resume'))
        .toBe(true);
      await ctx.release('resume');
      await expect(page.getByTestId('face-phase')).toHaveText(
        '另一机位重新命中',
      );
      await expect(panel.locator('.actor-picked')).toHaveText('橙衣样本');
      const timeline = page.getByRole('group', { name: '事件时间轴' });
      await expect(timeline.locator('.reacquired')).toContainText('东门');
      const img = page.locator('.evidence-frame img');
      await decoded(img);
      await timeline.locator('.locked').click();
      await expect(timeline.locator('.locked')).toContainText('北门');
      await decoded(img);
      await expect(page.getByText(/相似度 0\.901/)).toBeVisible();
      expect(
        ctx.calls
          .filter((call) =>
            ['east', 'interrupted', 'north', 'resume'].includes(call.id),
          )
          .map((call) => call.id),
      ).toEqual(['interrupted', 'resume', 'east', 'north']);
      writes('search');
      await capture('recovered', timeline);
    });
    return step('确认路线恢复后过期提示消失', async () => {
      await expect
        .poll(() => ctx.calls.some((call) => call.id === 'route'))
        .toBe(true);
      await page
        .locator('.face-shell .ant-alert-info')
        .scrollIntoViewIfNeeded();
      await capture('feedback');
      await ctx.defect('route-recovered', await message.count(), 0);
    });
  }
  if (id === 'retry')
    await step('失败后检查选择和重试入口', async () => {
      await start.click();
      const failure = page.locator('.face-shell .ant-alert-error');
      await expect(failure).toContainText('任务创建失败，请稍后重试。');
      await expect(panel.locator('.actor-picked')).toHaveText('橙衣样本');
      await expect(start).toBeEnabled();
      writes('fail');
      await capture('failed', failure);
    });
  await step('查看重新命中、盲区和首个锁定点', async () => {
    await start.click();
    await expect(page.getByTestId('face-phase')).toHaveText('另一机位重新命中');
    await expect(page.locator('.face-shell .ant-alert-error')).toHaveCount(0);
    const img = page.locator('.evidence-frame img');
    await decoded(img);
    await expect(page.getByText(/相似度 0\.978/)).toBeVisible();
    const timeline = page.getByRole('group', { name: '事件时间轴' });
    await expect(timeline.getByRole('button')).toHaveCount(3);
    await capture('events', timeline);
    await timeline.locator('.lost').click();
    await visible('盲区没有观测证据');
    await expect(img).toHaveCount(0);
    await timeline.locator('.locked').click();
    await expect(page.getByText(/相似度 0\.901/)).toBeVisible();
    await decoded(img);
    await button('打开原始截图').click();
    await decoded(page.getByAltText('未叠加检测框的原始抓拍'));
    await capture('raw', page.getByRole('dialog').locator('.ant-modal-body'));
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toBeHidden();
    writes(...(id === 'retry' ? ['fail', 'search'] : ['search']));
  });
  if (id === 'route')
    await step('转到合成视觉任务工作台', async () => {
      await open.click();
      await expect(page).toHaveURL(/\/synthetic-vision\/tasks$/);
      await visible('天眼 · 视觉任务');
      await expect(
        page.locator('.mission-hint').filter({ hasText: '尚无事件' }),
      ).toBeVisible();
      await capture('console', page.locator('.mission-context'));
    });
  return undefined;
}
