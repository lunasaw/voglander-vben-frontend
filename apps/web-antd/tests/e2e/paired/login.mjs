import assert from 'node:assert/strict';

import { button, credentials, loginPage } from '../pages/public/helper.mjs';

export const flow = import.meta.filename;

export function register({ from, add, getCase }) {
  for (const [id, code, title] of [
    ['unknown', 600_101, '账号不存在'],
    ['invalid', 600_102, '密码错误'],
    ['disabled', 600_103, '账号禁用'],
  ]) {
    const rejected = from(
      `pair:login:${id}`,
      'POST',
      '/api/auth/login',
      200,
      code,
    );
    assert.deepEqual(Object.keys(rejected.exactRequest).toSorted(), [
      'password',
      'username',
    ]);
    assert.ok(!rejected.body.data?.accessToken);
    add(
      {
        ...getCase('retry'),
        id,
        title: `${title}后用有效账号恢复`,
        attempt: rejected.exactRequest,
        message: rejected.body.msg,
        steps: [
          `${title}后仍停留登录页，不读身份或菜单`,
          '仅成功登录后读取身份、权限和菜单',
        ],
        responses: [id, 'accepted'],
      },
      'retry',
      { [id]: rejected },
    );
  }
}

export async function run(ctx) {
  const { page, expect, step, scenario, capture, calls, measure } = ctx;
  await loginPage(ctx);
  const reads = [];
  page.on('request', (request) => {
    const { pathname } = new URL(request.url());
    if (pathname.startsWith('/api/') && pathname !== '/api/auth/login')
      reads.push(`${request.method()} ${pathname}`);
  });
  await step(scenario.steps[0], async () => {
    const { username, password } = scenario.attempt;
    const account = page.getByPlaceholder('请输入用户名');
    const secret = page.getByPlaceholder('密码', { exact: true });
    await account.fill(username);
    await secret.fill(password);
    await expect(secret).toHaveAttribute('type', 'password');
    await button(page, 'login').click();
    const error = page.locator('.ant-message-error');
    await expect(error).toBeVisible();
    await expect(error).toHaveText(/\S+/);
    const text = await error.textContent();
    measure('contract-message-visible', text.includes(scenario.message));
    await expect(account).toHaveValue(username);
    await expect(button(page, 'login')).toBeEnabled();
    await loginPage(ctx);
    expect(calls.map((c) => c.id)).toEqual([scenario.id]);
    expect(reads).toEqual([]);
    await capture('rejected', error);
  });
  await step(scenario.steps[1], async () => {
    await credentials(ctx);
    expect(reads.slice(0, 2).toSorted((a, b) => a.localeCompare(b))).toEqual([
      'GET /api/auth/codes',
      'GET /api/user/info',
    ]);
    expect(reads.slice(2)).toEqual(['GET /api/system/menu/permissions']);
  });
}
