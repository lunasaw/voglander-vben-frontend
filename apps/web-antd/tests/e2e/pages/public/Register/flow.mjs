import { button, submitForm } from '../helper.mjs';

export async function run(ctx) {
  const { page, expect, scenario } = ctx;
  const { username, password } = scenario.params;
  const agreement = page.getByRole('checkbox');
  const account = page.getByPlaceholder('请输入用户名');
  const confirm = page.getByPlaceholder('确认密码');
  await expect(agreement).not.toBeChecked();
  await expect(page.getByText('隐私政策 & 条款')).toBeVisible();
  await submitForm(
    ctx,
    button(page, 'register'),
    ['两次输入的密码不一致', '请同意隐私政策和条款'],
    async (invalid) => {
      await account.fill(username);
      await page.getByPlaceholder('密码', { exact: true }).fill(password);
      await confirm.fill(invalid ? password.slice(1) : password);
      await expect(account).toHaveValue(username);
      await expect(page.locator('input[type=password]')).toHaveCount(2);
      if (!invalid) {
        await agreement.press('Space');
        await expect(agreement).toBeChecked();
      }
    },
    '去登录',
  );
}
