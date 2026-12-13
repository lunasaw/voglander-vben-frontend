import { paging } from '../paging.mjs';
export async function run({
  page,
  expect,
  scenario,
  width,
  step,
  capture,
  defect,
  measure,
}) {
  if (scenario.id === 'paging')
    return paging({ page, expect, step, capture }, false);
  let retryLabel;
  const grid = page.locator('.vxe-grid');
  const rows = grid.locator('.vxe-body--row');
  const north = rows.getByText('北门巡检', { exact: true }).first();
  const detail = grid.getByText('详情', { exact: true }).first();
  const history = page.locator('section[aria-labelledby="task-executions"]');
  const drawer = page.locator('.ant-drawer-content');
  const field = grid.locator('input.ant-input').first();
  const close = async () => {
    await drawer.locator('.ant-drawer-close').click();
    await expect(drawer).toBeHidden();
  };
  await step('核对两条任务及详情权限', async () => {
    await expect(north).toBeVisible();
    await expect(
      rows.getByText('南门巡检', { exact: true }).first(),
    ).toBeVisible();
    if (scenario.id === 'readonly') {
      await expect(detail).toHaveCount(0);
      await field.fill('Z');
      await expect(grid.locator('.vxe-table--empty-placeholder')).toBeVisible();
      await expect(north).toHaveCount(0);
      const filters = grid.locator('form');
      if (width === 390) {
        // Keep the search actions above the viewport edge with the result header.
        await grid
          .locator('.vxe-table--header-wrapper')
          .first()
          .scrollIntoViewIfNeeded();
        await expect(filters).toBeInViewport({ ratio: 1 });
      }
      await capture('readonly', filters);
    } else await expect(detail).toBeVisible();
  });
  if (scenario.id === 'readonly') return;
  const probe = scenario.id === 'column-overlay';
  const filtering = scenario.id === 'filter' || probe;
  if (probe)
    await step('记录初次进入任务中心时的列设置位置', async () => {
      await inspectColumns('initial');
    });
  if (filtering)
    await step('按任务 ID 筛选', async () => {
      await field.fill('A');
      await expect(north).toHaveCount(0);
      await expect(
        rows.getByText('南门巡检', { exact: true }).first(),
      ).toBeVisible();
    });
  await step('打开南门执行历史', async () => {
    await detail.click();
    await expect(drawer).toContainText('南门巡检');
    await expect(drawer.getByRole('button', { name: /暂\s*停/ })).toHaveCount(
      filtering ? 1 : 0,
    );
    if (scenario.id === 'empty') {
      await expect(history.getByText('暂无执行记录')).toBeVisible();
      await capture('empty', history);
    }
    if (scenario.id === 'retry') {
      await expect(history).toContainText('执行历史加载失败');
      const label = await history.locator('.ant-alert a').innerText();
      retryLabel = label.trim();
      await capture('failed', history);
      await close();
      await detail.click();
      await history.locator('.ant-alert a').click();
    }
  });
  if (scenario.id !== 'empty')
    await step('核对执行编号及事件', async () => {
      await expect(history.locator('.execution-row')).toContainText('exec-A');
      await expect(history.locator('.event-row')).toContainText('南门开始采集');
      await expect(history).not.toContainText('加载失败');
      await capture(scenario.id === 'retry' ? 'recovered' : 'history', history);
    });
  await close();
  if (scenario.id === 'retry')
    await step('核对历史重试中文文案', async () => {
      await defect(scenario.checkpoint, retryLabel, '重试');
    });
  if (filtering)
    await step('重置恢复北门', async () => {
      await grid.getByRole('button', { name: /重\s*置/ }).click();
      await expect(north).toBeVisible();
      await expect(field).toHaveValue('');
      await capture('reset', grid.locator('form'));
    });
  if (probe)
    await step(scenario.subject, async () => {
      const intercepted = await inspectColumns('toolbar');
      await defect(scenario.checkpoint, !intercepted, true);
    });

  async function inspectColumns(state) {
    const button = grid.locator('button.vxe-toolbar-custom-target');
    await expect(button).toBeVisible();
    await expect(button).toBeEnabled();
    // The initial desktop and narrow views can have different scroll positions.
    // Never scroll the button into a manufactured overlap.
    if (state === 'toolbar') await expect(button).toBeInViewport({ ratio: 1 });
    await capture(state);
    const target = await button.evaluate((el) => {
      const rect = el.getBoundingClientRect();
      const prefs = document
        .elementFromPoint(innerWidth - 8, innerHeight / 2)
        ?.closest('button[title="偏好设置"]');
      const area = prefs?.getBoundingClientRect();
      const left = Math.max(rect.left, area?.left ?? rect.right);
      const top = Math.max(rect.top, area?.top ?? rect.bottom);
      const w = Math.max(
        0,
        Math.min(rect.right, area?.right ?? rect.right) - left,
      );
      const h = Math.max(
        0,
        Math.min(rect.bottom, area?.bottom ?? rect.bottom) - top,
      );
      const midX = rect.left + rect.width / 2;
      const midY = rect.top + rect.height / 2;
      const overlap = w >= 1 && h >= 1;
      const x = overlap ? left + w / 2 : midX;
      const y = overlap ? top + h / 2 : midY;
      const hit = document.elementFromPoint(x, y);
      return {
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height,
        'prefs-present': Boolean(prefs),
        'overlap-width': w,
        'overlap-height': h,
        'sample-x': x,
        'sample-y': y,
        'center-hits-column': el.contains(
          document.elementFromPoint(midX, midY),
        ),
        'sample-hits-column': el.contains(hit),
        'sample-hits-preferences': Boolean(prefs?.contains(hit)),
      };
    });
    for (const [key, value] of Object.entries(target))
      measure(`${state}-${key}`, value);
    const prefsHit = target['sample-hits-preferences'];
    if (state === 'toolbar')
      expect(target['sample-hits-column'] || prefsHit).toBe(true);
    return (
      target['overlap-width'] >= 1 && target['overlap-height'] >= 1 && prefsHit
    );
  }
}
