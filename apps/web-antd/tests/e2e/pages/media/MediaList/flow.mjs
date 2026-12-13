import { gridCase, selectorBounds, ui } from '../helper.mjs';
async function waitingPreview({ expect, measure }, modal, label) {
  const player = modal.locator('.media-player-manager');
  const video = player.locator('.flv-player video');
  const waiting = player.locator('.loading-overlay');
  await expect(player).toBeVisible();
  await expect(video).toBeVisible();
  await expect(video).toBeInViewport({ ratio: 0.99 });
  await expect(waiting).toBeVisible();
  await expect(waiting.locator('.loading-spinner')).toBeVisible();
  await expect(waiting.locator('.loading-text')).toBeVisible();
  await expect(waiting.locator('.loading-subtitle')).toBeVisible();
  await expect(waiting.locator('.loading-text')).toHaveText(
    '正在等待视频流...',
  );
  await expect(waiting.locator('.loading-subtitle')).toHaveText(
    '请稍候，正在获取首帧关键帧',
  );
  await expect(player.getByRole('status')).toHaveCount(0);
  await expect(player.getByRole('button', { name: '重新连接' })).toHaveCount(0);

  const geometry = await video.evaluate((element) => {
    const pane = element.closest('.detail-content');
    const frame = element.getBoundingClientRect();
    const overlay = pane
      .querySelector('.loading-overlay')
      .getBoundingClientRect();
    const children = [...pane.querySelectorAll('.loading-overlay > *')];
    const inside = children.every((child) => {
      const r = child.getBoundingClientRect();
      return (
        r.width > 0 &&
        r.height > 0 &&
        r.left >= frame.left - 1 &&
        r.right <= frame.right + 1 &&
        r.top >= frame.top - 1 &&
        r.bottom <= frame.bottom + 1
      );
    });
    return {
      width: frame.width,
      height: frame.height,
      contentHeight: children.reduce(
        (sum, child) => sum + child.offsetHeight,
        0,
      ),
      fullWidth: Math.abs(frame.width - pane.clientWidth) <= 1,
      overlayFits: ['top', 'bottom', 'left', 'right'].every(
        (side) => Math.abs(overlay[side] - frame[side]) <= 1,
      ),
      inside,
      awaitingFrame:
        element.readyState === HTMLMediaElement.HAVE_NOTHING && !element.error,
      controls: element.controls && element.autoplay && element.playsInline,
    };
  });
  measure(`${label}-width`, geometry.width);
  measure(`${label}-height`, geometry.height);
  expect(geometry.height).toBeGreaterThanOrEqual(geometry.contentHeight);
  expect(geometry.fullWidth).toBe(true);
  expect(geometry.overlayFits && geometry.inside).toBe(true);
  expect(geometry.awaitingFrame && geometry.controls).toBe(true);
  // Native video buffering animates behind the loading text. Compare the
  // static first-frame instruction and retain the full viewport as evidence.
  return waiting.locator('.loading-subtitle');
}

async function checkToolbar({ expect, page, measure, width }, modal, label) {
  const toolbar = modal.locator('.player-action-buttons');
  const buttons = toolbar.getByRole('button');
  await expect(toolbar).toBeVisible();
  await expect(buttons).toHaveCount(6);
  await expect(modal.locator('.playing-format')).toHaveText('(当前: HTTP-FLV)');
  const titles = [
    'HTTP-FLV 实时预览',
    'WebRTC 实时预览',
    '刷新播放器',
    '刷新数据',
    '服务端截图',
    '客户端截图',
  ];
  await expect(buttons.first()).toHaveClass(/ant-btn-primary/);
  await expect(buttons.first()).toHaveText('HTTP-FLV');
  await buttons.first().focus();
  for (const [index, title] of titles.entries()) {
    const button = buttons.nth(index);
    await expect(button).toHaveAttribute('title', title);
    if (index === 1 && (await button.isDisabled())) continue;
    await expect(button).toBeEnabled();
    if (index) await page.keyboard.press('Tab');
    await expect(button).toBeFocused();
    await button.scrollIntoViewIfNeeded();
    await expect(button).toBeInViewport({ ratio: 0.99 });
  }
  const bounds = await toolbar.evaluate((node) => {
    const pane = node.closest('.detail-content');
    const box = pane.getBoundingClientRect();
    return {
      localScroll: pane.scrollLeft,
      inside:
        box.left >= 0 &&
        box.right <= innerWidth &&
        document.documentElement.scrollLeft === 0,
      local:
        node.scrollWidth <= pane.clientWidth ||
        getComputedStyle(pane).overflowX === 'auto',
      pageWidth: document.documentElement.scrollWidth,
    };
  });
  measure(`${label}-toolbar-scroll`, bounds.localScroll);
  measure(`${label}-page-width`, bounds.pageWidth);
  expect(bounds.inside && bounds.local).toBe(true);
  expect(bounds.pageWidth).toBeLessThanOrEqual(width);
  await buttons.first().focus();
  await expect(buttons.first()).toBeFocused();
  await expect(buttons.first()).toBeInViewport({ ratio: 0.99 });
}

export async function run(ctx) {
  const { expect, page, scenario, capture } = ctx;
  const { next, seen, action, called, text } = ui(ctx);
  const modal = page.locator('.ant-modal-content');
  if (scenario.id === 'node-refresh') {
    const input = page.getByPlaceholder('请输入应用名', { exact: true });
    const selected = page
      .locator('.ant-select')
      .filter({ hasText: '东区节点' })
      .first();
    let initial;
    await next(0, async () => {
      await seen('cam-A', 'cam-B');
      await expect(selected).toBeVisible();
      await input.fill('live-draft');
      await expect(input).toBeFocused();
      await expect(input).toHaveValue('live-draft');
      initial = ctx.calls.length;
    });
    return next(1, async () => {
      // Observe a real refresh, not an injected event or fixed delay.
      const update = await page.waitForResponse(
        (response) =>
          new URL(response.url()).pathname ===
            '/api/api/v1/mediaNode/listEnabled' &&
          response.request().method() === 'GET',
        { timeout: 20_000 },
      );
      expect(update.ok()).toBe(true);
      await update.finished();
      await expect
        .poll(() =>
          ctx.calls
            .slice(initial)
            .some(
              (call) => call.id === 'nodes' && call.pollElapsedMs >= 10_000,
            ),
        )
        .toBe(true);
      await expect(selected).not.toHaveClass(/ant-select-loading/);
      await expect(selected).toBeVisible();
      await expect(input).toHaveValue('live-draft');
      await expect(input).toBeFocused();
      await seen('cam-A', 'cam-B');
      expect(
        ctx.calls.filter((c) => c.pollElapsedMs === undefined).map((c) => c.id),
      ).toEqual(scenario.responses);
      await capture('draft', input);
    });
  }
  if (scenario.id === 'selector') return selectorBounds(ctx, 'cam-A', 'cam-B');
  if (scenario.id === 'filter')
    return gridCase(ctx, 'cam-A', 'cam-B', '请输入应用名', 'absent');
  if (scenario.id === 'denied')
    return next(0, async () => {
      await seen('cam-A', 'cam-B');
      await action(/关\s*闭/).click();
      const warning = text('您没有关闭流的权限');
      await expect(warning).toBeVisible();
      await expect(modal).toBeHidden();
      await capture('denied', warning);
    });
  if (scenario.id === 'transport') {
    const player = modal.locator('.media-player-manager');
    let contrast;
    const warning = '登录已失效或没有播放权限，请确认账号后重试。';
    await next(0, async () => {
      await seen('cam-A', 'cam-B');
      await action(/查\s*看/).click();
      await expect(modal.locator('.modal-title-text')).toHaveText(
        '流信息详情 - rtmp/live/cam-A',
      );
      await expect(modal).toContainText(
        'rtsp://media.example.invalid/live/cam-A',
      );
    });
    await next(1, async () => {
      await called('unauthorized');
      await expect(player).toContainText(warning);
      await expect(
        player.getByRole('button', { name: '重新连接' }),
      ).toBeEnabled();
      // Read the effective opaque background, including a parent player wrapper.
      contrast = await player.getByRole('status').evaluate((status) => {
        const paint = new OffscreenCanvas(1, 1).getContext('2d');

        function rgba(color) {
          paint.clearRect(0, 0, 1, 1);
          paint.fillStyle = color;
          paint.fillRect(0, 0, 1, 1);
          return [...paint.getImageData(0, 0, 1, 1).data];
        }

        function luminance(color) {
          const [r, g, b] = color.map((channel) => {
            const c = channel / 255;
            return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
          });
          return 0.2126 * r + 0.7152 * g + 0.0722 * b;
        }
        let parent = status;
        while (parent) {
          const bg = rgba(getComputedStyle(parent).backgroundColor);
          if (bg[3] === 255) {
            const fg = rgba(getComputedStyle(status).color);
            const a = luminance(
              fg.map((v, i) => (v * fg[3] + bg[i] * (255 - fg[3])) / 255),
            );
            const b = luminance(bg);
            return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
          }
          if (bg[3] !== 0)
            throw new Error('Translucent background requires review');
          parent = parent.parentElement;
        }
        throw new Error('No player background');
      });
      ctx.measure('contrast', contrast);
      await capture('forbidden', player);
    });
    await next(2, async () => {
      await player.getByRole('button', { name: '重新连接' }).click();
      await called('previewA');
      await expect(player).toContainText('正在等待视频流');
      await expect(player).not.toContainText(warning);
      // Keep the live spinner in viewport evidence. Compare the status text.
      const status = player.getByRole('status');
      await expect(status).toContainText('正在重新连接播放器');
      await capture('reconnecting', status);
      await modal.locator('.ant-modal-close').click();
      await expect(modal).toBeHidden();
    });
    await next(3, async () => {
      await action(/查\s*看/).click();
      await called('reopen');
      await expect(player).toContainText('正在等待视频流');
      await expect(player).not.toContainText(warning);
      await expect(modal.locator('.ant-modal-close')).toBeInViewport({
        ratio: 1,
      });
      await expect(modal.locator('.modal-title-text')).toHaveText(
        '流信息详情 - rtmp/live/cam-A',
      );
      await capture(
        'reopened',
        modal.locator('.player-section .section-title'),
      );
      await modal.locator('.ant-modal-close').click();
      await expect(modal).toBeHidden();
    });
    return next(4, async () => {
      expect(contrast).toBeGreaterThanOrEqual(1);
      expect(contrast >= 4.5).toBe(true);
    });
  }
  if (['format-contrast', 'toolbar-focus'].includes(scenario.id)) {
    const active = modal.locator('[title="HTTP-FLV 实时预览"]');
    await next(0, async () => {
      await seen('cam-A', 'cam-B');
      await action(/查\s*看/).click();
      await called('previewA');
      await expect(modal.locator('.modal-title-text')).toHaveText(
        '流信息详情 - rtmp/live/cam-A',
      );
      await expect(modal.locator('.playing-format')).toHaveText(
        '(当前: HTTP-FLV)',
      );
      await expect(modal.locator('.loading-text')).toHaveText(
        '正在等待视频流...',
      );
      await expect(active).toBeEnabled();
      await expect(active).toHaveClass(/ant-btn-primary/);
      await expect(active).toHaveText('HTTP-FLV');
      await expect(active).toBeInViewport({ ratio: 0.99 });
    });
    if (scenario.id === 'toolbar-focus') {
      return next(1, async () => {
        const target = modal.locator('[title="刷新数据"]');
        await active.focus();
        await expect(active).toBeFocused();
        for (const name of ['WebRTC 实时预览', '刷新播放器', '刷新数据']) {
          const button = modal.locator(`[title="${name}"]`);
          if (name.startsWith('WebRTC') && (await button.isDisabled()))
            continue;
          await page.keyboard.press('Tab');
          await expect(button).toBeFocused();
        }
        await expect(target).toBeEnabled();
        await expect(target).toHaveText('刷新数据');
        // Do not scroll the focused control into view while measuring Tab behavior.
        const clipped = await target.evaluate((element) => {
          const pane = element
            .closest('.detail-content')
            .getBoundingClientRect();
          const box = element.getBoundingClientRect();
          const visible =
            Math.min(pane.right, box.right, innerWidth) -
            Math.max(pane.left, box.left, 0);
          return {
            right: box.right,
            edge: pane.right,
            visible: visible / box.width,
          };
        });
        ctx.measure('button-right', clipped.right);
        ctx.measure('detail-right', clipped.edge);
        ctx.measure('visible-fraction', clipped.visible);
        expect(clipped.visible).toBeGreaterThan(0);
        expect(clipped.visible >= 0.99).toBe(true);
        await capture(
          'focused',
          modal.locator('.player-section .section-title'),
        );
        await expect(target).toBeFocused();
      });
    }
    return next(1, async () => {
      await capture('toolbar', modal.locator('.player-section .section-title'));
      const { contrast, ink, paper } = await active.evaluate((button) => {
        const label = button.querySelector('span') ?? button;
        // Composite the active label over all painted ancestors in its normal, unhovered state.
        const paint = new OffscreenCanvas(1, 1).getContext('2d');
        const layers = [];
        for (let node = label; node; node = node.parentElement) {
          layers.unshift(getComputedStyle(node).backgroundColor);
        }
        function luminance(...colors) {
          for (const color of colors) {
            paint.fillStyle = color;
            paint.fillRect(0, 0, 1, 1);
          }
          const [r, g, b, a] = paint.getImageData(0, 0, 1, 1).data;
          if (a !== 255) throw new Error('No opaque player toolbar background');
          const linear = (value) =>
            value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
          return {
            rgb: r * 65_536 + g * 256 + b,
            value:
              0.2126 * linear(r / 255) +
              0.7152 * linear(g / 255) +
              0.0722 * linear(b / 255),
          };
        }
        const background = luminance(...layers);
        const text = luminance(getComputedStyle(label).color);
        const high = Math.max(text.value, background.value);
        const low = Math.min(text.value, background.value);
        return {
          contrast: (high + 0.05) / (low + 0.05),
          ink: text.rgb,
          paper: background.rgb,
        };
      });
      ctx.measure('format-text-rgb', ink);
      ctx.measure('format-background-rgb', paper);
      ctx.measure('format-contrast', contrast);
      expect(contrast).toBeGreaterThanOrEqual(1);
      expect(contrast >= 4.5).toBe(true);
    });
  }
  const open = async (k, shot) => {
    await action(/查\s*看/, k === 'A' ? 0 : 1).click();
    await expect(modal.locator('.modal-title-text')).toHaveText(
      `流信息详情 - rtmp/live/cam-${k}`,
    );
    await called(`preview${k}`);
    await expect(modal).toContainText(
      `rtsp://media.example.invalid/live/cam-${k}`,
    );
    await expect(modal.locator('.ant-modal-close')).toBeVisible();
    await expect(modal.locator('.ant-modal-close')).toBeInViewport({
      ratio: 1,
    });
    await capture(shot, modal.locator('.ant-modal-header'));
    await capture(
      `${shot}-info`,
      modal.locator('.info-section').filter({ hasText: '基本信息' }),
    );
    const instruction = await waitingPreview(ctx, modal, shot);
    await capture(`${shot}-waiting`, instruction);
    await checkToolbar(ctx, modal, shot);
    const last = modal.locator('[title="客户端截图"]');
    await last.scrollIntoViewIfNeeded();
    await expect(last).toBeInViewport({ ratio: 0.99 });
    await modal.locator('.ant-modal-close').click();
    await expect(modal).toBeHidden();
  };
  if (scenario.id === 'retry') {
    await next(0, async () => {
      await seen('cam-A', 'cam-B');
      await action(/查\s*看/).click();
      const warning = text('获取流信息详情失败');
      await expect(warning).toBeVisible();
      await expect(modal).toBeHidden();
      await capture('failed', warning);
    });
    return next(1, () => open('A', 'retry'));
  }
  await next(0, () => seen('cam-A', 'cam-B'));
  await next(1, () => open('A', 'east'));
  await next(2, () => open('B', 'west'));
  return undefined;
}
