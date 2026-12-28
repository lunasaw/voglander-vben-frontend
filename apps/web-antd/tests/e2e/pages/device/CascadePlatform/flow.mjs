import { checkCascadePager } from '../../../page-grid.mjs';
import { controls, search } from '../helper.mjs';

export async function run(ctx) {
  const retry = ctx.scenario.id === 'retry';
  const { page, expect, scenario, step, capture, release, width } = ctx;
  const { dialog, grid, button, text, received, pair, denied } = controls(ctx);
  const id = '34020000002000000001';
  const other = '34020000002000000003';
  const add = button(/新增上级平台|创建上级平台/, grid);
  const identifier = dialog.getByPlaceholder('请输入20位国标平台ID');
  const ip = dialog.getByPlaceholder('请输入上级平台IP地址');
  const client = dialog.getByPlaceholder('请输入20位本端客户端ID');
  const create = button('创建平台', dialog);
  const save = button('保存更改', dialog);
  const edit = button(/修\s*改/, grid).first();
  const next = button('下一步', dialog);
  const review = dialog.getByRole('button', { name: '核对配置', exact: true });
  const enterIdentity = async () => {
    await next.click();
    await expect(client).toBeVisible();
    await expect(client).toBeEditable();
    await client.fill('34020000002000000002');
    await next.click();
    await expect(dialog.getByPlaceholder(/默认3600/)).toBeVisible();
  };
  const open = async () => {
    await add.focus();
    await expect(add).toBeFocused();
    await add.press('Enter');
    await expect(identifier).toBeEditable();
    await expect(identifier).toHaveValue('');
    await expect(dialog.getByPlaceholder(/默认5060/)).toHaveValue('5060');
  };
  // Vben dismisses only the current drawer's own overlay. An editable
  // input may already be mounted while the drawer is still sliding in.
  const clickOverlay = async () => {
    const overlay = page.locator('[data-dismissable-drawer]:visible');
    await expect(dialog).toHaveAttribute('data-state', 'open');
    await expect(overlay).toHaveCount(1);
    await expect
      .poll(() =>
        overlay.evaluate((mask) => {
          const panel = mask.nextElementSibling;
          if (!panel?.matches('[role="dialog"]')) return false;
          const moving = [mask, panel].some((el) =>
            el
              .getAnimations()
              .some((a) => a.pending || a.playState === 'running'),
          );
          const rect = mask.getBoundingClientRect();
          return (
            !moving &&
            Boolean(mask.dataset.dismissableDrawer) &&
            document.elementFromPoint(rect.x + 80, rect.y + 400) === mask
          );
        }),
      )
      .toBe(true);
    await overlay.click({ position: { x: 80, y: 400 } });
  };
  if (scenario.id === 'search')
    return search(ctx, id, other, '192.0.2.99', true, 1);
  if (scenario.id === 'read-only') {
    return step('撤销创建编辑权限，列表仍可读', async () => {
      await pair(id, other);
      await expect(edit).toHaveCount(0);
      await checkCascadePager(ctx, 2, 2, async () => {
        const toast = await denied(add);
        await received('list');
        await capture('denied', toast.locator('..'));
      });
    });
  }
  if (['focus', 'validate'].includes(scenario.id)) {
    await step('国标编码错误时聚焦首个错误', async () => {
      await pair(id, other);
      await expect(button(/注册失败/).first()).toBeVisible();
      await open();
      await identifier.fill('123');
      await next.press('Enter');
      await expect(text('平台ID必须符合国标20位格式')).toBeVisible();
      await expect(identifier).toBeFocused();
      await capture('invalid', dialog);
    });
    if (scenario.id === 'focus') {
      return step('取消后焦点回到新增入口或列表', async () => {
        const cancel = button(/取\s*消/, dialog);
        await cancel.focus();
        await expect(cancel).toBeFocused();
        await cancel.press('Enter');
        await expect(dialog).toHaveCount(0);
        await received('list');
        await capture('closed', add);
        const restored = await grid.evaluate((el) =>
          el.contains(document.activeElement)
            ? 'grid'
            : document.activeElement.tagName,
        );
        expect(restored).toBe('grid');
      });
    }
    await step('空闲取消、Esc、可见遮罩关闭均不提交', async () => {
      await button(/取\s*消/, dialog).click();
      await expect(dialog).toBeHidden();
      await open();
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
      if (width > 640) {
        await open();
        await clickOverlay();
        await expect(dialog).toBeHidden();
      }
      await open();
      await identifier.fill(id);
      await ip.fill('192.0.2.21');
      await enterIdentity();
      await expect(dialog.getByPlaceholder(/默认3600/)).toHaveValue('3600');
      const last = dialog.getByPlaceholder(/默认60）/);
      await last.focus();
      await expect(last).toHaveValue('60');
      await expect(last).toBeInViewport();
      await page.keyboard.press('Tab');
      const charset = dialog.getByRole('combobox').last();
      await expect(charset).toBeFocused();
      await expect(charset).toBeInViewport();
      await expect(review).toBeInViewport();
      await last.fill('5');
      await review.click();
      await expect(last).toBeFocused();
      await expect(text('请输入 10 到 300 之间的整数秒')).toBeVisible();
      await received('list');
      await capture('advanced', dialog);
    });
    return undefined;
  }
  await step('新增平台并验证提交期间锁定', async () => {
    await expect(text(other, grid)).toBeVisible();
    await open();
    await identifier.fill(id);
    await ip.fill('192.0.2.21');
    await enterIdentity();
    await button('上一步', dialog).click();
    await expect(client).toHaveValue('34020000002000000002');
    await next.click();
    await expect(dialog.getByPlaceholder(/默认3600/)).toBeVisible();
    await review.click();
    await expect(text('192.0.2.21', dialog)).toBeVisible();
    await button('修改本端身份', dialog).click();
    await expect(client).toBeVisible();
    await expect(client).toHaveValue('34020000002000000002');
    await button('返回核对', dialog).click();
    await capture('create', dialog);
    await create.click();
    await received('initial', 'create');
    await expect(button(/取\s*消/, dialog)).toBeDisabled();
    await page.keyboard.press('Enter');
    await page.keyboard.press('Escape');
    if (width > 640) await clickOverlay();
    await expect(dialog).toBeVisible();
    await received('initial', 'create');
    await release('create');
    await expect(dialog).toBeHidden();
    await pair(id, other);
  });
  await step('编辑回填和只读标识', async () => {
    await edit.click();
    await expect(identifier).toBeDisabled();
    await expect(identifier).toHaveValue(id);
    await expect(ip).toHaveValue('192.0.2.21');
    await button('本端身份', dialog).click();
    await expect(client).toBeVisible();
    await expect(client).toHaveValue('34020000002000000002');
    await button('上级平台', dialog).click();
    await expect(text('平台已创建')).toBeHidden({ timeout: 8000 });
    await capture('edit', dialog);
    await ip.fill('192.0.2.31');
    await button('核对配置', dialog).first().click();
    await expect(
      dialog.locator('s').filter({ hasText: '192.0.2.21' }),
    ).toBeVisible();
  });
  if (retry)
    await step('保存拒绝后保稿并解锁', async () => {
      await save.click();
      await expect(text('内部服务器错误，请稍后再试。')).toBeVisible();
      await button('修改上级平台', dialog).click();
      await expect(ip).toHaveValue('192.0.2.31');
      await button('返回核对', dialog).click();
      await expect(save).toBeEnabled();
      await capture('retry', dialog);
    });
  await step('保存成功并重新打开核对新地址', async () => {
    await save.click();
    await expect(dialog).toBeHidden();
    await expect(text('192.0.2.31', grid)).toBeVisible();
    await edit.click();
    await expect(ip).toHaveValue('192.0.2.31');
    await expect(identifier).toHaveValue(id);
    await received(
      'initial',
      'create',
      'list',
      ...(retry ? ['reject'] : []),
      'update',
      'saved',
    );
    await expect(text('更改已保存')).toBeHidden({ timeout: 8000 });
    await capture('saved', dialog);
    await button(/取\s*消/, dialog).click();
    await expect(dialog).toBeHidden();
    await button('改心跳', grid).first().click();
    const interval = dialog.getByPlaceholder(/默认60）/);
    await expect(interval).toBeFocused();
    await expect(interval).toHaveValue('60');
    await interval.fill('30');
    await review.click();
    await expect(dialog.locator('s')).toHaveText(['60']);
    await expect(dialog.locator('s').locator('..')).toContainText('30');
    await button(/取\s*消/, dialog).click();
    await expect(dialog).toBeHidden();
  });
  if (retry) {
    await step('核对未处理的请求异常次数', async () => {
      expect(ctx.rejections.length).toBe(0);
    });
  }
  return undefined;
}
