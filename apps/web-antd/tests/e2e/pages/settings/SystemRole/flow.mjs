import { controls } from '../helper.mjs';
export async function run(ctx) {
  const { expect, step, capture } = ctx;
  await controls(ctx).ready();
  const { dialog, action, reject, retry, list } = controls(ctx);
  if (await list(false)) return undefined;
  const box = (name) =>
    dialog
      .getByRole('treeitem')
      .filter({ hasText: name })
      .getByRole('checkbox');
  const name = dialog.getByRole('textbox', { name: '角色名称' });
  const { scenario, calls } = ctx;
  if (['dismiss', 'escape'].includes(ctx.scenario.id))
    return controls(ctx).dismiss(
      controls(ctx).button(ctx.page, /新增角色/),
      name,
    );
  const edit = action(/修\s*改/);
  async function settled() {
    await expect
      .poll(() => calls.filter((c) => c.id === 'menus').length)
      .toBe(2);
    await expect(dialog.locator('.ant-spin-spinning')).toHaveCount(0);
    await expect(box('设备查询')).toBeVisible();
    await expect(box('设备审核')).not.toBeChecked();
  }
  if (scenario.kind === 'defect') {
    return step(scenario.subject, async () => {
      await edit.click();
      await expect(name).toHaveValue('巡检专员');
      await settled();
      if (scenario.id === 'readback') {
        // A hidden selection is only a readback defect when the role
        // actually carries the grant in this scenario's response.
        const role = ctx
          .readFixture('list')
          .items.find((item) => item.id === '21');
        expect(role.name).toBe('巡检专员');
        expect(role.permissions).toEqual(['11']);
        const grant = ctx
          .readFixture('menus')
          .flatMap((item) => item.children ?? [])
          .find((item) => item.id === '11');
        expect(grant.meta.title).toBe('设备查询');
        await capture('readback', dialog);
        const checked = await box('设备查询').isChecked();
        await expect(box('设备导出')).not.toBeChecked();
        await expect(box('设备查询')).toHaveAttribute(
          'aria-checked',
          String(checked),
        );
        await ctx.defect(scenario.checkpoint, checked, true);
      } else {
        await expect(box('设备导出')).not.toBeChecked();
        await box('设备导出').click();
        await expect(box('设备导出')).toBeChecked();
        await reject();
        await expect(box('设备导出')).toBeChecked();
        // Tree uses an explicit Minus indicator for the indeterminate state.
        const parent = box('设备中心');
        await expect(parent.locator('svg.lucide-minus')).toBeVisible();
        ctx.measure(
          'parent-aria-mixed',
          (await parent.getAttribute('aria-checked')) === 'mixed',
        );
        await expect(box('设备查询')).not.toBeChecked();
        await capture('write', dialog);
        const ids = calls.find((c) => c.id === 'selectionError').body
          .permissions;
        expect(Array.isArray(ids)).toBe(true);
        if (ids.length > 0) expect(ids).toEqual(['12']);
        await ctx.defect(
          scenario.checkpoint,
          ids.length > 0 ? 'export' : 'empty',
          'export',
        );
      }
    });
  }
  if (scenario.id === 'rename') {
    await step('修改无授权角色，保存失败仍保留名称', async () => {
      await edit.click();
      await settled();
      await expect(name).toHaveValue('巡检专员');
      await expect(box('设备查询')).not.toBeChecked();
      await name.fill('北区巡检');
      await reject();
      await expect(name).toHaveValue('北区巡检');
      // After a rejected submission the user can resume editing without
      // losing the draft or dismissing the error to unlock the form.
      await name.click();
      await expect(name).toBeFocused();
      await expect(name).toBeEditable();
      await expect(name).toHaveValue('北区巡检');
      await expect(
        ctx.page
          .getByText('内部服务器错误，请稍后再试。', { exact: true })
          .first(),
      ).toBeVisible();
      await capture('rejected', dialog);
    });
    return step('重试并重开确认名称和未授权状态', async () => {
      await retry();
      await expect(controls(ctx).rows.first()).toContainText('北区巡检');
      await edit.click();
      await expect(name).toHaveValue('北区巡检');
      await expect(box('设备查询')).not.toBeChecked();
      await expect(box('设备导出')).not.toBeChecked();
      await expect(
        ctx.page.locator('.ant-message-notice').first(),
      ).toBeHidden();
      await capture('reopened', dialog);
    });
  }
  return undefined;
}
