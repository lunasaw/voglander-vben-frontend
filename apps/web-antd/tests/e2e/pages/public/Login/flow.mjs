import { button, credentials, loginPage, welcome } from '../helper.mjs';

export async function run(ctx) {
  const { page, expect, capture, step, scenario } = ctx;
  await loginPage(ctx);
  const entry = page.url();
  const attempts = [];
  const sessionReads = [];
  page.on('request', (req) => {
    const { pathname } = new URL(req.url());
    if (
      [
        '/api/auth/codes',
        '/api/system/menu/permissions',
        '/api/user/info',
      ].includes(pathname)
    ) {
      sessionReads.push([req.method(), pathname]);
    }
    if (pathname === '/api/auth/login') attempts.push(req.method());
  });
  await step('核对密码页入口及记住账号', async () => {
    for (const name of [
      '手机号登录',
      '扫码登录',
      '忘记密码?',
      '创建账号',
      '其他登录方式',
    ]) {
      await expect(page.getByText(name, { exact: true })).toHaveCount(0);
    }
    const remember = page.getByRole('checkbox');
    await expect(remember).not.toBeChecked();
    if (scenario.id === 'password') {
      await remember.press('Space');
      await expect(remember).toBeChecked();
      await capture('password');
    }
  });
  if (scenario.id === 'required') {
    await step(scenario.steps[1], async () => {
      await button(page, 'login').click();
      for (const msg of ['请输入用户名', '请输入密码']) {
        await expect(page.getByText(msg, { exact: true })).toBeVisible();
      }
      await capture('required');
      expect(attempts).toEqual([]);
      expect(sessionReads).toEqual([]);
    });
    return;
  }
  await step('凭据校验与工作台落地', async () => {
    await credentials(ctx, scenario.id === 'retry' ? 'rejected' : undefined);
    expect(
      sessionReads
        .slice(0, 2)
        .toSorted((a, b) => a.join(',').localeCompare(b.join(','))),
    ).toEqual([
      ['GET', '/api/auth/codes'],
      ['GET', '/api/user/info'],
    ]);
    expect(sessionReads.slice(2)).toEqual([
      ['GET', '/api/system/menu/permissions'],
    ]);
    expect(attempts).toEqual(scenario.responses.map(() => 'POST'));
  });
  if (scenario.id === 'password') {
    await step(scenario.steps[2], async () => {
      await page.goto(entry);
      await welcome(ctx);
      await expect(button(page, 'login')).toHaveCount(0);
      expect(attempts).toEqual(['POST']);
    });
  }
}
