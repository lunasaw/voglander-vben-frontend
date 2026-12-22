import { ui } from '../helper.mjs';
export async function run(ctx) {
  const { page, expect, scenario, release, capture } = ctx;
  const { next, button, text, called, choose } = ui(ctx);
  const card = (el) =>
    el.locator(
      'xpath=ancestor::*[contains(concat(" ", normalize-space(@class), " "), " ant-card ")][1]',
    );
  const search = page
    .getByPlaceholder('搜索配置项名称或值...')
    .filter({ visible: true });
  if (scenario.id === 'search') {
    const port = text('http.port');
    await next(0, async () => {
      await expect(text('source-A')).toBeVisible();
      await expect(port).toBeVisible();
      await expect(card(search)).toContainText('共 2 项配置');
    });
    return next(1, async () => {
      await search.fill('mediaServerId');
      await search.press('Enter');
      await expect(search).toHaveValue('mediaServerId');
      await capture('search', card(search));
      await expect(text('source-A')).toBeVisible();
      const visible = await port.isVisible();
      await expect(card(search)).toContainText(
        visible ? '共 2 项配置' : /找到\s*1\s*项/,
      );
      expect(!visible).toBe(true);
      await search.clear();
      await expect(port).toBeVisible();
      await expect(card(search)).toContainText('共 2 项配置');
    });
  }
  if (scenario.id === 'toolbar') {
    const refresh = button('刷新数据');
    await next(0, async () => {
      await expect(text('branch-A')).toBeVisible();
      await expect(refresh).toBeVisible();
      await expect(text('加载菜单中...')).toBeHidden();
    });
    return next(1, async () => {
      const box = await refresh.boundingBox();
      expect(box.width).toBeGreaterThan(0);
      expect(box.x).toBeGreaterThanOrEqual(0);
      ctx.measure('right', box.x + box.width);
      await capture('toolbar');
      expect(box.x + box.width <= ctx.width).toBe(true);
    });
  }
  if (scenario.id === 'parent') {
    await next(0, async () => {
      await button('node-A').first().click();
      await expect(page).toHaveURL(/media\/node\/detail\/node-A\?nodeName=/);
    });
    return next(1, async () => {
      await expect(text('branch-A')).toBeVisible();
      await expect(text('source-A')).toBeVisible();
      await capture(
        'overview',
        card(text('branch-A')).locator('.ant-descriptions-row').first(),
      );
    });
  }
  if (scenario.id === 'recover') {
    const failure = text('无法读取节点能力，请刷新重试');
    await next(0, async () => {
      await expect(text('branch-B')).toBeVisible();
      await expect(failure).toBeVisible();
      await capture('error', card(failure));
    });
    return next(1, async () => {
      await button('刷新数据').click();
      const api = text('/index/api/stream-B');
      await expect(api).toBeVisible();
      await expect(failure).toBeHidden();
      await capture('recovered', card(api));
    });
  }
  if (scenario.id === 'readonly') {
    return next(0, async () => {
      await text('source-A').dblclick();
      const error = text('您没有编辑节点配置的权限');
      await expect(error).toBeVisible();
      await expect(
        page.getByPlaceholder('请输入 general.mediaServerId'),
      ).toBeHidden();
      await capture('readonly', error);
    });
  }
  await next(0, async () => {
    await called('late');
    await expect(text('branch-A')).toBeVisible();
    await choose(page.locator('.ant-select').first(), '西区节点');
  });
  await next(1, async () => {
    await expect(page).toHaveURL(/media\/node\/detail\/node-B/);
    await expect(text('source-B')).toBeVisible();
    await release('late');
    await expect(text('branch-B')).toBeVisible();
  });
  await next(2, async () => {
    await expect(search).toHaveCount(1);
    await card(search).getByText('general', { exact: true }).click();
    await expect(card(search)).toContainText(/找到\s*1\s*项/);
    await expect(text('http.port')).toBeHidden();
    await text('source-B').dblclick();
    const input = page.getByPlaceholder('请输入 general.mediaServerId');
    await expect(input).toHaveValue('source-B');
    await input.fill('discard');
    await button(/取\s*消/, card(search)).click();
    await expect(input).toBeHidden();
    await expect(text('source-B')).toBeVisible();
    await expect(text('source-A')).toBeHidden();
    const restored = text('source-B');
    // The value cell is wider than the mobile viewport. Check the text itself.
    const scroller = card(search).locator('.ant-table-body');
    await scroller.hover();
    // A leftward wheel at the left edge can navigate back to node-A.
    const offset = await scroller.evaluate((el) => el.scrollLeft);
    if (offset > 0) await page.mouse.wheel(-Math.min(300, offset), 0);
    await expect
      .poll(() =>
        restored.evaluate((el) => {
          const range = document.createRange();
          range.selectNodeContents(el);
          const text = range.getBoundingClientRect();
          const clip = el.closest('.ant-table-body').getBoundingClientRect();
          return (
            text.width > 0 && text.left >= clip.left && text.right <= clip.right
          );
        }),
      )
      .toBe(true);
    await expect(page).toHaveURL(/media\/node\/detail\/node-B/);
    await capture('config', card(search));
  });
  return undefined;
}
