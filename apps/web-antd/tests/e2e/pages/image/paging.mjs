import { readyGrid } from '../../page-grid.mjs';

// Preserve failure geometry without moving the pager or reading page text.
async function recordClipping(active, measure) {
  const info = await active.evaluateAll(async (buttons) => {
    if (buttons.length !== 1) return { count: buttons.length };
    const button = buttons[0];
    const content = button.closest('[data-layout-region="page-content"]');
    const intersection = await new Promise((done) => {
      const observer = new IntersectionObserver(([entry]) => {
        observer.disconnect();
        const { x, y, width, height } = entry.boundingClientRect;
        done({
          x,
          y,
          width,
          height,
          ratio: entry.intersectionRatio,
          visibleWidth: entry.intersectionRect.width,
          visibleHeight: entry.intersectionRect.height,
        });
      });
      observer.observe(button);
    });
    return content
      ? {
          ...intersection,
          scrollLeft: content.scrollLeft,
          scrollTop: content.scrollTop,
          scrollWidth: content.scrollWidth,
          clientWidth: content.clientWidth,
        }
      : intersection;
  });
  for (const [key, value] of Object.entries(info))
    measure(`active-${key}`, value);
}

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
    const next = pager.locator(
      asset ? '.ant-pagination-next' : '.vxe-pager--next-btn',
    );
    if (kind === 'collection') {
      await expect(active).toHaveText('1');
      await readyGrid(context, next, 3, 2);
    }
    await next.click();
    await expect(
      page.getByText('末页采样', { exact: true }).first(),
    ).toBeVisible();
    await expect(first).toHaveCount(0);
    await expect(active).toHaveText('2');
    try {
      await expect(active).toBeInViewport();
    } catch (error) {
      if (kind === 'collection') await recordClipping(active, context.measure);
      throw error;
    }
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
