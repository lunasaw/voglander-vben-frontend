export async function run({ page, expect, scenario, capture, step, calls }) {
  const map = page.locator('.map-surface');
  const panel = page.locator('.map-panel');
  const detail = page.locator('.map-detail');
  const pins = map.locator('.device-map-pin');
  if (scenario.id === 'reload')
    await step('无底图可搜索，重新加载配置', async () => {
      await expect(map).toContainText('高德底图待配置');
      await capture('missing', map.locator('.map-empty'));
      const search = page.locator('.map-search input');
      await search.fill('空白');
      await expect(panel).toContainText('没有符合筛选条件的设备');
      await search.fill('南门');
      await expect(panel.locator('[data-device]')).toHaveCount(1);
      await expect(panel.locator('[data-device="D0"]')).toContainText('南门');
      await capture('filtered', panel);
      await search.fill('');
      // Wait for the page's own 5 s overview refresh to read the new configuration.
      await expect(map.locator('.map-controls')).toBeVisible({
        timeout: 12_000,
      });
    });
  await step('核对地图点位数量和状态', async () => {
    await expect(pins).toHaveCount(2);
    await expect(map.locator('.map-legend')).toContainText('在线 1');
    await expect(map.locator('.map-legend')).toContainText('离线 1');
    expect(calls.filter((c) => c.id === 'loaded')).toHaveLength(1);
    if (scenario.id === 'pins') await capture('points', map);
  });
  for (const i of scenario.id === 'pins' ? [0, 1] : [0])
    await step(`选中设备 D${i}`, async () => {
      const name = i ? '北门' : '南门';
      await map.getByRole('button', { name, exact: true }).click();
      await expect(detail.locator('h3')).toHaveText(name);
      await expect(detail).toContainText(`D${i}`);
      await expect(detail).toContainText(i ? '121, 31' : '120, 30');
      await expect(detail).not.toContainText(i ? '南门' : '北门');
      await expect(detail.getByText('在地图上定位')).toBeVisible();
      const frame = i ? 'north' : 'restored';
      await (i || scenario.id === 'reload'
        ? capture(frame, panel)
        : panel.getByText('返回列表').click());
    });
}
