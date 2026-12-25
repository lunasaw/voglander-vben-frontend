import { controls } from '../helper.mjs';
export async function run(ctx) {
  const { page, expect, step, capture, scenario } = ctx;
  const ui = controls(ctx);
  await ui.ready();
  const { dialog, grid, rows, action, button, expand, reject, retry, empty } =
    ui;
  if (scenario.id === 'empty')
    return step('空树仍可新增部门', async () => {
      await expect(button(page, /新增部门|新建部门|创建部门/)).toBeEnabled();
      await empty();
    });
  const name = dialog.getByRole('textbox', { name: '部门名称' });
  if (['dismiss', 'escape'].includes(scenario.id)) {
    const trigger = button(page, /新增部门/);
    await ui.dismiss(trigger, name);
    await (scenario.id === 'escape'
      ? expect(trigger.and(page.locator(':focus-visible'))).toBeFocused()
      : ui.expectFormattedTimes());
    return undefined;
  }
  const addChild = action('新增下级');
  await step('展开父部门并从父项新增下级', async () => {
    await expect(rows.first()).toContainText('研发中心');
    await expand('平台组');
    await expect(rows.last()).toContainText('运营中心');
    await ui.expectFormattedTimes();
    await expect(action(/删\s*除/)).toBeDisabled();
    await capture('tree', grid);
    await addChild.click();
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
      if (scenario.resolvedDefect) {
        await reject({ requireMask: true });
        await expect(name).toHaveValue('测试组');
        await capture('rejected', dialog);
      }
      await retry();
      await expect(addChild).toBeFocused();
      for (const call of ctx.calls.filter((c) => c.method === 'POST')) {
        expect(call.body.parentId).toBe(String(ctx.readFixture('list')[0].id));
        expect(Object.hasOwn(call.body, 'pid')).toBe(false);
      }
      await expand('测试组');
      await expect(rows).toHaveCount(4);
      await expect(rows.nth(2)).toContainText('测试组');
      await expect(rows.nth(2)).toHaveClass(/row--level-1/);
      await ui.expectFormattedTimes();
      await capture('updated', grid);
      await ui.expectFormattedTimes({ scroll: true });
    },
  );
  if (scenario.resolvedDefect)
    await step(scenario.steps.at(-1), async () => {
      expect(ctx.rejections.length).toBe(0);
    });
  return undefined;
}
