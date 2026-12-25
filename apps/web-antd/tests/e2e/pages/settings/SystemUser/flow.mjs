import { checkPermissionGrid } from '../../../page-grid.mjs';
import { controls } from '../helper.mjs';
export async function run(ctx) {
  await controls(ctx).ready();
  const {
    page,
    expect,
    calls,
    scenario: { id },
    step,
    capture,
  } = ctx;
  const {
    dialog,
    grid,
    rows,
    action,
    button,
    confirm,
    writes,
    reject,
    retry,
    list,
  } = controls(ctx);
  if (await list(true)) return undefined;
  const edit = action(/修\s*改/);
  if (['dismiss', 'escape'].includes(ctx.scenario.id))
    return controls(ctx).dismiss(
      button(page, /新增用户/),
      dialog.getByPlaceholder('请输入用户名'),
    );
  if (id === 'switch-aria') {
    return step(ctx.scenario.resolvedDefect.subject, async () => {
      const toggle = rows.first().getByRole('switch');
      await toggle.scrollIntoViewIfNeeded();
      await expect(toggle).toHaveClass(/ant-switch-checked/);
      await expect(toggle).toBeVisible();
      const actual = await toggle.getAttribute('aria-checked');
      if (actual === 'true') await expect(toggle).toBeChecked();
      await capture('switch', toggle);
      expect(actual).toBe('true');
    });
  }
  if (id === 'first-focus')
    return step(ctx.scenario.resolvedDefect.subject, async () => {
      await button(page, /新增用户/).click();
      const input = dialog.getByPlaceholder('请输入用户名');
      await input.fill('demo');
      await input.clear();
      await confirm();
      await expect(dialog).toContainText('请输入用户名');
      await capture('focus', dialog);
      const active = await input.evaluate((el) => {
        if (document.activeElement === el) return 'username';
        return document.activeElement?.textContent
          .trim()
          .replaceAll(/\s/g, '') === '确认'
          ? 'confirm'
          : 'other';
      });
      expect(active).toBe('username');
    });
  if (id === 'no-edit') {
    await step('撤销编辑权限，不提供编辑入口', async () => {
      const permissions = async () => {
        await expect(rows).toHaveCount(2);
        await expect(rows.first()).toContainText('alpha');
        await expect(rows.last()).toContainText('beta');
        await expect(action(/删\s*除/)).toBeVisible();
        await expect(edit).toHaveCount(0);
      };
      await checkPermissionGrid(ctx, {
        grid,
        filter: page.getByRole('textbox', { name: '用户名' }).first(),
        fields: ['请输入昵称', '请输入邮箱', '请输入手机号'],
        states: ['请选择状态'],
        permissions,
        snapshot: 'actions',
      });
    });
  } else if (id === 'cancel-status') {
    await step('取消禁用，状态与请求保持不变', async () => {
      const toggle = rows.first().getByRole('switch');
      await expect(toggle).toHaveClass(/ant-switch-checked/);
      await expect(toggle).toHaveAttribute('loading', 'false');
      await toggle.click();
      const modal = page.locator('.ant-modal-confirm');
      await expect(modal).toContainText('用户【alpha】');
      await expect(modal).toContainText('禁用');
      await capture('confirm', modal.locator('.ant-modal-content'));
      await button(modal, /取\s*消/).click();
      await expect(modal).toBeHidden();
      await expect(toggle).toHaveClass(/ant-switch-checked/);
      await expect(toggle).toHaveAttribute('loading', 'false');
    });
  } else if (id === 'required') {
    await step('新增时清空必填用户名，取消不提交', async () => {
      await button(page, /新增用户|新建用户|创建用户/).click();
      const username = dialog.getByPlaceholder('请输入用户名');
      await username.fill('demo');
      await username.clear();
      await confirm();
      await expect(dialog).toContainText('请输入用户名');
      await username.focus();
      await expect(username).toBeFocused();
      await capture('required', dialog);
      await page.keyboard.type('delta');
      await page.keyboard.press('Tab');
      await expect(username).toHaveValue('delta');
      await expect(
        dialog.getByText('请输入用户名', { exact: true }),
      ).toHaveCount(0);
      await expect(dialog).toContainText('请输入密码');
      await capture('corrected', dialog);
      await button(dialog, /取\s*消/).click();
      await expect(dialog).toBeHidden();
    });
  } else {
    const nick = dialog.getByPlaceholder('请输入昵称');
    const email = dialog.getByPlaceholder('请输入邮箱');
    await step('编辑只读用户名，空密码，拦截非法邮箱', async () => {
      await edit.click();
      const username = dialog.getByPlaceholder('用户名不可修改');
      await expect(username).toHaveValue('alpha');
      await expect(username).toBeDisabled();
      await expect(dialog.getByPlaceholder('留空则不修改密码')).toHaveValue('');
      await expect(nick).toHaveValue('东区巡检');
      await expect(dialog).toContainText('巡检专员');
      await email.fill('bad');
      await confirm();
      await expect(dialog).toContainText('请输入正确的邮箱');
      expect(writes()).toEqual([]);
      await capture('invalid', dialog);
    });
    await step('修改昵称，失败保稿，原用户重试且密码字段不提交', async () => {
      await email.fill('alpha@example.invalid');
      await nick.fill('东区复核');
      await reject();
      await expect(nick).toHaveValue('东区复核');
      // After a rejected submission the user can resume editing without
      // losing the draft or dismissing the error to unlock the form.
      await nick.click();
      await expect(nick).toBeFocused();
      await expect(nick).toBeEditable();
      await expect(nick).toHaveValue('东区复核');
      await expect(
        ctx.page
          .getByText('内部服务器错误，请稍后再试。', { exact: true })
          .first(),
      ).toBeVisible();
      await capture('rejected', dialog);
      await retry();
      for (const call of calls.filter((c) => c.method === 'PUT')) {
        expect('password' in call.body).toBe(false);
        expect('username' in call.body).toBe(false);
        expect(call.body.id).toBe(ctx.readFixture('list').items[0].id);
      }
      await expect(rows.first()).toContainText('东区复核');
      await expect(rows.last()).toContainText('西区巡检');
      await controls(ctx).expectFormattedTimes();
      await edit.click();
      await expect(nick).toHaveValue('东区复核');
      await expect(dialog.getByPlaceholder('用户名不可修改')).toHaveValue(
        'alpha',
      );
      await expect(dialog.getByPlaceholder('留空则不修改密码')).toHaveValue('');
      await expect(page.locator('.ant-message-notice').first()).toBeHidden();
      await capture('readback', dialog);
    });
    return undefined;
  }
  expect(writes()).toEqual([]);
  return undefined;
}
