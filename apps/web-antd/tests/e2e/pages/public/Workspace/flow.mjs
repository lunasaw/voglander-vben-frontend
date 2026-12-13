import { credentials, loginPage, overview, welcome } from '../helper.mjs';

export async function run(ctx) {
  const { page, expect, capture, step, scenario, width, defect } = ctx;
  if (scenario.id === 'profile') {
    await step('用户信息读取失败，重新登录恢复昵称', async () => {
      await loginPage(ctx);
      await credentials(ctx, 'failed');
    });
    return;
  }
  const greeting = await welcome(ctx);
  await expect(page.locator('.ant-notification-notice')).toHaveCount(0);
  if (scenario.id === 'toolbar') {
    const control = page
      .locator('header button:visible')
      .filter({ has: page.locator('svg.lucide-log-out') });
    await expect(control).toHaveCount(1);
    await expect(control).toBeVisible();
    const box = await control.boundingBox();
    const right = box.x + box.width;
    await step(scenario.steps[0], async () => {
      ctx.measure('right', right);
      expect(box.x).toBeLessThan(width);
      expect(box.width).toBeGreaterThan(0);
      expect(box.y).toBeLessThan(60);
    });
    await step(scenario.step, async () => {
      await capture('toolbar');
      await defect(scenario.checkpoint, right <= width, true);
    });
    return;
  }
  const chart = page.getByText('图表', { exact: true });
  await step(scenario.steps[0], async () => {
    await expect(page.getByText('不要等待机会，而要创造机会。')).toBeVisible();
    await capture('welcome', greeting.locator('../..'));
    const shortcuts = chart.locator('../../..');
    if (width === 390) {
      await shortcuts.evaluate((card) => card.scrollIntoView({ block: 'end' }));
      await expect
        .poll(async () => {
          const box = await shortcuts.boundingBox();
          return box.y;
        })
        .toBeGreaterThan(450);
    }
    await chart.scrollIntoViewIfNeeded();
    await expect(chart).toBeInViewport();
    await capture('shortcuts', shortcuts);
  });
  await step(scenario.steps[1], async () => {
    await chart.click();
    await capture('overview', await overview(ctx));
  });
  await step(scenario.steps[2], async () => {
    await page.goBack();
    await welcome(ctx);
    await expect(chart).toBeVisible();
  });
}
