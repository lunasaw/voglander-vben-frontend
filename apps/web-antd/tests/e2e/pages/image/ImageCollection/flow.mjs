import { revealCell } from '../../device/helper.mjs';
import { checkBounds, paging } from '../paging.mjs';
export async function run({
  page,
  expect,
  scenario,
  step,
  capture,
  release,
  calls,
  width,
  measure,
}) {
  async function checkRegionAction() {
    const action = page
      .locator('.collection-page .vxe-table--main-wrapper')
      .getByRole('button', { name: '按创建时区划筛选' })
      .first();
    await expect(action).toBeVisible();
    const remaining = await action.evaluate((button) => {
      const rect = button.getBoundingClientRect();
      const cell = button.closest('td');
      const body = button.closest('.vxe-table--body-wrapper');
      const bottom = Math.min(
        cell.getBoundingClientRect().bottom,
        body.getBoundingClientRect().top + body.clientHeight,
      );
      return bottom - rect.bottom;
    });
    measure('regionActionSpace', remaining);
    expect(remaining).toBeGreaterThanOrEqual(0);
  }
  if (scenario.id === 'paging') {
    await paging(
      { page, expect, step, capture, width, measure, scenario },
      'collection',
    );
    return checkRegionAction();
  }
  const list = page.locator('.collection-page').last();
  const drawer = page.getByRole('dialog');
  const create = page.getByTestId('image-collection-create');
  const name = drawer.getByTestId('image-collection-task-name');

  const submit = drawer.getByRole('button', { name: '新建采集' });
  const cancel = drawer.getByRole('button', { name: /取\s*消/ });
  const writes = () =>
    calls
      .filter(
        (c) =>
          c.method === 'POST' && c.path.endsWith('/image-collection-tasks'),
      )
      .map((c) => c.id);

  const changing = scenario.id === 'change';
  async function region(scope, code) {
    await scope.getByTestId('image-region-open').click();
    await scope.getByTestId(`image-region-${code}`).click();
    await scope.getByTestId('image-region-apply').click();
    await expect(scope.getByTestId('image-region-control')).toContainText(code);
  }
  async function choose(label) {
    const combo = drawer.getByRole('combobox');
    await combo.focus();
    await combo.press('ArrowDown');
    await expect(
      page.getByText(label, { exact: false }).filter({ visible: true }).first(),
    ).toBeVisible();
    await page
      .getByText(label, { exact: false })
      .filter({ visible: true })
      .first()
      .click();
    await expect(
      drawer.locator('.ant-select-selection-item').filter({ hasText: label }),
    ).toBeVisible();
  }
  async function open() {
    await create.click();
    await expect(name).toHaveValue('');
    await expect(name).toBeFocused();
    await expect(drawer.getByText('单次', { exact: true })).toBeVisible();
    await expect(drawer.getByTestId('image-region-control')).toContainText(
      '990101',
    );
  }
  if (scenario.id === 'row-clip') {
    let fits;
    await step('核对任务编号及其所在表格行', async () => {
      const cell = list
        .locator('.vxe-table--main-wrapper td')
        .filter({ hasText: '南门巡检' });
      const id = cell.locator('code');
      await expect(id).toHaveText('task-0');
      await expect(id).toBeVisible();
      await cell.scrollIntoViewIfNeeded();
      const bounds = await cell.boundingBox();
      const label = await id.boundingBox();
      measure('cellBottom', bounds.y + bounds.height);
      measure('idBottom', label.y + label.height);
      fits = label.y + label.height <= bounds.y + bounds.height;
      await checkRegionAction();
      await capture('row', cell);
    });
    return step('核对任务编号下缘', async () => {
      expect(fits).toBe(true);
    });
  }
  await step('列表切换至南园区', async () => {
    await expect(list).toContainText('北门巡检');
    await region(list, '990101');
    await expect
      .poll(() => calls.filter((c) => c.id === 'south').length)
      .toBe(2);
    await expect(page.locator('.collection-page')).toHaveCount(1);
    await expect(list).not.toContainText('北门巡检');
    await expect(list).toContainText('南门巡检');
    if (scenario.id === 'query') {
      await expect(create).toHaveCount(0);
    }
  });
  if (scenario.id === 'query')
    return checkBounds(
      { page, expect, step, capture, width, measure, scenario },
      list.getByTestId('image-region-control'),
      list.locator('.vxe-grid form'),
      'region',
    );
  await step('核对新建默认值与区域回填', async () => {
    await open();
    if (changing) await capture('initial', drawer);
  });
  if (scenario.id === 'focus') {
    return step('键盘取消后返回可操作列表控件', async () => {
      await cancel.focus();
      await expect(cancel).toBeFocused();
      await cancel.press('Enter');
      await expect(drawer).toBeHidden();
      await expect(create).toBeVisible();
      expect(writes()).toEqual([]);
      await capture('cancel', create);
      const focused = await page.evaluate(() => document.activeElement.tagName);
      const returned = await page.evaluate(
        () =>
          document.activeElement.matches(
            '[data-testid="image-collection-create"]',
          ) || !!document.activeElement.closest('.collection-page'),
      );
      measure('focusBody', focused === 'BODY');
      expect(returned ? 'list' : focused).toBe('list');
    });
  }
  if (scenario.id === 'validate') {
    await step('空提交聚焦任务名称且不写入', async () => {
      await submit.click();
      await expect(drawer).toContainText('请填写有效的任务和机位');
      await expect(name).toBeFocused();
      await capture('invalid', drawer);
      await name.fill('未提交草稿');
      await cancel.click();
      await expect(drawer).toBeHidden();
    });
    await step('重开清空草稿，Esc 及可见遮罩关闭', async () => {
      await open();
      await page.keyboard.press('Escape');
      await expect(drawer).toBeHidden();
      await open();
      await (width > 640 ? page.mouse.click(30, 300) : cancel.click());
      await expect(drawer).toBeHidden();
      expect(writes()).toEqual([]);
    });
    return undefined;
  }
  await step('验证区域通道与旧选择清理', async () => {
    if (scenario.id === 'retry') {
      const alert = drawer.locator('.ant-alert-message');
      await expect(alert).toBeVisible();
      await expect(alert).toHaveText('无权查看该区域的采集通道。');
      await expect(drawer.locator('.ant-select-disabled')).toBeVisible();
      await capture('denied', drawer);
      await region(drawer, '990101');
    }
    await choose('南门 / 全景');
    await name.fill('园区晨检');
    if (changing) {
      await region(drawer, '990102');
      await expect(drawer).not.toContainText('南门 / 全景');
      await expect(drawer.getByText('选择本区域内的设备及通道')).toBeVisible();
      await choose('北门 / 全景');
      await expect(name).toHaveValue('园区晨检');
      await capture('switched', drawer);
    }
  });
  if (!changing)
    await step('保存失败后保留名称与机位', async () => {
      await submit.click();
      await expect(drawer).toContainText('任务名称重复');
      await expect(name).toHaveValue('园区晨检');
      await expect(drawer).toContainText('南门 / 全景');
      await expect(submit).toBeEnabled();
      await capture('draft', drawer);
    });
  await step('锁定提交、阻止误关并核对刷新', async () => {
    const id = changing ? 'save1' : 'save0';
    await submit.focus();
    await page.keyboard.press('Enter');
    await expect.poll(writes).toEqual(changing ? [id] : ['reject', id]);
    await expect(drawer.locator('.collection-create')).toHaveAttribute(
      'inert',
      '',
    );
    await expect(cancel).toBeDisabled();
    await expect(
      drawer.locator('.collection-create-drawer-header button'),
    ).toBeDisabled();
    await page.keyboard.press('Enter');
    await page.keyboard.press('Escape');
    if (width > 640) await page.mouse.click(30, 300);
    await expect(drawer).toBeVisible();
    expect(writes()).toEqual(changing ? [id] : ['reject', id]);
    await release(id);
    await expect(drawer).toBeHidden();
    await expect
      .poll(() => calls.at(-1)?.id)
      .toBe(changing ? 'read1' : 'read0');
    if (changing) await expect(list).not.toContainText('园区晨检');
  });
  await step('核对创建区域内唯一任务、编号和机位', async () => {
    if (changing) {
      await region(list, '990102');
      await expect
        .poll(() => calls.filter((c) => c.id === 'north').length)
        .toBe(2);
      await expect(page.locator('.collection-page')).toHaveCount(1);
    }
    const task = list
      .locator('.vxe-table--main-wrapper .vxe-body--row')
      .filter({ hasText: '园区晨检' });
    await expect(task).toHaveCount(1);
    await expect(task.locator('code')).toHaveText('task-3');
    await expect(task).toContainText(changing ? '990102' : '990101');
    await expect(task).toContainText(changing ? 'D1 / C1' : 'D0 / C0');
    await expect(task).not.toContainText(changing ? 'D0 / C0' : 'D1 / C1');
    const camera = task.locator('td').filter({ hasText: '创建时区划' });
    const area = list.getByTestId('image-region-control').locator('.ant-tag');
    await expect(area).toContainText(changing ? '990102' : '990101');
    await capture('saved', task.getByText('园区晨检', { exact: true }));
    // On narrow screens a frozen action column can obscure a scrolled cell.
    // Move the table itself and verify hit testing before taking either image.
    for (const [name, target] of [
      ['camera', camera.locator('strong').first()],
      ['channel', camera.locator('strong').last()],
    ]) {
      if (width === 390) {
        await revealCell(
          page,
          expect,
          list.locator('.vxe-table').first(),
          target,
        );
      }
      await capture(name, target);
    }
    await capture('area', area);
  });
  return undefined;
}
