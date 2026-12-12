export async function checkBounds(
  { expect, step, capture, defect, width, scenario, measure },
  target,
  filter,
  snapshot,
) {
  const inspect = (locator) =>
    locator.evaluate((node) => {
      const rect = node.getBoundingClientRect();
      const containers = [];
      let parent = node.parentElement;
      while (parent) {
        if (
          parent.scrollWidth > parent.clientWidth + 1 &&
          /(auto|scroll)/.test(getComputedStyle(parent).overflowX)
        )
          containers.push([
            parent.tagName,
            parent.clientWidth,
            parent.scrollWidth,
            Math.round(parent.scrollLeft),
          ]);
        parent = parent.parentElement;
      }
      return {
        x: Math.round(rect.x),
        width: Math.round(rect.width),
        containers,
      };
    });
  const box = await inspect(target);
  const field = await inspect(filter);
  await step('核对容器、筛选区及祖先横滚尺寸', async () => {
    for (const [key, metric] of Object.entries({
      target: box,
      filter: field,
    })) {
      measure(`${key}Width`, metric.width);
      measure(`${key}X`, metric.x);
      measure(`${key}ScrollParents`, metric.containers.length);
      for (const [i, [, client, scroll, left]] of metric.containers.entries()) {
        measure(`${key}Parent${i}Width`, client);
        measure(`${key}Parent${i}ScrollWidth`, scroll);
        measure(`${key}Parent${i}Left`, left);
      }
    }
    expect(box.width).toBeGreaterThan(0);
    expect(field.width).toBeGreaterThan(0);
    await expect(target).toBeVisible();
    await expect(filter).toBeVisible();
    await capture(snapshot);
  });
  await step(scenario.step, async () => {
    await defect(scenario.checkpoint, box.width <= width, true);
  });
}

export async function paging(context, kind) {
  const { page, expect, step, capture } = context;
  const asset = kind === 'asset';
  const pager = page.locator(asset ? '.asset-page__pagination' : '.vxe-pager');
  const first = page.getByText('首页采样', { exact: true }).first();
  const active = pager.locator(
    asset ? '.ant-pagination-item-active' : '.vxe-pager--num-btn.is--active',
  );
  await step('核对首页记录并翻至下一页', async () => {
    await expect(first).toBeVisible();
    await pager
      .locator(asset ? '.ant-pagination-next' : '.vxe-pager--next-btn')
      .click();
    await expect(
      page.getByText('末页采样', { exact: true }).first(),
    ).toBeVisible();
    await expect(first).toHaveCount(0);
    await expect(active).toHaveText('2');
    await expect(active).toBeInViewport();
    if (!kind) await capture('next', pager);
  });
  if (kind)
    await checkBounds(
      context,
      pager,
      page.locator(asset ? '.asset-page__query' : '.vxe-grid form'),
      'next',
    );
}
