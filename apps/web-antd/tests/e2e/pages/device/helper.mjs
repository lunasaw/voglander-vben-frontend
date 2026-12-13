export function controls({ page, expect, calls }) {
  const dialog = page.getByRole('dialog');
  const grid = page.locator('.vxe-grid');
  const rows = grid.locator('.vxe-table--main-wrapper .vxe-body--row');
  const button = (name, root = page) => root.getByRole('button', { name });
  const text = (value, root = page) =>
    root.getByText(value, { exact: true }).first();
  const received = async (...ids) => {
    await expect.poll(() => calls.map((call) => call.id)).toEqual(ids);
  };
  const pair = async (one, two) => {
    await expect(rows).toHaveCount(2);
    await expect(rows.first()).toContainText(one);
    await expect(rows.last()).toContainText(two);
  };
  const denied = async (target) => {
    await target.click();
    const toast = text('您没有执行该操作的权限');
    await expect(toast).toBeVisible();
    await expect(dialog).toHaveCount(0);
    return toast;
  };
  return { dialog, grid, rows, button, text, received, pair, denied };
}

export async function search(
  ctx,
  one,
  two,
  value,
  auto = false,
  inputIndex = 0,
) {
  const { expect, capture, step, calls } = ctx;
  const { grid, rows, button, pair } = controls(ctx);
  const input = grid.locator('input.ant-input').nth(inputIndex);
  const table = grid.locator('.vxe-table--main-wrapper');
  const toggle = grid.locator('.vxe-icon-search');
  let bounds;
  await step('首屏两条，第二页仅余一条', async () => {
    await pair(one, two);
    await grid.locator('.vxe-pager--next-btn').click();
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText(two);
  });
  await step('筛选后回第一页且无匹配', async () => {
    await input.fill(value);
    if (!auto) await button(/搜\s*索|查\s*询/, grid).click();
    await expect.poll(() => calls.at(-1)?.id).toBe('empty');
    await expect(rows).toHaveCount(0);
    const empty = grid.locator('.vxe-table--empty-content:visible');
    await expect(empty).toHaveText('暂无数据');
    if (ctx.scenario.params?.collapseForEmpty) {
      await toggle.click();
      await expect(input).toBeHidden();
    }
    await capture('empty', table);
    if (
      ctx.scenario.id === 'empty-clipped' ||
      ctx.scenario.params?.collapseForEmpty
    ) {
      const bottom = await empty.evaluate((root) => {
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        while (walker.nextNode()) {
          if (walker.currentNode.textContent.trim() !== '暂无数据') continue;
          const range = document.createRange();
          range.selectNodeContents(walker.currentNode);
          return range.getBoundingClientRect().bottom;
        }
        throw new Error('未找到空态文案');
      });
      const box = await table.boundingBox();
      bounds = { bottom, limit: box.y + box.height };
      expect(bottom).toBeGreaterThan(box.y);
    }
    if (ctx.scenario.params?.collapseForEmpty) {
      expect(bounds.bottom).toBeLessThanOrEqual(bounds.limit);
      await toggle.click();
      await expect(input).toBeVisible();
    }
  });
  await step('重置清空条件并恢复首屏', async () => {
    await button(/重\s*置/, grid).click();
    await expect(input).toHaveValue('');
    await pair(one, two);
    expect(calls.filter(({ id }) => id === 'paged')).toHaveLength(2);
  });
  if (ctx.scenario.id === 'empty-clipped') {
    await step('记录空态文案和表格边界', async () => {
      ctx.measure('textBottom', bounds.bottom);
      ctx.measure('tableBottom', bounds.limit);
      expect(Number.isFinite(bounds.bottom)).toBe(true);
    });
    await step('空态文案底边未超出表格', async () => {
      await ctx.defect('empty-bottom', bounds.bottom <= bounds.limit, true);
    });
  }
}

export async function revealCell(page, expect, grid, target) {
  // The frozen columns cover the center of the grid on mobile.
  await target.scrollIntoViewIfNeeded();
  const cell = await target.boundingBox();
  const { x } = await grid.boundingBox();
  const center = x + 82;
  await page.mouse.move(center, cell.y + cell.height / 2);
  await page.mouse.wheel(Math.round(cell.x + cell.width / 2 - center), 0);
  await expect
    .poll(() =>
      target.evaluate((el) => {
        const rect = el.getBoundingClientRect();
        return el.contains(
          document.elementFromPoint(
            rect.x + rect.width / 2,
            rect.y + rect.height / 2,
          ),
        );
      }),
    )
    .toBe(true);
}
