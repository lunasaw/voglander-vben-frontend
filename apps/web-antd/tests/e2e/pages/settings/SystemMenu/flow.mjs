import { controls } from '../helper.mjs';
export async function run(ctx) {
  const { page, expect, step, capture, scenario } = ctx;
  await controls(ctx).ready();
  const { dialog, grid, rows, button, expand, reject, retry, empty } =
    controls(ctx);
  const create = button(page, /新增菜单|新建菜单|创建菜单/);
  if (scenario.id === 'empty')
    return step('空树仍可新增菜单', async () => {
      await expect(create).toBeEnabled();
      await empty();
    });
  if (scenario.id === 'action-overlay')
    return step(scenario.resolvedDefect.subject, async () => {
      await expect(rows.first()).toContainText('设备中心');
      await expand('设备查询');
      await expect(rows).toHaveCount(6);
      await expect(rows.last()).toContainText('演示目录');
      const remove = grid.getByRole('button', { name: /删\s*除/ }).last();
      await expect(remove).toBeEnabled();
      await expect(remove).toBeInViewport();
      await capture('expanded');
      const { w, h, covered } = await remove.evaluate((el) => {
        const rect = el.getBoundingClientRect();
        const prefs = document
          .elementFromPoint(innerWidth - 8, innerHeight / 2)
          ?.closest('button[title="偏好设置"]');
        if (!prefs) return { w: 0, h: 0, covered: false };
        const b = prefs.getBoundingClientRect();
        const x = Math.max(rect.left, b.left);
        const y = Math.max(rect.top, b.top);
        const w = Math.max(0, Math.min(rect.right, b.right) - x);
        const h = Math.max(0, Math.min(rect.bottom, b.bottom) - y);
        return {
          w,
          h,
          covered:
            w >= 1 &&
            h >= 1 &&
            prefs.contains(document.elementFromPoint(x + w / 2, y + h / 2)),
        };
      });
      ctx.measure('overlap-width', w);
      ctx.measure('overlap-height', h);
      expect(!covered).toBe(true);
    });
  const input = (name) => dialog.getByRole('textbox', { name });
  const title = input('标题');
  if (['dismiss', 'escape'].includes(ctx.scenario.id))
    // The menu form scrolls inside a full-height drawer. Retain the viewport
    // and compare the focused field containing the draft.
    return controls(ctx).dismiss(create, title, title);
  const permission = 'QA:DemoZone';
  const badge = input('徽章内容');
  await step('展开菜单，验证按钮和目录类型条件字段', async () => {
    await expect(rows.first()).toContainText('设备中心');
    await expand('设备查询');
    await expect(rows.last()).toContainText('系统工具');
    await capture('tree', grid);
    await create.click();
    await expect(badge).toBeDisabled();
    await dialog.getByText('按钮', { exact: true }).click();
    await expect(badge).toBeHidden();
    await expect(input('路由地址')).toBeHidden();
    await expect(input('操作路径')).toBeVisible();
    await expect(input('权限标识')).toBeVisible();
    await dialog.getByText('目录', { exact: true }).click();
    await expect(input('操作路径')).toBeHidden();
    await expect(
      dialog.getByRole('combobox', { name: '页面组件' }),
    ).toBeHidden();
    await expect(badge).toBeDisabled();
  });
  await step('切换为文字徽章，输入目录和路由', async () => {
    await dialog.getByRole('combobox', { name: '徽标类型' }).press('ArrowDown');
    await page
      .locator('.ant-select-dropdown:visible')
      .getByText('文字', { exact: true })
      .click();
    await expect(badge).toBeEnabled();
    await badge.fill('试用');
    await input('菜单名称').fill('DemoZone');
    await title.fill(scenario.id === 'create' ? '演示目录' : '演示分组');
    await input('路由地址').fill('/demo-zone');
    await capture('badge', dialog);
  });
  await step(
    scenario.id === 'create'
      ? '保存后刷新并核对新增项'
      : '失败保稿，修正标题后刷新树',
    async () => {
      await input('权限标识').fill(permission);
      if (scenario.resolvedDefect) {
        await reject();
        await expect(badge).toHaveValue('试用');
        await expect(title).toHaveValue('演示分组');
        await capture('rejected', title);
        await title.fill('演示目录');
      }
      await retry();
      for (const call of ctx.calls.filter((c) => c.method === 'POST')) {
        expect(call.body.authCode).toBe(permission);
        expect(call.body.pid).toBe('0');
        expect(call.body.status).toBe(1);
        expect(call.body.name).toBe('DemoZone');
        expect('activePath' in call.body).toBe(false);
      }
      await expect(rows.filter({ hasText: '演示目录' })).toHaveCount(1);
      if (scenario.id === 'create') {
        await expect(rows).toHaveCount(6);
        await grid.locator('.vxe-cell--tree-btn:visible').first().click();
        await expect(rows).toHaveCount(3);
        await expect(rows.last()).toContainText('演示目录');
      }
      await capture('updated', grid);
    },
  );
  if (scenario.resolvedDefect)
    await step(scenario.steps.at(-1), async () => {
      expect(ctx.rejections.length).toBe(0);
    });
  return undefined;
}
