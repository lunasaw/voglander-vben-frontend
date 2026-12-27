import { checkPagerEdge } from '../../../page-grid.mjs';
import { controls, revealCell, search } from '../helper.mjs';

export async function run(ctx) {
  const { page, expect, scenario, capture, step, calls, origin } = ctx;
  const { grid, button, dialog, rows, pair } = controls(ctx);
  const identity = page.locator('.band-code');
  const stats = page.locator('.stat-val');
  const live = button('实时点播', grid);
  // Vben slides the route into view. Wait for the fonts, grid and menu before
  // using viewport coordinates for the real mouse wheel on narrow screens.
  const readyTable = async () => {
    await page
      .getByText('加载菜单中...', { exact: true })
      .waitFor({ state: 'hidden' });
    await page.evaluate(() => document.fonts.ready.then(() => true));
    await expect(grid.locator('.vxe-loading.is--visible')).toHaveCount(0);
    const table = grid.locator('.vxe-table--main-wrapper');
    const pager = grid.locator('.vxe-grid--pager-wrapper');
    await table.scrollIntoViewIfNeeded();
    await pager.scrollIntoViewIfNeeded();
    await expect(table).toBeInViewport({ ratio: 1 });
    // The outer wrapper has fractional padding. Verify all three controls
    // themselves, including the current page, in the actual viewport.
    await expect(pager).toBeVisible();
    const current = pager.locator('.vxe-pager--num-btn.is--active');
    await expect(current).toHaveText('1');
    for (const target of [
      pager.locator('.vxe-pager--prev-btn'),
      current,
      pager.locator('.vxe-pager--next-btn'),
    ]) {
      await expect(target).toBeInViewport({ ratio: 1 });
    }
  };

  // When Ant Spin starts, allow a paint inside the entering modal.
  // Freeze the five animations together before the delayed dots start.
  // The status and video can finish mounting while the modal settles.
  const watchSpin = () =>
    page.evaluateHandle(() => {
      const frames = new Map();
      function freeze(event) {
        const spin = event.target.closest(
          '.ant-modal [role="status"] .ant-spin',
        );
        if (
          !spin ||
          !event.target.matches('.ant-spin-dot-spin') ||
          frames.has(spin)
        )
          return;
        const animations = spin
          .getAnimations({ subtree: true })
          .filter((a) => a.effect?.getComputedTiming().iterations === Infinity);
        const frozen = animations.map((a) => ({ a, rate: a.playbackRate }));
        frames.set(
          spin,
          (async () => {
            await new Promise((done) =>
              requestAnimationFrame(() => requestAnimationFrame(done)),
            );
            for (const a of animations) a.pause();
            await Promise.all(animations.map((a) => a.ready));
            for (const a of animations) {
              a.playbackRate = 0;
              a.currentTime = 0;
            }
            return frozen;
          })(),
        );
      }
      document.addEventListener('animationstart', freeze, true);
      return { frames, freeze };
    });
  const captureLoading = async (name, watch) => {
    const content = dialog.locator('.ant-modal-content');
    const spinner = dialog.locator('[role="status"] .ant-spin');
    await expect(spinner).toBeVisible();
    await expect(spinner.locator('.ant-spin-dot-spin')).toHaveCount(1);
    await expect(spinner.locator('.ant-spin-dot-item')).toHaveCount(4);
    await expect
      .poll(() =>
        spinner.evaluate((root, state) => state.frames.has(root), watch),
      )
      .toBe(true);
    const handle = await spinner.evaluateHandle((root, state) => {
      document.removeEventListener('animationstart', state.freeze, true);
      return state.frames.get(root);
    }, watch);
    await watch.dispose();
    const verifyFrame = async () => {
      expect(
        await handle.evaluate(
          (frozen) =>
            frozen.length === 5 &&
            new Set(frozen.map(({ a }) => a.effect.target)).size === 5 &&
            frozen.every(
              ({ a }) =>
                a.effect.target.isConnected &&
                !a.pending &&
                a.playState === 'paused' &&
                a.playbackRate === 0 &&
                a.currentTime === 0,
            ),
        ),
      ).toBe(true);
    };
    try {
      await verifyFrame();
      await capture(name, content);
      await verifyFrame();
    } finally {
      await handle.evaluate((frozen) => {
        for (const { a, rate } of frozen) {
          a.playbackRate = rate;
          a.play();
        }
      });
      await handle.dispose();
    }
  };

  // Reopen filters as a user before comparing the table or opening a player.
  // VXE initially measures the pager and form on separate render passes.
  async function checkFilters() {
    await readyTable();
    const toggle = grid.locator('.vxe-icon-search');
    const field = grid.locator('input.ant-input').first();
    await expect(field).toBeVisible();
    const table = grid.locator('.vxe-table--main-wrapper');
    const initial = await table.boundingBox();
    await toggle.click();
    await expect(field).toBeHidden();
    await expect
      .poll(async () => {
        const box = await table.boundingBox();
        return box.height;
      })
      .toBeGreaterThan(initial.height);
    const expanded = await table.boundingBox();
    await toggle.click();
    await expect(field).toBeVisible();
    await expect
      .poll(async () => {
        const box = await table.boundingBox();
        return box.height;
      })
      .toBeLessThan(expanded.height);
    await readyTable();
    await pair('东门', '西门');
  }

  // On narrow screens the fixed checkbox and action columns leave one
  // scrollable strip. Center the full label and link text in that strip.
  const showName = async (name) => {
    await readyTable();
    const row = rows.first();
    const label = row.getByText(name, { exact: true });
    await expect(label).toBeVisible();
    if (ctx.width !== 390) return;
    const left = await grid
      .locator('.vxe-table--fixed-left-wrapper')
      .boundingBox();
    const right = await grid
      .locator('.vxe-table--fixed-right-wrapper')
      .boundingBox();
    const center = (left.x + left.width + right.x) / 2;
    const targets = [label];
    if (name === '南门') {
      const link = row.getByText('实时点播', { exact: true });
      await expect(link).toBeVisible();
      targets.push(link);
    }
    const textBox = (el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      const { x, y, width, height } = range.getBoundingClientRect();
      return { x, y, width, height };
    };
    const box = await label.evaluate(textBox);
    await page.mouse.move(center, box.y + box.height / 2);
    await expect
      .poll(async () => {
        const first = await label.evaluate(textBox);
        const last = await targets.at(-1).evaluate(textBox);
        const delta = Math.round((first.x + last.x + last.width) / 2 - center);
        if (delta !== 0) await page.mouse.wheel(delta, 0);
        return Math.abs(delta); // Math.round(-0.5) yields -0, which is already centered.
      })
      .toBe(0);
    for (const target of targets) {
      const rect = await target.evaluate(textBox);
      expect(rect.x).toBeGreaterThanOrEqual(left.x + left.width);
      expect(rect.x + rect.width).toBeLessThanOrEqual(right.x);
      expect(
        await target.evaluate(
          (el, r) =>
            [r.x + 1, r.x + r.width - 1].every((x) =>
              el.contains(document.elementFromPoint(x, r.y + r.height / 2)),
            ),
          rect,
        ),
      ).toBe(true);
    }
  };

  if (scenario.id === 'search') return search(ctx, '东门', '西门', '空门');
  await step('直达隐藏页面核对设备和全量统计', async () => {
    await expect(identity).toHaveText('device-A');
    await expect(stats).toHaveText(['2', '2', '0']);
  });
  if (scenario.id === 'reload') {
    let feedback;
    await step('通道请求失败后重载恢复同设备', async () => {
      await expect
        .poll(() => calls.some(({ id }) => id === 'failure'))
        .toBe(true);
      const response = page.waitForResponse(
        (res) =>
          res.url().includes('/deviceChannel/getPage?') &&
          new URL(res.url()).searchParams.get('size') === '20',
      );
      const feedbackWindow = await page.evaluateHandle(watchChannelFeedback);
      expect(await feedbackWindow.evaluate((value) => value.seen())).toBe(
        false,
      );
      await ctx.release('failure');
      const failedResponse = await response;
      await failedResponse.finished();
      await expect(grid.locator('.vxe-loading.is--visible')).toHaveCount(0);
      await expect(rows).toHaveCount(0);
      const empty = grid.locator('.vxe-table--empty-content:visible');
      await expect(empty).toHaveText('暂无数据');
      await capture('failed', grid.locator('.vxe-table--main-wrapper'));
      feedback = await feedbackWindow.evaluate((value) => value.stop());
      await feedbackWindow.dispose();
      ctx.measure('error-feedback-shown', feedback);
      await button(/搜\s*索/, grid).click();
      await expect(identity).toHaveText('device-A');
      await pair('东门', '西门');
      await expect(stats).toHaveText(['2', '2', '0']);
      await showName('东门');
      await capture('recovered', grid.locator('.vxe-table--main-wrapper'));
    });
    return step('列表读取失败须显示失败反馈', async () => {
      expect(feedback).toBe(true);
    });
  }
  await pair('东门', '西门');
  if (scenario.id === 'pager-edge') {
    return checkPagerEdge(ctx, 2, async () => {
      await expect(live).toHaveCount(0);
      await expect(button(/删\s*除/, grid)).toHaveCount(0);
      await expect(rows.first()).toContainText('34020000001320000001');
    });
  }
  if (scenario.id === 'read-only') {
    return step('只读用户无播放或删除按钮', async () => {
      await expect(live).toHaveCount(0);
      await expect(button(/删\s*除/, grid)).toHaveCount(0);
      await expect(rows.first()).toContainText('34020000001320000001');
      await checkFilters();
      await expect(live).toHaveCount(0);
      await expect(button(/删\s*除/, grid)).toHaveCount(0);
      await showName('东门');
      await capture('denied', grid.locator('.vxe-table--main-wrapper'));
    });
  }
  const late = scenario.id === 'late';
  const session = scenario.id === 'release';
  const mediaCalls = () =>
    calls.filter((call) => call.path.includes('/live/')).map((call) => call.id);
  if (late) {
    await step('关闭等待中的点播，迟到成功回执仍释放一次', async () => {
      await checkFilters();
      if (ctx.width === 390) await revealCell(page, expect, grid, live.first());
      const watch = await watchSpin();
      await live.first().click();
      await expect.poll(mediaCalls).toEqual(['lateOne']);
      await expect(dialog).toContainText('正在等待设备和媒体服务');
      await captureLoading('waiting', watch);
      await dialog.locator('.ant-modal-close').click();
      await expect(dialog).toBeHidden();
      await ctx.release('lateOne');
      await expect.poll(mediaCalls).toEqual(['lateOne', 'stopOne']);
    });
    await step('再次点播等待新会话', async () => {
      await live.first().click();
      await expect.poll(mediaCalls).toEqual(['lateOne', 'stopOne', 'lateTwo']);
      await expect(dialog).toContainText('正在等待设备和媒体服务');
    });
  } else if (session) {
    await step('获取东门会话，关闭预览后只释放原会话一次', async () => {
      await checkFilters();
      if (ctx.width === 390) await revealCell(page, expect, grid, live.first());
      const watch = await watchSpin();
      await live.first().click();
      await expect(dialog.locator('.ant-modal-title')).toHaveText('东门');
      await expect.poll(mediaCalls).toEqual(['startOne', 'offerOne']);
      await expect(dialog).toContainText('正在建立 WebRTC 连接');
      await expect(dialog.locator('video')).toBeVisible();
      await captureLoading('connecting', watch);
      await dialog.locator('.ant-modal-close').click();
      await expect(dialog).toBeHidden();
      await expect
        .poll(mediaCalls)
        .toEqual(['startOne', 'offerOne', 'stopOne']);
      await ctx.release('offerOne');
    });
    await step('再次点播分配第二个会话', async () => {
      await live.first().click();
      await expect
        .poll(mediaCalls)
        .toEqual(['startOne', 'offerOne', 'stopOne', 'startTwo', 'offerTwo']);
      await expect(dialog).toContainText('正在建立 WebRTC 连接');
      for (const call of calls.filter(({ id }) => id.startsWith('offer'))) {
        expect(
          typeof call.body.sdp === 'string' &&
            call.body.sdp.includes('m=video'),
        ).toBe(true);
      }
    });
  } else
    await step('东门预览精确提交设备和通道，403 显示可重试提示', async () => {
      await checkFilters();
      if (ctx.width === 390) await revealCell(page, expect, grid, live.first());
      await live.first().click();
      await expect(dialog.locator('.ant-modal-title')).toHaveText('东门');
      await expect(
        dialog.locator('video[aria-label="通道视频"]'),
      ).toBeVisible();
      await expect(dialog).toContainText('没有播放权限');
      await expect(button('重新连接', dialog)).toBeEnabled();
      await capture('preview', dialog.locator('.ant-modal-content'));
    });
  await step('同一标签切到设备 B 不保留 A 预览和列表', async () => {
    await page.goto(`${origin}/#/device/channel/device-B`);
    await expect(dialog).toBeHidden();
    await expect(identity).toHaveCount(1);
    await expect(identity).toHaveText('device-B');
    await expect(stats).toHaveText(['1', '1', '0']);
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText('南门');
    await expect(rows.first()).not.toContainText('东门');
    if (late) {
      await ctx.release('lateTwo');
      await expect
        .poll(mediaCalls)
        .toEqual(['lateOne', 'stopOne', 'lateTwo', 'stopTwo']);
    } else if (session) {
      await expect
        .poll(mediaCalls)
        .toEqual([
          'startOne',
          'offerOne',
          'stopOne',
          'startTwo',
          'offerTwo',
          'stopTwo',
        ]);
      await ctx.release('offerTwo');
    } else {
      expect(mediaCalls()).toEqual(['preview']);
    }
    await showName('南门');
    await capture('switched', grid.locator('.vxe-table--main-wrapper'));
  });
  return undefined;
}

// Start while the response is held. A transient toast can disappear before
// the grid, menu message and screenshot settle. Keep a boolean, never its text.
export function watchChannelFeedback() {
  let seen = false;
  let frame;
  function scan() {
    if (seen) return;
    const walker = document.createTreeWalker(
      document.body,
      NodeFilter.SHOW_TEXT,
    );
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (
        !/查询失败|加载失败|请求失败|服务器错误|加载出错|获取通道失败|通道.{0,8}失败/.test(
          node.textContent,
        )
      )
        continue;
      const parent = node.parentElement;
      if (
        !parent?.checkVisibility({
          opacityProperty: true,
          visibilityProperty: true,
        })
      )
        continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      if (
        [...range.getClientRects()].some(
          (rect) =>
            rect.width > 0 &&
            rect.height > 0 &&
            rect.top < innerHeight &&
            rect.bottom > 0 &&
            rect.right > 0 &&
            rect.left < innerWidth,
        )
      ) {
        seen = true;
        return;
      }
    }
  }
  function sample() {
    scan();
    if (!seen) frame = requestAnimationFrame(sample);
  }
  const observer = new MutationObserver(scan);
  observer.observe(document.body, {
    childList: true,
    subtree: true,
    characterData: true,
  });
  sample();
  return {
    seen: () => seen,
    stop() {
      observer.disconnect();
      cancelAnimationFrame(frame);
      scan();
      return seen;
    },
  };
}
