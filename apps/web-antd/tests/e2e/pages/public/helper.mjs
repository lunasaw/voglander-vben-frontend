export function button(page, name) {
  return page.getByRole('button', { exact: true, name });
}

export async function loginPage({ page, expect }) {
  await expect(page).toHaveURL(/\/auth\/login(?:\?|$)/);
  await expect(page.getByPlaceholder('请输入用户名')).toBeVisible();
  await expect(page.getByPlaceholder('密码', { exact: true })).toBeVisible();
  await expect(button(page, 'login')).toHaveText('登录');
}

export async function welcome({ page, expect }) {
  await expect(page).toHaveURL(/\/workspace$/);
  const greeting = page.getByText('早安, 样例运维员, 开始您一天的工作吧！');
  await expect(greeting).toBeVisible();
  await expect(page.getByText('快捷导航', { exact: true })).toBeVisible();
  return greeting;
}

export async function overview(ctx) {
  const { page, expect, origin, calls, scenario, readFixture } = ctx;
  await expect(page).toHaveURL(`${origin}/#/analytics`);
  const heading = page.getByRole('heading', {
    exact: true,
    level: 1,
    name: '系统监控',
  });
  await expect(heading).toBeVisible();
  await expect.poll(() => calls.map(({ id }) => id)).toEqual(scenario.responses);
  const dashboard = calls.at(-1);
  expect(dashboard.id).toBe('dashboard');
  expect(dashboard.method).toBe('GET');
  expect(dashboard.path).toBe('/api/api/v1/monitoring/dashboard');
  expect(dashboard.query).toEqual({
    range: '1h',
    scope: 'SYSTEM',
    metricKeys:
      'device.online_rate,device.online_count,channel.online_rate,media.session_count,zlm.node_health_rate,alarm.open_count,alarm.critical_count,event.recent_count',
  });
  const rate = readFixture('dashboard').metrics.find(
    (metric) => metric.metricKey === 'device.online_rate',
  );
  const region = page.getByRole('region', { name: '运行概览' });
  await expect(
    region.getByRole('heading', { name: '设备在线率', exact: true }),
  ).toBeVisible();
  const value = region.locator('.hero-value');
  await expect(value).toBeVisible();
  await expect(value).toHaveText(`${rate.value.toFixed(1)}${rate.unit}`);
  return heading.locator('..');
}

export async function submitForm(ctx, submit, messages, fill, back = '返回') {
  const { page, scenario, capture, expect, step } = ctx;
  const errors = messages.map((msg) => page.getByText(msg, { exact: true }));
  const correct = scenario.id === 'correct';
  const route = page.url();
  const requests = [];
  page.on('request', (req) => {
    if (req.method() === 'POST') requests.push(req.method());
  });
  if (correct) {
    await step(scenario.steps[0], async () => {
      await fill(true);
      await submit.click();
      for (const error of errors) await expect(error).toBeVisible();
      await capture('invalid');
    });
  }
  if (!correct) {
    await step(scenario.steps[0], async () => fill(false));
  }
  await step(scenario.steps[1], async () => {
    if (correct) await fill(false);
    await submit.click();
    for (const error of errors) await expect(error).toHaveCount(0);
    await expect(submit).toBeEnabled();
    await expect(page).toHaveURL(route);
    await capture(correct ? 'corrected' : 'ready');
    await page.getByText(back, { exact: true }).click();
    await loginPage(ctx);
    expect(requests).toEqual([]);
  });
}

export async function credentials(ctx, failure) {
  const { page, expect, calls, scenario, capture } = ctx;
  const { username, password, invalid } = scenario.params;
  const account = page.getByPlaceholder('请输入用户名');
  const secret = page.getByPlaceholder('密码', { exact: true });
  await account.fill(username);
  await secret.fill(failure === 'rejected' ? invalid : password);
  await expect(secret).toHaveAttribute('type', 'password');
  if (failure) {
    await button(page, 'login').click();
    const msg =
      failure === 'rejected' ? '登录失败，请检查登录信息后重试。' : '样例用户信息读取失败';
    await expect(page.getByText(msg, { exact: true })).toBeVisible();
    await expect(button(page, 'login')).toBeEnabled();
    await expect(account).toHaveValue(username);
    await expect(page).toHaveURL(/\/auth\/login/);
    const first = failure === 'failed' ? 3 : 1;
    await expect
      .poll(() => calls.map(({ id }) => id))
      .toEqual(scenario.responses.slice(0, first));
    await capture(failure);
    await secret.fill(password);
  }
  if (scenario.id === 'password') {
    await button(page, 'login').click();
    await expect.poll(() => calls.map(({ id }) => id)).toEqual(['delayed']);
    await expect(button(page, 'login')).toBeDisabled();
    await ctx.release('delayed');
  } else if (failure === 'rejected') {
    await secret.focus();
    await expect(secret).toBeFocused();
    await secret.press('Enter');
  } else {
    await button(page, 'login').press('Enter');
  }
  const greeting = await welcome(ctx);
  expect(calls.map(({ id }) => id)).toEqual(scenario.responses);
  await expect(page.locator('.ant-notification-notice')).toHaveCount(0);
  await capture(
    failure === 'failed' ? 'restored' : 'welcome',
    greeting.locator('..'),
  );
}
