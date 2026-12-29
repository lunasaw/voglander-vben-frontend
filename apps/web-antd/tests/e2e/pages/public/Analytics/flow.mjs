export async function run(ctx) {
  const { page, scenario, step, capture, expect, calls } = ctx;
  await expect(page).toHaveURL(/\/analytics$/);
  const root = page.getByTestId('monitoring-dashboard');
  const refresh = root.getByRole('button', { name: '刷新', exact: true });
  const heading = root.getByRole('heading', { name: '系统监控' });
  const saveLayout = root.getByRole('button', { name: '保存布局', exact: true });
  const widgetPicker = root.getByTestId('monitoring-widget-picker');
  const isOverview = scenario.id === 'overview';
  const isRecover = scenario.id === 'recover';
  if (isOverview) {
    await step(scenario.steps[0], async () => {
      await expect(heading).toBeVisible();
      await expect(saveLayout).toBeVisible();
      await expect(widgetPicker).toBeVisible();
      await expect(root.locator('.live-badge')).toContainText(/数据新鲜|部分可用/);
      await expect.poll(() => calls.map(({ id }) => id)).toEqual(['before']);
      await capture('overview');
    });
    return;
  }
  await step(scenario.steps[0], async () => {
    await expect(heading).toBeVisible();
    await expect(saveLayout).toBeVisible();
    await expect(widgetPicker).toBeVisible();
    if (isRecover) {
      await expect(page.getByText('暂无监控数据')).toBeVisible();
      await expect(root.getByTestId('startup-analysis')).toHaveCount(0);
    }
    if (!isRecover) {
      await expect(root.locator('.live-badge')).toContainText(/数据新鲜|部分可用/);
      await expect(
        root.locator('[data-widget-id="device-online-rate"] h2', { hasText: '设备在线率' }),
      ).toBeVisible();
    }
    await expect.poll(() => calls.map(({ id }) => id)).toEqual(isRecover ? ['failed'] : ['before']);
    await capture(isRecover ? 'failed' : 'before');
  });
  await step(scenario.steps[1], async () => {
    await (isRecover
      ? root.getByRole('button', { name: '重新读取', exact: true }).click()
      : refresh.click());
    await expect.poll(() => calls.map(({ id }) => id)).toEqual(scenario.responses);
    if (isRecover) {
      await expect(page.getByText('暂无监控数据')).toHaveCount(0);
    }
    if (!isRecover) {
      await expect(root.locator('.live-badge')).toContainText(/数据新鲜|部分可用/);
      const deviceWidget = root.locator('[data-widget-id="device-online-rate"]');
      await deviceWidget
        .getByRole('button', { name: '拖拽设备在线率' })
        .dragTo(root.locator('[data-widget-id="channel-online-rate"]'));
      await expect(root.locator('[data-widget-id]').first()).toHaveAttribute(
        'data-widget-id',
        'channel-online-rate',
      );
      await deviceWidget
        .getByRole('button', { name: '上移设备在线率' })
        .click();
      await expect(root.locator('[data-widget-id]').first()).toHaveAttribute(
        'data-widget-id',
        'device-online-rate',
      );
      await deviceWidget
        .getByRole('button', { name: '下移设备在线率' })
        .click();
      await expect(root.locator('[data-widget-id]').first()).toHaveAttribute(
        'data-widget-id',
        'channel-online-rate',
      );
      const recentEventsToggle = widgetPicker.getByRole('checkbox', { name: '近期事件' });
      await recentEventsToggle.uncheck();
      await expect(root.locator('[data-widget-id="event-recent-count"]')).toHaveCount(0);
      await root.getByRole('button', { name: '取消', exact: true }).click();
      await expect(root.locator('[data-widget-id="event-recent-count"]')).toHaveCount(1);
      await recentEventsToggle.uncheck();
      await root.getByRole('button', { name: '恢复默认', exact: true }).click();
      await expect(root.locator('[data-widget-id="event-recent-count"]')).toHaveCount(1);
      await deviceWidget
        .getByRole('button', { name: '拖拽设备在线率' })
        .dragTo(root.locator('[data-widget-id="channel-online-rate"]'));
      await expect(root.locator('[data-widget-id]').first()).toHaveAttribute(
        'data-widget-id',
        'channel-online-rate',
      );
      await saveLayout.click();
      await expect(page.getByText('布局已保存')).toBeVisible();
      await widgetPicker.locator('.picker-scroller').evaluate((element) => {
        element.scrollLeft = 0;
      });
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.locator('[data-layout-region="scroll"]').evaluate((element) => {
        element.scrollTop = 0;
      });
    }
    await capture(isRecover ? 'recovered' : 'after');
  });
}
