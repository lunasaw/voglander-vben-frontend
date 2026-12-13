import { captureFeedback, controls } from '../helper.mjs';

export async function run(ctx) {
  const { page, expect, step, capture } = ctx;
  const { button, visible, writes, id } = controls(ctx);
  const probe = id === 'jump-overlay';
  const archived = id === 'archive' || probe;
  const layout = page.locator('#__vben_layout_scroll');
  const jump = button('跳到录像');
  let found;
  const create = button('创建任务');
  const begin = page.getByLabel('开始时间');
  const end = page.getByLabel('结束时间');
  const result = page
    .locator('.ant-card')
    .filter({ hasText: '处理进度与结果' });
  await step('读取归档范围和初始队列', async () => {
    await visible('尚未创建任务');
    await button('使用已有录像时间').click();
    await expect(begin).toHaveValue(/^2026-01-15T11:30/);
    await expect(end).toHaveValue(/^2026-01-15T11:40/);
    if (id === 'disabled') {
      await expect(create).toBeDisabled();
      await visible('请先在左侧「插件管理」启用分析插件');
      const form = page
        .locator('.ant-card-body')
        .filter({ hasText: '使用已有录像时间' })
        .locator('.form');
      if (ctx.width === 390) {
        await form.evaluate((el) =>
          el.scrollIntoView({ block: 'center', behavior: 'instant' }),
        );
        await expect(form).toBeInViewport({ ratio: 1 });
      }
      await capture('disabled', form);
    }
    writes();
  });
  if (id === 'disabled') return;
  const emptyState = async () => {
    await begin.fill('2026-01-15T11:45');
    await create.click();
    await visible(
      '选择有效的起止时间，结束时间不得晚于当前时间，单次最长一小时。',
    );
    writes();
    await capture('invalid', page.locator('.ant-card .ant-alert-error'));
    await button('使用已有录像时间').click();
    await create.click();
    await visible('已完整检索，没有命中');
    writes('none');
    if (probe) {
      await wheelToEnd();
      await expect(result.locator('.ant-empty')).toBeInViewport({ ratio: 1 });
      await expect(create).toBeInViewport({ ratio: 1 });
      ctx.measure('empty-scroll', await layout.evaluate((el) => el.scrollTop));
      await capture('empty');
    } else
      await captureFeedback(
        ctx,
        'empty',
        result.locator('.ant-empty'),
        result.getByText('已完整检索，没有命中', { exact: true }),
      );
  };
  const failedState = async () => {
    await create.click();
    await visible('合成索引不可用');
    await expect(create).toBeEnabled();
    writes('fail');
    await captureFeedback(
      ctx,
      'failed',
      result.locator('.ant-alert-error .ant-alert-message'),
    );
  };
  await step(
    archived ? '拒绝逆序区间，修正后无命中' : '处理失败并解锁',
    archived ? emptyState : failedState,
  );
  await step('原区间再查并定位第二秒', async () => {
    await create.click();
    await expect(result.locator('.hit')).toContainText('南侧大厅');
    await expect(page.locator('.queued')).toHaveCount(2);
    writes(archived ? 'none' : 'fail', 'create');
    if (probe) {
      found = await inspectJump('found');
      await page.mouse.click(found.centerX, found.centerY);
    } else {
      await expect(jump).toBeEnabled();
      // The offset after a previous result depends on whether the empty or
      // error message was visible. Scroll the new result fully into view
      // before opening the clip, keeping the real BackTop in the viewport.
      await jump.scrollIntoViewIfNeeded();
      await jump.evaluate((el) =>
        el.scrollIntoView({
          block: 'center',
          inline: 'nearest',
          behavior: 'instant',
        }),
      );
      await expect(jump).toBeInViewport({ ratio: 1 });
      await expect
        .poll(() =>
          jump.evaluate((el) => {
            const rect = el.getBoundingClientRect();
            return [
              rect.left + 4,
              rect.x + rect.width / 2,
              rect.right - 4,
            ].every((x) =>
              el.contains(
                document.elementFromPoint(x, rect.y + rect.height / 2),
              ),
            );
          }),
        )
        .toBe(true);
      if (id === 'archive')
        await capture('found', result.locator('.hit > div').first());
      await jump.click();
    }
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('定位到片段 2.00 秒');
    await expect
      .poll(() =>
        dialog
          .locator('video')
          .evaluate(
            (v) => v.readyState === 4 && !v.seeking && v.currentTime === 2,
          ),
      )
      .toBe(true);
    // Wait for the browser's native buffering indicator to disappear after seeking.
    await page.mouse.move(0, 0);
    const video = dialog.locator('video');
    let previous;
    let identical = 0;
    await expect
      .poll(
        async () => {
          // Only the centre contains the loading spinner. The native controls
          // and rounded corners are compared in the full dialog capture below.
          const { x, y, width, height } = await video.boundingBox();
          const frame = await page.screenshot({
            clip: {
              x: Math.floor(x + width / 2) - 48,
              y: Math.floor(y + height / 2) - 48,
              width: 96,
              height: 96,
            },
          });
          identical = previous?.equals(frame) ? identical + 1 : 0;
          previous = frame;
          return identical;
        },
        { timeout: 20_000, intervals: [200, 300, 500] },
      )
      .toBeGreaterThanOrEqual(3);
    await capture('video', dialog.locator('.ant-modal-content'));
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    if (probe) return;
    await page.locator('.queued').last().click();
    await visible(id === 'archive' ? '已完整检索，没有命中' : '合成索引不可用');
    await expect(result.locator('.hit')).toHaveCount(0);
  });
  if (probe)
    await step(ctx.scenario.resolvedDefect.subject, async () => {
      const returned = await inspectJump('returned');
      if (returned.sampleHitsTop) {
        await page.mouse.click(returned.sampleX, returned.sampleY);
        await expect.poll(() => layout.evaluate((el) => el.scrollTop)).toBe(0);
        await expect(page.getByRole('dialog')).toBeHidden();
        ctx.measure('sample-click-returned-to-top', true);
      }
      await wheelToEnd();
      // On macOS wheel overscroll moves the composited viewport even while
      // scrollTop is already clamped. Wait for the bounce to settle.
      await page.mouse.move(0, 0);
      let previous;
      let stable = 0;
      await expect
        .poll(
          async () => {
            const frame = await page.screenshot({
              animations: 'disabled',
              caret: 'hide',
            });
            stable = previous?.equals(frame) ? stable + 1 : 0;
            previous = frame;
            return stable;
          },
          { intervals: [150, 200, 300], timeout: 15_000 },
        )
        .toBeGreaterThanOrEqual(2);
      const bottom = await inspectJump('bottom');
      writes('none', 'create');
      expect(
        [found, returned, bottom].every((item) => item.sampleHitsJump),
      ).toBe(true);
    });

  async function wheelToEnd() {
    await page.mouse.move(ctx.width / 2, ctx.height / 2);
    await page.mouse.wheel(0, ctx.height);
    await expect
      .poll(() =>
        layout.evaluate(
          (el) => el.scrollHeight - el.clientHeight - el.scrollTop,
        ),
      )
      .toBeLessThanOrEqual(1);
  }

  async function inspectJump(name) {
    await expect(jump).toBeEnabled();
    await expect(jump).toBeInViewport({ ratio: 1 });
    await capture(name);
    const sample = await jump.evaluate((el) => {
      const viewport = el.closest('#__vben_layout_scroll');
      const top = document.querySelector('button.fixed.z-popup.rounded-full');
      const rect = el.getBoundingClientRect();
      const other = top?.getBoundingClientRect();
      const x = Math.max(rect.left, other?.left ?? rect.right);
      const y = Math.max(rect.top, other?.top ?? rect.bottom);
      const overlapWidth = Math.max(
        0,
        Math.min(rect.right, other?.right ?? x) - x,
      );
      const overlapHeight = Math.max(
        0,
        Math.min(rect.bottom, other?.bottom ?? y) - y,
      );
      const overlap = overlapWidth >= 1 && overlapHeight >= 1;
      const centerX = rect.left + rect.width / 2;
      const centerY = rect.top + rect.height / 2;
      const sampleX = overlap ? x + overlapWidth / 2 : centerX;
      const sampleY = overlap ? y + overlapHeight / 2 : centerY;
      const hit = document.elementFromPoint(sampleX, sampleY);
      return {
        scroll: viewport.scrollTop,
        scrollMax: viewport.scrollHeight - viewport.clientHeight,
        jumpLeft: rect.left,
        jumpTop: rect.top,
        jumpWidth: rect.width,
        jumpHeight: rect.height,
        topPresent: !!other,
        topLeft: other?.left ?? 0,
        topY: other?.top ?? 0,
        topWidth: other?.width ?? 0,
        topHeight: other?.height ?? 0,
        overlapWidth,
        overlapHeight,
        centerX,
        centerY,
        sampleX,
        sampleY,
        centerHitsJump: el.contains(
          document.elementFromPoint(centerX, centerY),
        ),
        sampleHitsJump: el.contains(hit),
        sampleHitsTop: Boolean(top?.contains(hit)),
      };
    });
    for (const [key, value] of Object.entries(sample))
      ctx.measure(`${name}-${key}`, value);
    expect(sample.centerHitsJump).toBe(true);
    expect(sample.sampleHitsJump || sample.sampleHitsTop).toBe(true);
    return sample;
  }
}
