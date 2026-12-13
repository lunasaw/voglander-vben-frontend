export async function run({
  page,
  scenario,
  width,
  expect,
  calls,
  capture,
  step,
  origin,
}) {
  const { target, menu } = scenario.params;
  const main = page.locator('main').first();
  await step(scenario.steps[0], async () => {
    await expect(main).toContainText('快捷导航');
    if (width === 390)
      await page.locator('[data-layout-action="toggle-sidebar"]').click();
    const link = page
      .locator('aside')
      .getByRole('menuitem', { name: menu, exact: true });
    await expect(link).toBeInViewport();
    await expect(link).toHaveAttribute('href', `#${target}`);
    await link.click();
    await expect(page).toHaveURL(`${origin}/#${target}`);
    await expect(page.getByText('加载菜单中...', { exact: true })).toHaveCount(
      0,
    );
    if (width === 390) {
      const mask = page.locator('[data-layout-region="sidebar-mask"]');
      if (await mask.isVisible()) {
        await mask.click({ position: { x: width - 16, y: 140 } });
      }
      await expect(mask).toHaveCount(0);
    }
  });
  await step(scenario.steps[1], async () => {
    expect(calls.map(({ id }) => id)).toEqual(scenario.responses);
    if (scenario.id === 'forbidden-menu') {
      const heading = page.getByText('哎呀！访问被拒绝', { exact: true });
      await expect(heading).toBeVisible();
      await expect(main).toContainText('抱歉，您没有权限访问此页面。');
      await expect(page.getByTestId('settings-tab-sip')).toHaveCount(0);
      await expect(
        page.getByRole('button', { name: '返回首页' }),
      ).toBeVisible();
      await capture('result', heading.locator('..'));
      return;
    }
    const missing = page.getByText('哎呀！未找到页面', { exact: true });
    const version = main.getByText('版本号', { exact: true });
    await expect(missing.or(version)).toBeVisible();
    const absent = await missing.isVisible();
    if (absent) {
      await expect(main).toContainText('抱歉，我们无法找到您要找的页面。');
      await expect(version).toHaveCount(0);
    } else {
      await expect(main).toContainText('开源许可协议');
      await expect(main).toContainText('关于项目');
    }
    // The build timestamp changes on every independent build. Compare the
    // version field and retain the viewport with all license and build details.
    await expect(version).toBeVisible();
    await capture('result', version.locator('..'));
    expect(absent ? 'not-found' : 'about').toBe('about');
  });
}
