export async function run(ctx) {
  const { page, scenario, step, capture, expect, calls } = ctx;
  await expect(page).toHaveURL(/\/analytics$/);
  const root = page.getByTestId('monitoring-dashboard');
  const refresh = root.getByRole('button', { name: '刷新', exact: true });
  const heading = root.getByRole('heading', { name: '系统监控' });
  const isRecover = scenario.id === 'recover';
  await step(scenario.steps[0], async () => {
    await expect(heading).toBeVisible();
    if (isRecover) {
      await expect(page.getByText('指标总览暂不可用')).toBeVisible();
    }
    if (!isRecover) {
      await expect(page.getByText(/数据新鲜|部分可用/)).toBeVisible();
      await expect(page.getByText('设备在线率')).toBeVisible();
    }
    await expect.poll(() => calls.map(({ id }) => id)).toEqual(isRecover ? ['failed', 'fallback'] : ['before']);
    await capture(isRecover ? 'failed' : 'before');
  });
  await step(scenario.steps[1], async () => {
    await refresh.click();
    await expect.poll(() => calls.map(({ id }) => id)).toEqual(scenario.responses);
    if (isRecover) {
      await expect(page.getByText('指标总览暂不可用')).toHaveCount(0);
    }
    if (!isRecover) {
      await expect(page.getByText(/数据新鲜|部分可用/)).toBeVisible();
    }
    await capture(isRecover ? 'recovered' : 'after');
  });
}
