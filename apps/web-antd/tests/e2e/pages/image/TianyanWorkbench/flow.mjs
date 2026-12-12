export async function run({
  page,
  expect,
  scenario,
  step,
  capture,
  defect,
  calls,
}) {
  const cards = page.locator('.ty-cards');
  const search = page.getByRole('region', { name: '事件搜索' });
  const region = page.getByTestId('tianyan-region-open');
  const pic = async (name) => {
    await expect(cards).toContainText(`${name}晨检`);
    await expect
      .poll(() => cards.getByAltText(name).evaluate((img) => img.naturalWidth))
      .toBe(scenario.id === 'selection' && name === '南门' ? 260 : 240);
  };
  await step('检查初始目录及证据', async () => {
    await expect(region).toBeVisible();
    if (scenario.id === 'search') {
      const error = page.getByText('事件目录暂时不可用，稍后可重试。');
      await expect(error).toBeVisible();
      await capture('error', error);
    } else await pic('南门');
  });
  if (scenario.id === 'selection') {
    let stale = false;
    const detail = page.locator('.ty-current');
    const image = page.getByTestId('tianyan-evidence-image');
    await step('打开南门后切至北园区', async () => {
      await cards.getByText('南门晨检').click();
      await expect(detail.locator('h1')).toHaveText('南门晨检');
      await expect
        .poll(() => image.evaluate((node) => node.naturalWidth))
        .toBe(260);
      expect(calls.filter((c) => c.id === 'open0')).toHaveLength(2);
      await capture('before', detail);
      await region.click();
      await page.getByTestId('tianyan-region-990102').click();
      await page.getByTestId('tianyan-region-apply').click();
      await expect(region).toContainText('北园区');
    });
    await step('核对新目录及旧详情状态', async () => {
      await page.locator('.ty-tools').getByText('搜索').click();
      await expect(search).toContainText('北门晨检');
      await expect(search).not.toContainText('南门晨检');
      stale = await detail.isVisible();
      if (stale) {
        await expect(detail.locator('h1')).toHaveText('南门晨检');
        await expect(image).toHaveAttribute('src', /media\/frame-0$/);
        expect(await image.evaluate((node) => node.naturalWidth)).toBe(260);
      } else {
        await expect(image).toHaveCount(0);
      }
      await capture('after');
      await search.getByText('北门晨检').click();
      await expect(detail.locator('h1')).toHaveText('北门晨检');
      await expect(image).toHaveAttribute('src', /media\/frame-1$/);
      await expect
        .poll(() => image.evaluate((node) => node.naturalWidth))
        .toBe(240);
      await capture('current', detail);
    });
    return step('核对切区后旧详情清理', async () => {
      await defect(scenario.checkpoint, stale, false);
    });
  }
  if (scenario.id === 'region') {
    await step('选择北园区并检查证据替换', async () => {
      await capture('south', cards);
      await region.click();
      await page.getByTestId('tianyan-region-990102').click();
      await expect(
        page.getByTestId('tianyan-open-region-collection'),
      ).toHaveCount(0);
      await page.getByTestId('tianyan-region-apply').click();
      await expect(region).toContainText('北园区');
      await pic('北门');
      await expect(cards).not.toContainText('南门');
      await capture('north', cards);
    });
    await step('查看北门事件证据', async () => {
      await cards.getByText('北门晨检').click();
      const detail = page.locator('.ty-current');
      await expect(detail.locator('h1')).toHaveText('北门晨检');
      await expect
        .poll(() =>
          page
            .getByTestId('tianyan-evidence-image')
            .evaluate((img) => img.naturalWidth),
        )
        .toBe(240);
      await capture('detail', detail);
    });
  } else
    await step('事件检索核对结果', async () => {
      await page.locator('.ty-tools').getByText('搜索').click();
      await page
        .getByPlaceholder('搜索事件、机位、行政代码')
        .fill(scenario.id === 'empty' ? '未分配' : '北门');
      if (scenario.id === 'empty') {
        await expect(cards).toBeHidden();
        await expect(search).toContainText('当前条件没有事件');
        await capture('empty', search);
      } else {
        await pic('北门');
        await expect(search).toContainText('北门晨检');
        await capture('result', search);
      }
    });
  return undefined;
}
