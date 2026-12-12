export function ui({ page, expect, scenario, calls, step }) {
  const button = (name, area = page) => area.getByRole('button', { name });
  const text = (value) => page.getByText(value, { exact: true }).first();
  const grid = page.locator('.vxe-table').first();
  const drawer = page.getByRole('dialog').last();
  const seen = async (...values) => {
    for (const value of values) await expect(grid).toContainText(value);
    await expect(page.getByText('加载菜单中...', { exact: true })).toBeHidden();
  };
  const choose = async (select, option) => {
    await select.locator('.ant-select-selector').click();
    await page
      .locator('.ant-select-item-option:visible')
      .filter({ hasText: option })
      .click();
  };
  const called = async (id) =>
    expect.poll(() => calls.filter((c) => c.id === id).length).toBe(1);
  const next = (index, fn) => step(scenario.steps[index], fn);
  const action = (label, index = 0) =>
    page
      .locator('.vxe-table--fixed-right-wrapper .vxe-body--row')
      .nth(index)
      .getByText(label);
  return { button, text, grid, drawer, seen, choose, called, next, action };
}

export async function gridCase(
  ctx,
  first,
  second,
  placeholder,
  value = 'missing',
) {
  const { page, expect, scenario, capture } = ctx;
  const { next, grid, button, seen, called } = ui(ctx);
  if (scenario.id === 'page') {
    await next(0, async () => {
      await seen(first);
      await expect(grid).not.toContainText(second);
    });
    await next(1, async () => {
      await page
        .locator('.vxe-pager--num-btn')
        .filter({ hasText: /^2$/ })
        .click();
      await called('second');
      await seen(second);
      await expect(grid).not.toContainText(first);
      await capture('second', grid);
    });
    return;
  }
  await next(0, async () => {
    await seen(first, second);
    await page.getByPlaceholder(placeholder, { exact: true }).fill(value);
    if (value === 'absent') await button(/^(搜\s*索|查\s*询)$/).click();
    await called('empty');
    await expect(
      grid
        .locator('.vxe-table--empty-content:visible')
        .filter({ hasText: '暂无数据' })
        .first(),
    ).toBeVisible();
    await expect(grid).not.toContainText(first);
    await capture('empty', grid);
  });
  await next(1, async () => {
    await button(/重\s*置/).click();
    await seen(first, second);
    await expect(
      page.getByPlaceholder(placeholder, { exact: true }),
    ).toHaveValue('');
    expect(ctx.calls.findLast((c) => c.pollElapsedMs === undefined).id).toBe(
      'list',
    );
  });
}

export async function selectorBounds(ctx, first, second) {
  const { next, seen } = ui(ctx);
  const { page, expect, measure, capture, scenario, defect, width } = ctx;
  const select = page
    .locator('.ant-select')
    .filter({ hasText: '东区节点' })
    .first();
  await next(0, async () => {
    await seen(first, second);
    await expect(select).toBeVisible();
  });
  await next(1, async () => {
    const box = await select.boundingBox();
    expect(box.width).toBeGreaterThan(0);
    expect(box.x).toBeGreaterThanOrEqual(0);
    const right = box.x + box.width;
    measure('right', right);
    await capture('selector');
    await defect(scenario.checkpoint, right <= width, true);
  });
}
