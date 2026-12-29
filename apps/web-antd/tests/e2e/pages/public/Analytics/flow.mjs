export async function run(ctx) {
  const { page, expect, calls, scenario, capture, step } = ctx;
  await expect(page).toHaveURL(/\/analytics$/);
  if (scenario.id === 'recover') {
    await step(scenario.steps[0], async () => {
      await expect(page.getByRole('heading', { name: '系统监控' })).toBeVisible();
      await expect(page.getByText('暂无监控数据')).toBeVisible();
      await expect.poll(() => calls.map(({ id }) => id)).toEqual(['dashboardFailed']);
      await capture('unavailable');
    });
    await step(scenario.steps[1], async () => {
      await page.getByRole('button', { name: '重新读取监控数据' }).click();
      await expect.poll(() => calls.map(({ id }) => id)).toEqual(['dashboardFailed', 'dashboard']);
      await capture('recovered');
    });
    return;
  }
  await step(scenario.steps[0], async () => {
    await expect(page.getByRole('heading', { name: '系统监控' })).toBeVisible();
    await expect(page.getByText('数据状态')).toBeVisible();
    if (scenario.id === 'refresh') {
      await expect(page.getByText('设备在线率').first()).toBeVisible();
      await expect(page.getByText('暂无数据')).toHaveCount(0);
    } else {
      await expect(page.getByText('暂无数据').first()).toBeVisible();
      await expect(page.getByText('未知').first()).toBeVisible();
    }
    await expect.poll(() => calls.map(({ id }) => id)).toEqual([scenario.id === 'refresh' ? 'dashboard' : 'empty']);
      await capture(scenario.id === 'refresh' ? 'dashboard' : 'empty');
  });
  if (scenario.id === 'refresh') {
    await step(scenario.steps[1], async () => {
      await page.getByText('15 分钟', { exact: true }).click();
      await expect.poll(() => calls.map(({ id }) => id)).toEqual(['dashboard', 'dashboard15m']);
      await capture('range');
    });
  }
}
