import { button, submitForm } from '../helper.mjs';

export async function run(ctx) {
  const { page, expect, scenario } = ctx;
  const email = page.getByPlaceholder('example@example.com');
  const submit = button(page, 'submit');
  await expect(submit).toHaveText('发送重置链接');
  await submitForm(ctx, submit, ['你输入的邮箱格式不正确'], async (invalid) => {
    const address = invalid ? 'sample@' : scenario.params.email;
    await email.fill(address);
    await expect(email).toHaveValue(address);
  });
}
