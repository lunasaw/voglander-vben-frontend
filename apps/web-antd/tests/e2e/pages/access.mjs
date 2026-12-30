// Use a real permitted landing page so the negative case can distinguish a missing
// menu from an empty navigation tree. Only the direct URL is used for hidden pages.
export function accessCases(route) {
  if (route.kind !== 'business') return [];
  const landing =
    route.menu?.landing ??
    (route.id === 'Analytics' ? 'Workspace' : 'Analytics');
  const useWorkspace = landing === 'Workspace';
  const entry = useWorkspace ? '/workspace' : '/analytics';
  const dashboard = !useWorkspace;
  const landingResponses = dashboard ? ['dashboard'] : [];
  const base = {
    access: true,
    entry,
    homePath: entry,
    extraPages: [landing],
    params: {
      title: route.title,
      target: route.direct ?? route.path,
      landing: useWorkspace ? '快捷导航' : '系统监控',
      marker: route.menu?.marker,
      ...(dashboard ? { dashboard: true } : {}),
    },
  };
  const denied = {
    ...base,
    id: 'access-denied',
    title: '撤销授权后隐藏菜单并阻止直达',
    denied: true,
    roles: ['viewer'],
    kind: 'permission',
    responses: landingResponses,
    snapshots: ['blocked'],
    steps: [
      '核对授权首页存在且目标菜单不可见',
      '直接访问目标地址进入未找到页面且无业务请求',
    ],
  };
  if (route.hidden) return [denied];
  return [
    {
      ...base,
      id: 'access-menu',
      title: `从授权菜单进入${route.title}`,
      kind: 'interaction',
      responses: [...landingResponses, ...route.menu.responses],
      codes: route.menu.codes ?? [],
      snapshots: ['entry'],
      steps: ['从首页打开侧栏并核对授权路径', '点击菜单并核对目标业务内容'],
    },
    denied,
  ];
}

export async function run({
  page,
  expect,
  capture,
  step,
  scenario,
  width,
  origin,
  calls,
  groups,
}) {
  const { target, title, landing, marker, dashboard } = scenario.params;
  const content = page.locator('main').first();
  const sidebar = page.locator('aside[data-layout-region="sidebar"]');
  const mask = page.locator('[data-layout-region="sidebar-mask"]');
  const link = sidebar.getByRole('menuitem', { name: title, exact: true });
  await step(scenario.steps[0], async () => {
    await expect(content).toContainText(landing);
    if (dashboard) {
      await expect(
        content.getByRole('heading', { name: landing, exact: true }),
      ).toBeVisible();
      await expect(content.getByText('设备在线率').first()).toBeVisible();
      await expect
        .poll(() => calls.map((call) => call.id))
        .toEqual(['dashboard']);
      // The broker matches the declared values. Also reject any undeclared keys.
      expect(Object.keys(calls[0].query).toSorted()).toEqual([
        'metricKeys',
        'range',
        'scope',
      ]);
    }
    if (width === 390) {
      // Ant's loading notice can sit over the toggle. Hovering it pauses
      // dismissal and blocks the click, so let it exit before moving there.
      await page
        .getByText('加载菜单中...', { exact: true })
        .waitFor({ state: 'hidden' });
      await page.locator('[data-layout-action="toggle-sidebar"]').click();
    }
    await expect(sidebar).toBeInViewport();
    if (width === 390) await expect(mask).toBeVisible();
    if (scenario.denied) {
      await expect(sidebar.getByText('概览', { exact: true })).toBeVisible();
      await expect(
        sidebar.locator('a[role="menuitem"]').filter({ hasText: title }),
      ).toHaveCount(0);
      return;
    }
    for (const group of groups) {
      const parent = sidebar.getByText(group.title, { exact: true });
      await expect(parent).toBeVisible();
      if (!(await link.isVisible())) await parent.click();
    }
    await expect(link).toBeInViewport();
    await expect(link).toHaveAttribute('href', `#${target}`);
    await capture('entry', link);
  });
  await step(scenario.steps[1], async () => {
    if (scenario.denied) {
      await page.goto(`${origin}/#${target}`);
      await expect(page).toHaveURL(`${origin}/#${target}`);
      const message = page.getByText('哎呀！未找到页面', { exact: true });
      await expect(message).toBeVisible();
      await expect(
        page.getByText('抱歉，我们无法找到您要找的页面。', { exact: true }),
      ).toBeVisible();
      await expect(
        page.getByRole('button', { name: /返回首页/ }),
      ).toBeVisible();
      // A direct visit with access revoked cannot issue any request beyond the registered landing page.
      if (dashboard)
        expect(calls.map((call) => call.id)).toEqual(['dashboard']);
      else expect(calls).toHaveLength(0);
      await capture('blocked', message.locator('..'));
      return;
    }
    await link.click();
    await expect(page).toHaveURL(`${origin}/#${target}`);
    await expect(content).toContainText(marker);
    if (target === '/tianyan') {
      // Map focus switches Vben to content-only mode. Tianyan has its own
      // aside, so only check for leftovers from the platform navigation.
      await expect(
        page.locator('.ty-map-focus').getByTestId('tianyan-map'),
      ).toBeVisible();
      await expect(sidebar).toHaveCount(0);
      await expect(mask).toHaveCount(0);
    } else if (width === 390) {
      await expect(mask).toBeVisible();
      await mask.click({ position: { x: width - 16, y: 140 } });
      await expect(mask).toHaveCount(0);
    }
    await expect(
      page.getByText('哎呀！未找到页面', { exact: true }),
    ).toHaveCount(0);
    await expect
      .poll(() =>
        scenario.responses.every((id) => calls.some((call) => call.id === id)),
      )
      .toBe(true);
  });
}
