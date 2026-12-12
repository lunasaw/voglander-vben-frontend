import { checkPagerEdge } from '../../../page-grid.mjs';
import { controls, search } from '../helper.mjs';

// VXE settles its fixed operation column after the route transition.
// On phones, use the exposed strip between both fixed columns and wait
// until the actual channel link is hit at the same position twice.
async function revealChannelLink({ page, expect }, grid, link) {
  await page
    .getByText('加载菜单中...', { exact: true })
    .waitFor({ state: 'hidden' });
  await page.evaluate(() => document.fonts.ready.then(() => true));
  await expect(grid.locator('.vxe-loading.is--visible')).toHaveCount(0);
  await link.scrollIntoViewIfNeeded();
  let previous;
  await expect
    .poll(async () => {
      const { x, y, delta, hit } = await link.evaluate((el) => {
        const table = el.closest('.vxe-grid');
        const edge = (side) =>
          table
            .querySelector(`.vxe-table--fixed-${side}-wrapper`)
            .getBoundingClientRect();
        const x = (edge('left').right + edge('right').left) / 2;
        const rect = el.getBoundingClientRect();
        const y = rect.top + rect.height / 2;
        const center = rect.left + rect.width / 2;
        return {
          x,
          y,
          delta: Math.round(center - x),
          hit:
            el.contains(document.elementFromPoint(x, y)) &&
            el.contains(document.elementFromPoint(center, y)),
        };
      });
      if (delta) {
        await page.mouse.move(x, y);
        await page.mouse.wheel(delta, 0);
      }
      const settled = hit && !delta;
      const ready = settled && previous?.x === x && previous.y === y;
      previous = settled ? { x, y } : undefined;
      return ready;
    })
    .toBe(true);
}

export async function run(ctx) {
  const { page, expect, scenario, capture, step } = ctx;
  const { button, text, pair, rows, dialog, grid, received, denied } =
    controls(ctx);
  const detail = button(/详\s*情/, grid).first();
  const link = rows.first().locator('.channel-link');
  if (['empty-clipped', 'search'].includes(scenario.id))
    return search(ctx, '北站', '南站', 'device-X');
  await step('设备身份和通道数量', async () => {
    await pair('北站', '南站');
    await expect(link).toHaveText('2');
    await expect(rows.last().locator('.channel-link')).toHaveText('1');
    if (ctx.width === 390 && ['drill', 'read-only'].includes(scenario.id)) {
      await revealChannelLink(ctx, grid, link);
    }
  });
  if (scenario.id === 'pager-edge') {
    return checkPagerEdge(ctx, 3, async (stage) => {
      await expect(detail).toHaveCount(0);
      if (stage !== 'collapsed')
        await expect(grid.locator('form .ant-picker-range')).toBeVisible();
      await expect(page).toHaveURL(/\/device\/list$/);
    });
  }
  if (scenario.id === 'read-only') {
    return step('无查询权限时不可打开详情或钻取', async () => {
      await expect(detail).toHaveCount(0);
      const toast = await denied(link);
      await expect(page).toHaveURL(/\/device\/list$/);
      await received('list');
      await capture('denied', toast.locator('..'));
    });
  }
  if (scenario.id === 'drill') {
    return step(
      '从设备行进入通道页，核对名称、编号、统计和行数据',
      async () => {
        await link.click();
        await expect(page).toHaveURL(/\/device\/channel\/device-A\?/);
        await expect(page.locator('.band-name')).toHaveText('北站');
        await expect(page.locator('.band-code')).toHaveText('device-A');
        await expect(page.locator('.stat-val')).toHaveText(['2', '2', '0']);
        await pair('东门', '西门');
        await capture('channels', page.locator('.band-text'));
      },
    );
  }
  const select = dialog.locator('.channel-select');
  await step('详情加载通道并改选西门', async () => {
    await detail.click();
    await expect(text('详情 · device-A', dialog)).toBeVisible();
    await expect(select).toContainText('东门');
    if (scenario.id === 'operate') await capture('detail', dialog);
    await select.click();
    await page
      .locator('.ant-select-item-option-content')
      .filter({ hasText: '西门' })
      .click();
    await expect(select).toContainText('西门');
  });
  if (['deny-ptz', 'deny-query'].includes(scenario.id)) {
    return step('禁止执行已撤销权限的指令且无下发请求', async () => {
      const target =
        scenario.id === 'deny-query'
          ? button('查询目录', dialog)
          : button(/^上$/, dialog.locator('.ptz-block'));
      await target.click();
      const toast = text('您没有执行该操作的权限');
      await expect(toast).toBeVisible();
      await expect(select).toContainText('西门');
      await received('list', 'detail');
      await capture('denied', toast.locator('..'));
    });
  }
  await step('目录指令拒绝后可重试', async () => {
    const query = button('查询目录', dialog);
    await query.click();
    const error = text('指令下发失败');
    await expect(error).toBeVisible();
    await expect(query).toBeEnabled();
    await capture('failed', error.locator('..'));
    await query.click();
    await expect(text('指令已下发')).toBeVisible();
    await received('list', 'detail', 'reject', 'command');
  });
  await step(
    '方向键按下未提交，释放后发送，独立停止键停止同一通道',
    async () => {
      const pad = dialog.locator('.ptz-block');
      const up = button(/^上$/, pad);
      await up.hover();
      await page.mouse.down();
      await received('list', 'detail', 'reject', 'command');
      await page.mouse.up();
      await expect(text('PTZ 指令已下发')).toBeVisible();
      await button(/停\s*止/, pad).click();
      await received('list', 'detail', 'reject', 'command', 'up', 'stop');
      await expect(up).toBeEnabled();
      await page.mouse.move(0, 0);
      await capture('ptz', pad);
    },
  );
  return undefined;
}
