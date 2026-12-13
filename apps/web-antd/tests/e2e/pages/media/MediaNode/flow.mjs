import {
  assertCapturedPager,
  checkPermissionGrid,
} from '../../../page-grid.mjs';
import { gridCase, ui } from '../helper.mjs';
export async function run(ctx) {
  const { page, expect, capture, scenario, calls } = ctx;
  const { next, button, drawer, seen, text, action, grid } = ui(ctx);
  const create = button(/流媒体节点/);
  const confirm = button(/确\s*定|确\s*认/, drawer);
  const name = drawer.getByPlaceholder('请输入节点名称');
  if (['filter', 'page'].includes(scenario.id))
    return gridCase(ctx, 'node-A', 'node-B', '请输入节点ID');
  if (scenario.id === 'recover') {
    await next(0, async () => {
      const failure = text('合成请求失败');
      await expect(failure).toBeVisible();
      await capture('failure', failure);
    });
    return next(1, async () => {
      await button(/^搜\s*索$/).click();
      await seen('node-A', 'node-B');
      await capture('restored', grid);
    });
  }
  if (scenario.id === 'no-edit') {
    return next(0, async () => {
      const permissions = async () => {
        await seen('node-A', 'node-B');
        await expect(button('node-A').first()).toBeEnabled();
        await expect(grid.getByText(/修\s*改/)).toHaveCount(0);
        await expect(drawer).toBeHidden();
        expect(calls.map((c) => c.id)).toEqual(['list']);
      };
      await checkPermissionGrid(ctx, {
        grid,
        filter: page.getByPlaceholder('请输入节点ID', { exact: true }),
        fields: ['请输入节点名称', '请输入节点地址'],
        states: ['请选择启用状态', '请选择节点状态'],
        permissions,
        snapshot: 'locked',
      });
    });
  }
  if (scenario.id === 'denied') {
    await next(0, async () => {
      await button('node-A').first().click();
      await expect(text('您没有查看节点详情的权限')).toBeVisible();
      await expect(page).toHaveURL(/media\/node$/);
    });
    return next(1, async () => {
      await create.click();
      const warning = text('您没有创建流媒体节点的权限');
      await expect(warning).toBeVisible();
      await expect(drawer).toBeHidden();
      await capture('denied', warning);
    });
  }
  if (scenario.id === 'escape') {
    await next(0, async () => {
      await seen('node-A', 'node-B');
      await create.click();
      await expect(name).toHaveValue('');
      await name.click();
      await expect(name).toBeFocused();
      await expect(button(/取\s*消/, drawer)).toBeEnabled();
    });
    return next(1, async () => {
      await name.press('Escape');
      await capture('escape');
      expect(calls.map((c) => c.id)).toEqual(['list']);
      const open = await drawer.isVisible();
      if (open) await expect(drawer).toHaveAttribute('data-state', 'open');
      expect(!open).toBe(true);
      await assertCapturedPager(ctx, 'escape');
      await expect(create).toBeFocused();
      expect(calls.map((c) => c.id)).toEqual(['list']);
    });
  }
  if (scenario.id === 'cancel') {
    await next(0, async () => {
      await seen('node-A', 'node-B');
      await create.click();
      await expect(drawer.getByPlaceholder('请输入节点ID')).toHaveValue('');
      await expect(drawer.getByRole('radio').first()).toBeChecked();
      await expect(drawer.getByRole('radio').last()).toBeChecked();
      await capture('create', drawer);
    });
    return next(1, async () => {
      await button(/取\s*消/, drawer).click();
      await expect(drawer).toBeHidden();
      expect(calls.map((c) => c.id)).toEqual(['list']);
    });
  }
  await next(0, async () => {
    await seen('node-A', 'node-B');
    await action(/修\s*改/).click();
    const key = drawer.getByPlaceholder('节点ID不可修改');
    await expect(key).toBeDisabled();
    await expect(key).toHaveValue('node-A');
    await expect(name).toHaveValue('东区节点');
    await expect(drawer.getByPlaceholder('请输入API密钥')).toHaveValue('');
    await capture('edit', drawer);
  });
  await next(1, async () => {
    await name.fill('东区主节点');
    await confirm.click();
    await ctx.expect
      .poll(() => calls.filter((c) => c.id === 'reject').length)
      .toBe(1);
    await expect(button(/取\s*消/, drawer)).toBeDisabled();
    await page.keyboard.press('Escape');
    await expect(drawer).toBeVisible();
    expect(calls.map((c) => c.id)).toEqual(['list', 'reject']);
    await ctx.release('reject');
    await expect(text('合成请求失败')).toBeVisible();
    await expect(name).toHaveValue('东区主节点');
    await expect(confirm).toBeEnabled();
  });
  await next(2, async () => {
    await confirm.click();
    await expect(drawer).toBeHidden();
    await seen('东区主节点', '西区节点');
    expect(calls.map((c) => c.id)).toEqual(scenario.responses);
    await capture('saved', grid);
  });
  return undefined;
}
