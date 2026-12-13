import { captureFeedback, controls } from '../helper.mjs';

export async function run(ctx) {
  const { page, expect, capture, step } = ctx;
  const { button, visible, decoded, writes, id } = controls(ctx);
  const scan = button('扫描在线机位');
  const north = page.locator('[data-camera="A"]');
  const south = page.locator('[data-camera="B"]');
  const card = page.locator('.ant-card').filter({ hasText: '抓拍证据' });
  await step('逐个选择机位，核对证据区域', async () => {
    await visible('在线 2');
    await north.click();
    await visible('北侧入口');
    await south.click();
    await visible('南侧大厅');
    await expect(south).toHaveClass(/focus/);
    writes();
    if (id === 'disabled') {
      await expect(scan).toBeDisabled();
      await visible('请先在左侧「插件管理」启用分析插件');
      // The last pin click scrolls the layout. Put the disabled action back
      // in view outside the sticky navigation and verify the rendered label.
      await scan.scrollIntoViewIfNeeded();
      await scan.evaluate((el) =>
        el.scrollIntoView({
          block: 'center',
          inline: 'center',
          behavior: 'instant',
        }),
      );
      await expect(scan).toBeInViewport({ ratio: 1 });
      await expect
        .poll(() =>
          scan.evaluate((el) => {
            const r = el.getBoundingClientRect();
            return [r.top + 3, r.bottom - 3].every((y) =>
              el.contains(document.elementFromPoint(r.x + r.width / 2, y)),
            );
          }),
        )
        .toBe(true);
      await capture('disabled', scan);
    } else if (id === 'focus') await capture('focus', south);
  });
  if (id === 'disabled') return undefined;
  if (id === 'retry')
    await step('确认南门抓拍失败', async () => {
      await scan.click();
      await visible('失败 1');
      await expect(south).toHaveAttribute('data-state', 'failed');
      await south.click();
      await visible('合成抓拍超时');
      await expect(scan).toBeEnabled();
      writes('start');
      await captureFeedback(ctx, 'failed', card.getByText('合成抓拍超时'));
    });
  if (id === 'evidence-width')
    return step('检查南门命中后证据卡和锁定标记的右界', async () => {
      await scan.click();
      await visible('命中 1');
      await decoded(page.getByAltText('南门当轮原始抓拍'), [192, 192]);
      await expect(south).toHaveAttribute('data-state', 'hit');
      const tag = card.getByText('已锁定', { exact: true });
      await expect(tag).toBeVisible();
      writes('retry');
      const right = await card.evaluate(
        (node) => node.getBoundingClientRect().right,
      );
      const tagRight = await tag.evaluate(
        (node) => node.getBoundingClientRect().right,
      );
      ctx.measure('cardRight', right);
      ctx.measure('tagRight', tagRight);
      expect(tagRight).toBeLessThanOrEqual(right);
      expect(right <= ctx.width).toBe(true);
      if (ctx.width === 390) {
        await card.evaluate((el) =>
          el.scrollIntoView({
            block: 'center',
            inline: 'nearest',
            behavior: 'instant',
          }),
        );
        const image = card.locator('.snapshot');
        await expect(image).toBeInViewport({ ratio: 1 });
        await expect
          .poll(() =>
            image.evaluate((el) => {
              const box = el.getBoundingClientRect();
              return el.contains(
                document.elementFromPoint(box.right - 10, box.bottom - 10),
              );
            }),
          )
          .toBe(true);
      }
      await capture('evidence', card);
    });
  await step('只有南门命中，切回北门不残留抓拍', async () => {
    await scan.click();
    await visible('命中 1');
    await expect(north).toHaveAttribute('data-state', 'miss');
    await expect(south).toHaveAttribute('data-state', 'hit');
    const image = page.getByAltText('南门当轮原始抓拍');
    await decoded(image, [192, 192]);
    const bounds = await image.boundingBox();
    expect(Math.abs(bounds.width - bounds.height)).toBeLessThan(1);
    await visible('96%');
    // A locator clipped exactly at the viewport bottom loses its final row.
    // Center the marked region for hit inspection. The independent
    // evidence-width case above measures the untouched card layout.
    const detection = card.locator('.detection');
    await detection.scrollIntoViewIfNeeded();
    await detection.evaluate((el) =>
      el.scrollIntoView({
        block: 'center',
        inline: 'center',
        behavior: 'instant',
      }),
    );
    await expect(detection).toBeInViewport({ ratio: 1 });
    const score = detection.getByText('96%', { exact: true });
    await expect(score).toBeInViewport({ ratio: 1 });
    await expect
      .poll(() =>
        detection.evaluate((el) => {
          const r = el.getBoundingClientRect();
          return (
            r.bottom < innerHeight &&
            r.top > 0 &&
            r.right < innerWidth &&
            r.left > 0
          );
        }),
      )
      .toBe(true);
    await capture('hit', detection);
    await north.click();
    await visible('北侧入口');
    await expect(card.locator('img')).toHaveCount(0);
    await visible('暂无抓拍画面');
    writes(...(id === 'retry' ? ['start', 'retry'] : ['retry']));
  });
  return undefined;
}
