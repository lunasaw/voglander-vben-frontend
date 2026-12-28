import { checkCascadePager } from '../../../page-grid.mjs';
import { controls, revealCell, search } from '../helper.mjs';

export async function run(ctx) {
  const retry = ctx.scenario.id === 'retry';
  const { page, expect, calls, scenario, step, capture, release } = ctx;
  const { dialog, grid, rows, button, text, pair, denied } = controls(ctx);
  const open = button('批量绑定通道', grid);
  const submit = button(/确\s*认|确\s*定/, dialog);
  const input = dialog.locator('textarea');
  const platform = '34020000002000000001';
  const draft =
    '34020000001320000001,device-A,东门\n\n34020000001320000002,device-A,西门';
  const writes = () =>
    calls
      .filter(({ id }) => ['bind', 'reject'].includes(id))
      .map(({ id }) => id);
  const choose = async () => {
    await dialog.locator('.ant-select-selector').click();
    await page
      .locator('.ant-select-item-option-content')
      .filter({ hasText: platform })
      .click();
    await expect(dialog.locator('.ant-select-selection-item')).toHaveText(
      platform,
    );
  };
  if (scenario.id === 'search')
    return search(ctx, '东门', '西门', 'device-X', true);
  if (scenario.id === 'read-only') {
    return step('撤码不可批量绑定或编辑', async () => {
      await pair('东门', '西门');
      await expect(button(/修\s*改/, grid)).toHaveCount(0);
      await checkCascadePager(ctx, 3, 1, async () => {
        const toast = await denied(open);
        expect(writes()).toEqual([]);
        await capture('denied', toast.locator('..'));
      });
    });
  }
  await step('平台及通道必填，填两条后取消无写入', async () => {
    await expect
      .poll(() => calls.map(({ id }) => id).toSorted())
      .toEqual(['initial', 'options']);
    await expect(button('通道共享').first()).toBeVisible();
    await open.click();
    await submit.click();
    await expect(text('请先选择上级平台')).toBeVisible();
    await choose();
    await submit.click();
    await expect(text('请至少输入一条通道')).toBeVisible();
    await input.fill(draft);
    await expect(input).toHaveValue(draft);
    await expect(text('请至少输入一条通道')).toBeHidden();
    await capture('draft', dialog);
    await button(/取\s*消/, dialog).click();
    await expect(dialog).toBeHidden();
    expect(writes()).toEqual([]);
  });
  await step('重开清空输入，再次选择绑定内容', async () => {
    await open.click();
    await expect(input).toHaveValue('');
    await choose();
    await input.fill(draft);
    await expect(input).toHaveValue(draft);
  });
  if (retry)
    await step('拒绝后保留选择和内容', async () => {
      await submit.click();
      await expect(text('禁止访问, 您没有权限访问此资源。')).toBeVisible();
      await expect(input).toHaveValue(draft);
      await expect(dialog.locator('.ant-select-selection-item')).toHaveText(
        platform,
      );
      await expect(submit).toBeEnabled();
      expect(writes()).toEqual(['reject']);
      await capture('retry', dialog);
    });
  await step('延迟提交后恰好新增两条，核对映射', async () => {
    await submit.click();
    await expect.poll(writes).toEqual(retry ? ['reject', 'bind'] : ['bind']);
    await expect(button(/取\s*消/, dialog)).toBeDisabled();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeVisible();
    await release('bind');
    await expect(text('批量绑定成功，新增 2 条')).toBeVisible();
    await expect(dialog).toBeHidden();
    await pair('东门', '西门');
    await expect(rows.first()).toContainText('34020000001320000001');
    await expect(rows.last()).toContainText('34020000001320000002');
    expect(writes()).toEqual(retry ? ['reject', 'bind'] : ['bind']);
    if (ctx.width === 390) {
      // Bring the two different mapping names into the scrollable area.
      const name = rows.first().getByText('东门', { exact: true });
      await revealCell(page, expect, grid, name);
      // Wheel deltas may be rounded while crossing several wide columns.
      // Align the visible mapping name before comparing the two result rows.
      const { x } = await grid.boundingBox();
      await expect
        .poll(async () => {
          const cell = await name.boundingBox();
          const delta = Math.round(cell.x + cell.width / 2 - (x + 82));
          if (delta !== 0) await page.mouse.wheel(delta, 0);
          // Math.round(-0.5) is -0. A half-pixel cell center is aligned at
          // the same rounded pixel, regardless of the wheel direction.
          return Math.abs(delta);
        })
        .toBe(0);
    }
    await capture('bound', grid.locator('.vxe-table--main-wrapper'));
  });
  if (retry) {
    await step('核对未处理的请求异常次数', async () => {
      expect(ctx.rejections.length).toBe(0);
    });
  }
  return undefined;
}
