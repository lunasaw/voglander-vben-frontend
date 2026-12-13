import { button, verifySequence } from '../helper.mjs';

export async function run(ctx) {
  const {
    page,
    expect,
    step,
    capture,
    calls,
    release,
    scenario: { id },
  } = ctx;
  const search = page.getByPlaceholder('搜索设备名称、地址或媒体节点');
  const list = page.locator('.ant-card').filter({ has: search });
  const row = (key) => list.locator(`tr[data-row-key="${key}"]`);
  const north = row('alpha');
  const south = row('beta');
  const dialog = page.locator('.ant-modal-content');
  const drawer = page.locator('.ant-drawer-content');
  const password = drawer.getByPlaceholder('设备密码');
  const inspect = button(drawer, '读取设备与媒体配置');
  const name = page.locator('#onvif-edit-name');
  const address = page.locator('#onvif-edit-address');
  const save = button(dialog, '保存更改');
  const edit = button(north, '编辑');
  const rules = button(page, '发现凭据规则');

  async function open(first = true) {
    await button(first ? north : south, '设备详情').click();
    await expect(drawer.locator('.ant-drawer-title')).toHaveText(
      first ? '北门相机' : '南门相机',
    );
    await expect(drawer).toContainText(first ? '192.0.2.11/' : '192.0.2.12/');
    await expect(
      drawer.getByText(first ? '在线' : '离线', { exact: true }),
    ).toBeVisible();
  }
  async function showDetailsStart() {
    // Inserting the device details can anchor the scroller to a lower
    // control. Compare the same top of the drawer on both opens.
    const body = drawer.locator('.ant-drawer-body');
    await body.evaluate((el) => el.scrollTo({ top: 0, behavior: 'instant' }));
    await expect.poll(() => body.evaluate((el) => el.scrollTop)).toBe(0);
  }

  async function close() {
    const closeButton = drawer.locator('.ant-drawer-close');
    if (ctx.width === 390) {
      // #234: the close button lies outside the viewport. Use keyboard
      // navigation to finish checking the data before measuring the defect.
      for (let i = 0; i < 24; i++) {
        if (await closeButton.evaluate((el) => el === document.activeElement))
          break;
        await page.keyboard.press('Shift+Tab');
      }
      await expect(closeButton).toBeFocused();
      await page.keyboard.press('Enter');
    } else {
      await closeButton.click();
    }
    await expect(drawer).toBeHidden();
  }
  if (id === 'reload') {
    await step('空列表手动刷新', async () => {
      await expect(list.getByText('还没有设备')).toBeVisible();
      await expect(list.locator('.ant-spin-spinning')).toHaveCount(0);
      await expect(button(list, '手动添加')).toBeEnabled();
      await capture('empty', list);
      await button(list, '刷新').click();
    });
  }
  await step('两台相机及媒体节点按行展示', async () => {
    await expect(north).toContainText('北门相机');
    await expect(south).toContainText('南门相机');
    await expect(north).toContainText('西区节点');
    if (id === 'switch') await capture('list', list);
  });
  if (id === 'reload') {
    await capture('loaded', list);
  } else if (id === 'late') {
    await step('挂起北门设备信息，切至南门后再返回', async () => {
      await open();
      await inspect.click();
      await expect
        .poll(() => calls.some((call) => call.id === 'late'))
        .toBe(true);
      await expect(password).toBeDisabled();
      await close();
      await open(false);
      const returned = page.waitForResponse((res) =>
        res.url().endsWith('/alpha/information'),
      );
      await release('late');
      const lateResponse = await returned;
      await lateResponse.finished();
      await expect(inspect).toBeEnabled();
      await expect(drawer).toContainText('南门相机');
      await expect(drawer).not.toContainText('NX-10');
      await expect(button(drawer, '开始预览')).toHaveCount(0);
      await capture('retained', drawer);
    });
  } else if (id === 'switch') {
    await step('临时凭证保持掩码', async () => {
      await open();
      await expect(password).toHaveAttribute('type', 'password');
      await password.fill('synthetic-only');
      await expect(password).toHaveAttribute('type', 'password');
      await expect(password).not.toHaveValue('');
      await capture('masked', drawer);
      await close();
    });
    await step('换设备后清除凭证和北门信息', async () => {
      await open(false);
      await expect(password).toHaveValue('');
      await expect(drawer).not.toContainText('192.0.2.11/');
      await capture('south', drawer);
    });
  } else if (id === 'inspect') {
    await step('信息读取失败显示针对性提示', async () => {
      await open();
      await inspect.click();
      await expect(drawer).toContainText('读取失败，请检查设备连接');
      await expect(inspect).toBeEnabled();
      await expect(page.locator('.ant-message-notice')).toHaveCount(0);
      await showDetailsStart();
      await capture('failure', drawer);
      await close();
    });
    await step('重开后读取正确型号和媒体配置', async () => {
      await open();
      await expect(drawer).not.toContainText('读取失败');
      await inspect.click();
      await expect(drawer).toContainText('NX-10');
      await expect(drawer).toContainText('LAB-001');
      await expect(button(drawer, '开始预览')).toBeEnabled();
      await showDetailsStart();
      await capture('recovered', drawer);
    });
  } else if (id === 'viewer') {
    await step('撤操作码后凭据管理及写入口不可用', async () => {
      await expect(rules).toHaveCount(0);
      await expect(edit).toHaveCount(0);
      await expect(button(list, '手动添加')).toHaveCount(0);
      await open();
      await expect(drawer).toContainText('无法发起 ONVIF 操作');
      await expect(password).toHaveCount(0);
      await expect(inspect).toHaveCount(0);
      await expect(page.locator('.ant-message-notice')).toHaveCount(0);
      await capture('viewer', drawer);
    });
  } else if (id === 'admin') {
    await step('进入待确认列表查看发现规则', async () => {
      await page.getByRole('tab', { name: '待确认' }).click();
      const pending = page
        .locator('.ant-card')
        .filter({ hasText: '发现广播只作为线索' });
      await expect(pending).toContainText('发现结果不会自动加入正式设备列表');
      await expect(list).toBeHidden();
      await capture('pending', pending);
      await rules.click();
      await expect(dialog).toContainText('还没有凭据规则');
      await expect(button(dialog, '新增规则')).toBeEnabled();
      await capture('rules', dialog);
    });
  } else if (id === 'filter') {
    await step('翻页并搜索，清空恢复', async () => {
      await list.locator('.ant-pagination-item-2').click();
      await expect(row('c8')).toContainText('仓库8');
      await expect(north).toHaveCount(0);
      await capture('page-two', list);
      await search.fill(' 南门 ');
      await expect(south).toBeVisible();
      await expect(list.locator('tr[data-row-key]')).toHaveCount(1);
      await capture('filtered', list);
      await search.fill('不存在');
      await expect(list.getByText('还没有设备')).toBeVisible();
      await capture('empty', list);
      await search.clear();
      await expect(row('c8')).toBeVisible();
      await list.locator('.ant-pagination-item-1').click();
      await expect(north).toBeVisible();
      await expect(south).toBeVisible();
    });
  } else {
    await step('编辑回填相机信息与连接节点', async () => {
      await edit.click();
      await expect(page.locator('.ant-modal-wrap:focus-within')).toHaveCount(1);
      await expect(name).toHaveValue('北门相机');
      await expect(address).toHaveValue(
        'http://192.0.2.11/onvif/device_service',
      );
      await expect(dialog).toContainText('西区节点');
    });
    if (id === 'edit' || id === 'escape') {
      await step('取消不保存，新建无残留', async () => {
        if (id === 'edit') await capture('edit', dialog);
        await name.fill('临时名称');
        await button(dialog, '取消').click();
        await expect(dialog).toBeHidden();
        await expect(north).toContainText('北门相机');
        const trigger = button(list, '手动添加');
        if (id === 'escape') {
          await expect(edit).toBeFocused();
          await trigger.focus();
          await expect(trigger).toBeFocused();
          await trigger.press('Enter');
        } else await trigger.click();
        await expect(page.locator('.ant-modal-wrap:focus-within')).toHaveCount(
          1,
        );
        await expect(name).toHaveValue('');
        await expect(address).toHaveValue('');
        await expect(dialog).toContainText('西区节点');
        if (id === 'edit') {
          await capture('add', dialog);
          await button(dialog, '取消').click();
          await expect(dialog).toBeHidden();
          await expect(button(list, '手动添加')).toBeFocused();
        } else {
          await name.click();
          await expect(name).toBeFocused();
          await capture('before', dialog);
        }
      });
      if (id === 'escape') {
        await step('按 Escape 后弹窗关闭', async () => {
          await expect(name).toBeFocused();
          await page.keyboard.press('Escape');
          await expect(dialog).toBeHidden();
          const trigger = button(list, '手动添加');
          await expect(trigger).toBeFocused();
          await expect(north).toContainText('北门相机');
          await capture('after', trigger);
        });
      }
    } else {
      await step('首错提示和聚焦', async () => {
        await name.clear();
        await save.click();
        await expect(name).toBeFocused();
        await expect(name).toHaveAttribute('aria-invalid', 'true');
        await expect(dialog).toContainText('请输入设备名称。');
        await capture('invalid', dialog);
      });
      await step('在途锁定，拒绝后保留草稿', async () => {
        await name.fill('北门新机');
        await save.click();
        await expect.poll(() => calls.at(-1)?.id).toBe('reject');
        await expect(name).toBeDisabled();
        await expect(button(dialog, '取消')).toBeDisabled();
        await page.keyboard.press('Escape');
        await page.mouse.click(2, 4);
        await expect(dialog).toBeVisible();
        await expect(
          dialog.locator('.ant-modal-footer .ant-btn-primary'),
        ).toHaveClass(/ant-btn-loading/);
        await release('reject');
        await expect(dialog).toContainText('保存失败，输入已保留');
        await expect(name).toBeEnabled();
        await expect(name).toHaveValue('北门新机');
        await capture('rejected', dialog);
      });
      await step('重试成功，重新读取更新行', async () => {
        await save.click();
        await expect(dialog).toBeHidden();
        await expect(north).toContainText('北门新机');
        await expect(south).toContainText('南门相机');
        const updated = north.getByText('北门新机', { exact: true });
        await updated.scrollIntoViewIfNeeded();
        await expect(updated).toBeInViewport();
        await capture('saved', list);
      });
    }
  }
  verifySequence(ctx);
  if (ctx.scenario.resolvedDefect?.checkpoint === 'close-in-viewport') {
    const closeButton = drawer.locator('.ant-drawer-close');
    await expect(closeButton).toBeVisible();
    const { x, y, width, height } = await closeButton.boundingBox();
    const right = x + width;
    await step('测量详情关闭键边界', async () => {
      ctx.measure('left', x);
      ctx.measure('right', right);
      ctx.measure('viewportWidth', ctx.width);
      expect(width).toBeGreaterThan(0);
      expect(y).toBeGreaterThanOrEqual(0);
      expect(y + height).toBeLessThanOrEqual(ctx.height);
    });
    await step('详情关闭键完整位于视口内', async () => {
      const remainder =
        x >= 0 && right <= ctx.width ? 'inside' : 'other-overflow';
      const position = right < 0 ? 'entirely-left' : remainder;
      expect(position).toBe('inside');
    });
  }
}
