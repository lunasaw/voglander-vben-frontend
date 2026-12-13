import { gridCase, selectorBounds, ui } from './helper.mjs';

export async function proxy(ctx, push) {
  const { page, expect, scenario, capture, calls, release } = ctx;
  const { next, button, drawer, choose, seen, action, called, text, grid } =
    ui(ctx);
  const create = button(push ? /推流代理/ : /拉流代理/);
  const description = drawer.getByPlaceholder('请输入代理描述');
  const confirm = button(/确\s*定|确\s*认/, drawer);
  const address = drawer.getByPlaceholder(/请输入拉流地址/);
  if (scenario.id === 'selector')
    return selectorBounds(ctx, 'A-cam-1', 'A-cam-2');
  if (['filter', 'page'].includes(scenario.id))
    return gridCase(ctx, 'A-cam-1', 'A-cam-2', '请输入流ID');
  if (scenario.id === 'denied')
    return next(0, async () => {
      await seen('A-cam-1', 'A-cam-2');
      await create.click();
      const warning = text(
        push ? '您没有创建推流代理的权限' : '您没有创建拉流代理的权限',
      );
      await expect(warning).toBeVisible();
      await expect(drawer).toBeHidden();
      await capture('denied', warning);
    });
  if (scenario.id === 'cancel') {
    await next(0, async () => {
      await seen('A-cam-1', 'A-cam-2');
      await openDrawer(ctx, push ? action(/修\s*改/) : create, drawer);
      await expect(description).toHaveValue(push ? '原始代理1' : '');
      await expect(drawer).toContainText(push ? '东区节点' : 'RTSP');
      await capture('drawer', drawer);
    });
    return next(1, async () => {
      await button(/取\s*消/, drawer).click();
      await expect(drawer).toBeHidden();
      expect(
        calls.filter((c) => c.pollElapsedMs === undefined).map((c) => c.id),
      ).toEqual(scenario.responses);
    });
  }
  await next(0, async () => {
    await seen('A-cam-1', 'A-cam-2');
    const node = page
      .locator('.ant-select')
      .filter({ hasText: '东区节点' })
      .first();
    await expect(node).toBeVisible();
    if (push) {
      await choose(node, '西区节点');
      await seen('B-cam-3', 'B-cam-4');
      await expect(grid).not.toContainText('A-cam-1');
    }
  });
  await next(1, async () => {
    if (push) {
      await action(/删\s*除/).click();
      await button(/取\s*消/).click();
      await expect(page.locator('.ant-popover:visible')).toHaveCount(0);
      await openDrawer(ctx, action(/修\s*改/), drawer);
      await expect(description).toHaveValue('原始代理3');
      await expect(drawer).toContainText('西区节点');
      await description.fill('西区更新');
      await capture('draft', drawer);
    } else {
      await openDrawer(ctx, create, drawer);
      const node = drawer
        .locator('.ant-select')
        .filter({ hasText: '请选择在线节点' })
        .getByRole('combobox');
      await node.focus();
      await node.press('ArrowDown');
      await page.keyboard.type('node-A');
      await expect(
        page
          .locator('.ant-select-item-option:visible')
          .filter({ hasText: '东区节点' }),
      ).toBeVisible();
      await page
        .locator('.ant-select-item-option:visible')
        .filter({ hasText: '东区节点' })
        .click();
      await expect(drawer).toContainText('东区节点');
      await drawer.getByPlaceholder(/请输入应用名称/).fill('live');
      await drawer.getByPlaceholder(/请输入流ID/).fill('A-cam-5');
      await description.fill('新增拉流');
      await address.fill('rtsp://old.example.invalid/input');
      const protocol = drawer
        .locator('.ant-select')
        .filter({ hasText: 'RTSP' })
        .filter({ visible: true })
        .getByRole('combobox');
      await protocol.focus();
      await protocol.press('ArrowDown');
      await expect(
        page
          .locator('.ant-select-item-option:visible')
          .filter({ hasText: 'RTMP' }),
      ).toBeVisible();
      await page
        .locator('.ant-select-item-option:visible')
        .filter({ hasText: 'RTMP' })
        .click();
      await address.clear();
      await expect(address).toHaveValue('');
      if (scenario.id === 'quick-correct') {
        await expect(address).toHaveAttribute('aria-invalid', 'true');
        await expect(
          drawer.getByText('请输入拉流地址', { exact: true }),
        ).toBeVisible();
        await expect(drawer).toContainText('RTMP');
        await capture('invalid', drawer);
        expect(calls.some((c) => c.id === 'write')).toBe(false);
        return;
      }
      await confirm.click();
      await expect(
        drawer.getByText('请输入拉流地址', { exact: true }),
      ).toBeVisible();
      await expect(drawer).toContainText('RTMP');
      expect(calls.some((c) => c.id === 'reject')).toBe(false);
      if (scenario.id !== 'save') await capture('draft', drawer);
      if (scenario.id === 'save') {
        // Clearing the field can show feedback before submit validation
        // finishes. Wait for the visible message and its transition to settle.
        const feedback = drawer.getByText('请输入拉流地址', { exact: true });
        await page.evaluate(
          () =>
            new Promise((done) =>
              requestAnimationFrame(() => requestAnimationFrame(done)),
            ),
        );
        await expect(feedback).toHaveCSS('opacity', '1');
        await expect(feedback).toHaveCSS('transform', 'none');
        await expect(feedback).not.toHaveClass(/slide-up-(enter|leave)-/);
        await expect(address).toHaveValue('');
        expect(calls.some((c) => c.id === 'write')).toBe(false);
        // Focus the invalid input before correcting it, as a keyboard user would.
        await address.click();
        await expect(address).toBeFocused();
        await expect(address).toHaveAttribute('aria-invalid', 'true');
      }
      if (scenario.id !== 'focus')
        await address.fill('rtmp://media.example.invalid/live/A-cam-5');
      if (scenario.id === 'save') {
        await description.click();
        await expect(
          drawer.getByText('请输入拉流地址', { exact: true }),
        ).toBeHidden();
        await expect(address).toHaveValue(
          'rtmp://media.example.invalid/live/A-cam-5',
        );
        expect(calls.some((c) => c.id === 'write')).toBe(false);
        await capture('draft', drawer);
      }
    }
  });
  if (scenario.id === 'quick-correct') {
    return next(2, async () => {
      const url = 'rtmp://media.example.invalid/live/A-cam-5';
      const native = await page.evaluate(() =>
        [
          window.setTimeout,
          window.setInterval,
          window.requestAnimationFrame,
          Reflect.get(performance, 'now'),
        ].every((method) =>
          Function.prototype.toString.call(method).includes('[native code]'),
        ),
      );
      expect(native).toBe(true);
      ctx.measure('native-timers', native);
      await correctOnValidation(ctx, address, confirm, url);
      const early = calls.filter((c) => c.id === 'write').length;
      ctx.measure('writes-before-confirmation', early);
      if (!early) {
        await expect(drawer).toBeVisible();
        await expect(address).toHaveValue(url);
        await expect(address).toHaveAttribute('aria-invalid', 'false');
        await expect(confirm).toBeEnabled();
        expect(calls.some((c) => c.id === 'write')).toBe(false);
        await confirm.click();
      }
      await expect(drawer).toBeHidden();
      await seen('A-cam-5', url);
      expect(
        calls.filter((c) => c.pollElapsedMs === undefined).map((c) => c.id),
      ).toEqual(scenario.responses);
      const writes = calls.filter((c) => c.id === 'write');
      expect(writes).toHaveLength(1);
      expect(writes[0].body.url).toBe(url);
      await capture('saved', grid);
      await ctx.defect(scenario.checkpoint, early, 0);
    });
  }
  if (scenario.id === 'focus') {
    return next(2, async () => {
      expect(
        calls.filter((c) => c.pollElapsedMs === undefined).map((c) => c.id),
      ).toEqual(scenario.responses);
      await expect(address).toHaveAttribute('aria-invalid', 'true');
      const focused = await address.evaluate(
        (el) => document.activeElement === el,
      );
      if (!focused) await expect(confirm).toBeFocused();
      await ctx.defect(
        scenario.checkpoint,
        focused ? 'address' : 'confirm',
        'address',
      );
    });
  }
  const retry = scenario.id === 'reject';
  if (retry)
    await next(2, async () => {
      await confirm.click();
      await called('reject');
      await page.keyboard.press('Escape');
      await expect(drawer).toBeVisible();
      await release('reject');
      await expect(text('合成请求失败')).toBeVisible();
      await expect(confirm).toBeEnabled();
      await expect(description).toHaveValue(push ? '西区更新' : '新增拉流');
      await capture('rejected', drawer);
    });
  await next(retry ? 3 : 2, async () => {
    expect(calls.some((c) => c.id === 'write')).toBe(false);
    await confirm.click();
    await expect(drawer).toBeHidden();
    await seen(push ? '西区更新' : 'A-cam-5');
    expect(
      calls.filter((c) => c.pollElapsedMs === undefined).map((c) => c.id),
    ).toEqual(scenario.responses);
    const writes = calls.filter((c) => ['reject', 'write'].includes(c.id));
    if (retry) expect(writes[0].body).toEqual(writes[1].body);
    expect(JSON.stringify(writes.at(-1).body)).not.toContain(
      'old.example.invalid',
    );
    await capture('saved', grid);
  });
  if (retry)
    await next(4, async () => {
      await ctx.defect(scenario.checkpoint, ctx.rejections.length, 0);
    });
  return undefined;
}

// Chromium can retain a fractional edge from a sliding panel after its
// transform has returned to zero. Complete the real entrance animation in
// a frame. Restore playback before any form interaction or screenshot.
async function openDrawer({ page, expect, calls }, trigger, drawer) {
  const session = await page.context().newCDPSession(page);
  try {
    await session.send('Animation.enable');
    await session.send('Animation.setPlaybackRate', { playbackRate: 100 });
    expect(calls.some((c) => c.id === 'drawerNodes')).toBe(false);
    await trigger.click();
    await expect(drawer).toBeVisible();
    await expect
      .poll(
        () =>
          calls.filter(
            (c) => c.id === 'drawerNodes' && c.pollElapsedMs === undefined,
          ).length,
      )
      .toBe(1);
    await drawer.evaluate(async (el) => {
      await new Promise((done) =>
        requestAnimationFrame(() => requestAnimationFrame(done)),
      );
      await Promise.all(
        el
          .getAnimations()
          .filter((a) => a.effect?.getComputedTiming().endTime < 1800)
          .map((a) => a.finished.catch(() => null)),
      );
    });
  } finally {
    await session.send('Animation.setPlaybackRate', { playbackRate: 1 });
    await session.detach();
  }
  await expect(drawer).toHaveCSS('transform', 'none');
  await expect(
    drawer
      .locator('.ant-select')
      .filter({ hasText: /请选择在线节点|东区节点|西区节点/ }),
  ).toBeVisible();
}

// The first required message is from clearing the input. Observe a new
// validation cycle after the click. Focus the actual field at the first
// invalid signal and paste through Chrome, without assigning a DOM value.
async function correctOnValidation(
  { page, expect, measure },
  address,
  confirm,
  url,
) {
  const field = await address.elementHandle();
  const handle = await confirm.evaluateHandle((button, input) => {
    let clicks = 0;
    let cleared = false;
    const ready = new Promise((resolve) => {
      const observer = new MutationObserver(() => {
        if (!clicks) return;
        const invalid = input.getAttribute('aria-invalid');
        if (invalid === 'false') cleared = true;
        if (!cleared || invalid !== 'true') return;
        observer.disconnect();
        clearTimeout(limit);
        input.focus();
        resolve(document.activeElement === input && input.value === '');
      });
      const limit = setTimeout(() => {
        observer.disconnect();
        resolve(false);
      }, 5000);
      observer.observe(input, {
        attributes: true,
        attributeFilter: ['aria-invalid'],
      });
      button.addEventListener(
        'click',
        () => {
          clicks += 1;
        },
        true,
      );
    });
    return { ready, clicks: () => clicks };
  }, field);
  try {
    await Promise.all([
      handle
        .evaluate((s) => s.ready)
        .then(async (focused) => {
          expect(focused).toBe(true);
          await page.keyboard.insertText(url);
        }),
      confirm.click(),
    ]);
    const clicks = await handle.evaluate((s) => s.clicks());
    expect(clicks).toBe(1);
    measure('confirm-clicks', clicks);
    // Let Chrome drain the validation tasks already queued at the edit.
    // Wait for the error or drawer to finish leaving before reading calls.
    await page.evaluate(async () => {
      await new Promise((done) => setTimeout(done, 0));
      await new Promise((done) =>
        requestAnimationFrame(() => requestAnimationFrame(done)),
      );
      await Promise.all(
        document
          .getAnimations()
          .filter(
            (a) =>
              a.playState === 'running' &&
              a.effect?.getComputedTiming().endTime < 1800,
          )
          .map((a) => a.finished.catch(() => null)),
      );
    });
  } finally {
    await handle.dispose();
    await field.dispose();
  }
}
