import { button, submitForm } from '../helper.mjs';

export async function run(ctx) {
  const { page, expect, scenario } = ctx;
  const { phone, code } = scenario.params;
  const mobile = page.getByPlaceholder('手机号码');
  const digits = page.locator('input[data-slot="pin-input-slot"]');
  await expect(digits).toHaveCount(6);
  await expect(page.getByText('获取验证码')).toBeVisible();
  await submitForm(
    ctx,
    button(page, '登录'),
    ['手机号码格式错误', '请输入6位验证码'],
    async (invalid) => {
      const number = invalid ? phone.slice(0, 4) : phone;
      await mobile.fill(number);
      await expect(mobile).toHaveValue(number);
      const start = !invalid && scenario.id === 'correct' ? 2 : 0;
      const end = invalid ? 2 : 6;
      await digits.nth(start).pressSequentially(code.slice(start, end));
      for (let i = 0; i < end; i++) {
        await expect(digits.nth(i)).toHaveValue(code[i]);
      }
    },
  );
}
