import { controls } from '../helper.mjs';
export async function run(ctx) {
  const { page, expect, step, capture, scenario } = ctx;
  await controls(ctx).ready();
  const { dialog, grid, rows, action, button, expand, reject, retry, empty } =
    controls(ctx);
  if (scenario.id === 'empty')
    return step('空树仍可新增部门', async () => {
      await expect(button(page, /新增部门|新建部门|创建部门/)).toBeEnabled();
      await empty();
    });
  const name = dialog.getByRole('textbox', { name: '部门名称' });
  if (['dismiss', 'escape'].includes(ctx.scenario.id))
    return controls(ctx).dismiss(button(page, /新增部门/), name);
  await step('展开父部门并从父项新增下级', async () => {
    await expect(rows.first()).toContainText('研发中心');
    await expand('平台组');
    await expect(rows.last()).toContainText('运营中心');
    await expect(action(/删\s*除/)).toBeDisabled();
    await capture('tree', grid);
    await action('新增下级').click();
    await expect(dialog.locator('.ant-select-selection-item')).toHaveText(
      '研发中心',
    );
  });
  await step(
    scenario.id === 'create'
      ? '保存后刷新并核对新增项'
      : '失败保稿，重试只增加一个同级子项',
    async () => {
      await name.fill('测试组');
      if (scenario.kind === 'defect') {
        await reject();
        await expect(name).toHaveValue('测试组');
        await capture('rejected', dialog);
      }
      await retry();
      await expand('测试组');
      await expect(rows).toHaveCount(4);
      await expect(rows.nth(2)).toContainText('测试组');
      await expect(rows.nth(2)).toHaveClass(/row--level-1/);
      await capture('updated', grid);
    },
  );
  if (scenario.kind === 'defect')
    await step(scenario.step, async () => {
      await ctx.defect(scenario.checkpoint, ctx.rejections.length, 0);
    });
  return undefined;
}
