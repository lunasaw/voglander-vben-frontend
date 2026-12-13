export async function run(context) {
  const { page, scenario, step, expect, calls } = context;
  await expect(page.locator('#settings-map .ant-tag')).toHaveText([
    '待配置',
    '待配置',
  ]);
  await expect(page.locator('.ant-message-notice').first()).toBeHidden();
  const tab = async (key) => {
    const button = page.getByTestId(`settings-tab-${key}`);
    await button.click();
    await expect(button).toHaveAttribute('aria-pressed', 'true');
    const section = page.locator(`#settings-${key}`);
    await expect(section).toBeVisible();
    return section;
  };
  const actions = {
    ...context,
    tab,
    phase: (index, fn) => step(scenario.steps[index], fn),
    writes: () => calls.filter((c) => c.method === 'PUT').map((c) => c.id),
  };
  if (scenario.id.startsWith('lab-')) return runLab(actions);
  if (scenario.id.startsWith('region-')) return runRegion(actions);
  throw new Error(`Unknown settings scenario ${scenario.id}`);
}

async function runLab({
  page,
  expect,
  capture,
  scenario,
  phase,
  tab,
  writes,
  release,
}) {
  const panel = await tab('protocol');
  const button = (name) =>
    panel.getByRole('button', { name, exact: typeof name === 'string' });
  const enter = button('打开协议验证台');
  const reload = () => button('重新读取').click();
  const turnOn = button('开启协议验证台');
  const turnOff = button('关闭协议验证台');
  const status = panel.locator('.ant-tag');
  const alert = panel.getByRole('alert');
  const hidden = async () => {
    await expect(button(/^(开启|关闭|打开)协议验证台$/)).toHaveCount(0);
    await expect(panel.getByRole('status')).toHaveCount(0);
    expect(writes()).toEqual([]);
  };
  const denied = async (name) => {
    await expect(alert).toContainText(
      '无法读取协议验证台状态。请确认站点管理员权限与验证台部署。',
    );
    await hidden();
    await expect(status).toHaveCount(0);
    await capture(name, alert);
  };
  const enabled = async () => {
    await expect(status).toHaveText('已开启');
    await expect(turnOff).toBeEnabled();
    await expect(enter).toBeEnabled();
  };
  const disabled = async () => {
    await expect(status).toHaveText('已关闭');
    await expect(turnOn).toBeEnabled();
    await expect(enter).toHaveCount(0);
  };

  switch (scenario.id) {
    case 'lab-permission': {
      await phase(0, () => denied('denied'));
      await phase(1, async () => {
        await reload();
        await expect(status).toHaveText('运行依赖未部署');
        await expect(alert).toHaveCount(0);
        await hidden();
        await capture('missing', panel.locator('section header'));
      });
      return phase(2, async () => {
        await reload();
        await disabled();
        expect(writes()).toEqual([]);
      });
    }
    case 'lab-revoke': {
      await phase(0, enabled);
      return phase(1, async () => {
        await reload();
        await denied('revoked');
      });
    }
    case 'lab-retry': {
      await phase(0, async () => {
        await disabled();
        await turnOn.press('Enter');
        await expect.poll(writes).toEqual(['labFailure']);
        await expect(button('重新读取')).toBeDisabled();
        await page.keyboard.press('Enter');
        expect(writes()).toEqual(['labFailure']);
        await release('labFailure');
      });
      await phase(1, async () => {
        await expect(alert).toContainText('操作未确认。重新读取状态后再重试。');
        await disabled();
        await expect(panel.getByRole('status')).toHaveCount(0);
        await capture('unconfirmed', alert);
      });
      return phase(2, async () => {
        await reload();
        await expect(alert).toHaveCount(0);
        await turnOn.click();
        await expect(panel.getByRole('status')).toHaveText('协议验证台已开启');
        await enabled();
        await reload();
        await expect(panel.getByRole('status')).toHaveCount(0);
        await enabled();
        expect(writes()).toEqual(['labFailure', 'labEnable']);
        await capture('restored', panel.locator('.ant-space'));
      });
    }
    case 'lab-disable': {
      await phase(0, async () => {
        await enabled();
        const plugins = await tab('plugins');
        await expect(plugins.locator('.ant-tag')).toHaveText('已关闭');
        await expect(
          plugins.getByRole('button', { name: '开启插件管理' }),
        ).toBeEnabled();
        await capture('plugins', plugins.locator('section header'));
        await tab('protocol');
      });
      await phase(1, async () => {
        await turnOff.click();
        await expect(panel.getByRole('status')).toHaveText('协议验证台已关闭');
        await disabled();
        await capture(
          'disabled',
          panel.locator('[aria-labelledby="protocol-lab-title"]'),
        );
      });
      return phase(2, async () => {
        await reload();
        await expect(panel.getByRole('status')).toHaveCount(0);
        await disabled();
        expect(writes()).toEqual(['labDisable']);
      });
    }
    default: {
      throw new Error(`Unknown lab scenario ${scenario.id}`);
    }
  }
}

async function runRegion({
  page,
  expect,
  capture,
  scenario,
  phase,
  tab,
  writes,
  release,
  width,
  calls,
}) {
  const panel = await tab('regions');
  const { deviceId, channelId, regionCode } = scenario.params;
  const btn = (name) =>
    panel.getByRole('button', { name, exact: typeof name === 'string' });
  const add = btn('添加绑定');
  const save = btn('保存绑定');
  const reload = btn('重新读取');
  const stage = btn('暂存绑定');
  const cancel = btn('取消编辑');
  const device = panel.locator('#collection-binding-device');
  const channel = panel.locator('#collection-binding-channel');
  const select = panel.getByTestId('image-region-open');
  const apply = panel.getByTestId('image-region-apply');
  const empty = panel.getByText(/^还没有绑定/);
  const row = panel.locator('tbody tr');
  const modal = page.locator('.ant-modal-confirm-btns');
  const bindPrompt = '确认将所列设备通道绑定到当前目录？';
  const discardPrompt = '放弃尚未保存的绑定修改？';
  const clearPrompt = '清除所有当前采集区划绑定？';

  async function answer(title, accept = true) {
    await expect(page.getByText(title, { exact: true })).toBeVisible();
    await modal
      .getByRole('button', { name: accept ? /确\s*定/ : /取\s*消/ })
      .click();
  }

  async function verifyRow() {
    await expect(row).toHaveCount(1);
    for (const value of [deviceId, channelId, regionCode]) {
      await expect(
        row.getByRole('cell', { name: value, exact: true }),
      ).toBeVisible();
    }
  }

  async function inspectPanel(name) {
    await expect(
      panel.getByText('图像采集行政区划绑定', { exact: true }),
    ).toBeVisible();
    await expect(
      panel.getByText(/^只为已存在的设备通道绑定行政编码/),
    ).toBeVisible();
    await expect(reload).toBeVisible();
    const overflow = await panel.evaluate((section) => {
      const bounds = section.getBoundingClientRect();
      const controls = [
        ...section.querySelectorAll('p,button,.ant-tag,.ant-alert-message'),
      ].filter((node) => !node.closest('table') && node.offsetWidth);
      const clipped = controls.filter((node) => {
        const box = node.getBoundingClientRect();
        const range = document.createRange();
        range.selectNodeContents(node);
        const text = range.getBoundingClientRect();
        return (
          Math.min(text.left, box.left) < bounds.left - 1 ||
          Math.max(text.right, box.right) > bounds.right + 1 ||
          node.scrollWidth > node.clientWidth + 1
        );
      });
      return (
        bounds.right > innerWidth + 1 ||
        bounds.left < -1 ||
        document.documentElement.scrollWidth > innerWidth + 1 ||
        clipped.length > 0
      );
    });
    expect(overflow).toBe(false);
    // Keep the form, feedback and table together, independent of the shell toolbar.
    await capture(name, panel.locator('.ant-card-body > div'));
  }

  async function fillDraft() {
    await add.click();
    await device.fill(deviceId);
    await channel.fill(channelId);
    await select.click();
  }

  async function choose() {
    await panel.getByTestId(`image-region-${regionCode}`).click();
    await apply.click();
    await expect(panel.getByTestId('image-region-control')).toContainText(
      `重庆市 · ${regionCode}`,
    );
  }

  async function stageRow() {
    await expect(empty).toBeVisible();
    await fillDraft();
    await choose();
    await stage.click();
    await verifyRow();
    await expect(save).toBeEnabled();
  }

  async function commit() {
    await save.click();
    await answer(bindPrompt);
    await expect.poll(() => writes().at(-1)).toBe('regionSave');
    await expect(add).toBeDisabled();
    await expect(reload).toBeDisabled();
    await release('regionSave');
    await expect(modal).toBeHidden();
    await expect(
      panel.getByText('行政区划绑定已保存', { exact: true }),
    ).toBeVisible();
    await expect(save).toBeDisabled();
    await verifyRow();
  }

  switch (scenario.id) {
    case 'region-permission': {
      await phase(0, async () => {
        await expect(
          panel.getByText('只有站点管理员可以管理采集行政区划绑定。', {
            exact: true,
          }),
        ).toBeVisible();
        await expect(add).toHaveCount(0);
        await expect(save).toHaveCount(0);
        await inspectPanel('denied');
      });
      await phase(1, async () => {
        await reload.click();
        await expect(panel.getByText(/^读取绑定失败/)).toBeVisible();
        await expect(panel.getByText(/^只有站点管理员可以/)).toHaveCount(0);
        await expect(reload).toBeEnabled();
        await expect(add).toHaveCount(0);
        await inspectPanel('unavailable');
      });
      return phase(2, async () => {
        await reload.click();
        await expect(empty).toBeVisible();
        await expect(panel.getByRole('alert')).toHaveCount(0);
        const onvif = await tab('onvif');
        await expect(
          onvif.getByText('部署默认值', { exact: true }),
        ).toBeVisible();
        await capture(
          'onvif',
          onvif.locator('[aria-labelledby="onvif-network-title"] form'),
        );
        await tab('regions');
        await expect(add).toBeEnabled();
        await expect(save).toBeDisabled();
        expect(writes()).toEqual([]);
        await inspectPanel('empty');
      });
    }
    case 'region-validation': {
      await phase(0, async () => {
        await add.click();
        await stage.press('Enter');
        await expect(device).toBeFocused();
        await expect(
          panel.getByText('请填写已有设备和通道编号，再选择行政区域。'),
        ).toBeVisible();
        for (const [target, key, message] of [
          [device, 'device', '请填写已有设备编号。'],
          [channel, 'channel', '请填写已有通道编号。'],
          [select, 'region', '请选择行政区域。'],
        ]) {
          const error = `collection-binding-${key}-error`;
          await expect(target).toHaveAttribute('aria-invalid', 'true');
          await expect(target).toHaveAttribute('aria-describedby', error);
          await expect(panel.locator(`#${error}`)).toHaveText(message);
        }
        await inspectPanel('required');
      });
      await phase(1, async () => {
        await cancel.click();
        await expect(device).toHaveCount(0);
        await expect(add).toBeFocused();
        await add.click();
        await expect(panel.locator('[aria-invalid="true"]')).toHaveCount(0);
        await device.fill('  ');
        await channel.fill('  ');
        await stage.press('Enter');
        await expect(device).toBeFocused();
        await device.fill(deviceId);
        await stage.click();
        await expect(channel).toBeFocused();
        await expect(
          panel.locator('#collection-binding-device-error'),
        ).toHaveCount(0);
        await channel.fill(channelId);
        await stage.click();
        await expect(select).toBeFocused();
        await expect(
          panel.locator('#collection-binding-channel-error'),
        ).toHaveCount(0);
        await inspectPanel('picker');
      });
      return phase(2, async () => {
        await cancel.click();
        await expect(add).toBeFocused();
        await expect(empty).toBeVisible();
        await expect(save).toBeDisabled();
        expect(writes()).toEqual([]);
      });
    }
    case 'region-catalog': {
      await phase(0, async () => {
        await fillDraft();
        await expect(
          panel.getByText(/行政区划版本已更新或目录身份不一致/),
        ).toBeVisible();
        await expect(apply).toBeDisabled();
        await capture('mismatch', panel.getByTestId('image-region-control'));
      });
      await phase(1, async () => {
        const picker = panel.getByRole('region', { name: '行政区域筛选' });
        await picker.getByRole('button', { name: '重新读取' }).click();
        await choose();
        await inspectPanel('selected');
      });
      return phase(2, async () => {
        await cancel.click();
        await expect(row).toHaveCount(0);
        expect(writes()).toEqual([]);
      });
    }
    case 'region-bind': {
      await phase(0, async () => {
        await stageRow();
        expect(writes()).toEqual([]);
        await inspectPanel('staged');
      });
      await phase(1, async () => {
        await save.click();
        await answer(bindPrompt, false);
        await expect(modal).toBeHidden();
        expect(writes()).toEqual([]);
        await commit();
      });
      return phase(2, async () => {
        await reload.click();
        await expect.poll(() => calls.at(-1)?.id).toBe('regionBound');
        await expect(
          panel.getByText('行政区划绑定已保存', { exact: true }),
        ).toHaveCount(0);
        await verifyRow();
        await expect(save).toBeDisabled();
        expect(writes()).toEqual(['regionSave']);
        await inspectPanel('bound');
      });
    }
    case 'region-conflict': {
      await phase(0, async () => {
        await stageRow();
        await save.click();
        await answer(bindPrompt);
      });
      await phase(1, async () => {
        await expect(modal).toBeHidden();
        await expect(panel.getByText(/^区划或绑定版本已变化/)).toBeVisible();
        await verifyRow();
        expect(writes()).toEqual(['regionConflict']);
        await inspectPanel('conflict');
      });
      return phase(2, async () => {
        await reload.click();
        await answer(discardPrompt, false);
        await expect(modal).toBeHidden();
        await verifyRow();
        await reload.click();
        await answer(discardPrompt);
        await expect(empty).toBeVisible();
        await expect(save).toBeDisabled();
        expect(writes()).toEqual(['regionConflict']);
      });
    }
    case 'region-failure': {
      await phase(0, async () => {
        await stageRow();
        await save.click();
        await answer(bindPrompt);
        await expect(modal).toBeHidden();
        await expect(panel.getByText(/^无法确认保存结果/)).toBeVisible();
        await verifyRow();
        expect(writes()).toEqual(['regionWriteError']);
        await inspectPanel('pending');
      });
      return phase(1, async () => {
        await reload.click();
        await answer(discardPrompt);
        await expect(modal).toBeHidden();
        await stageRow();
        await commit();
        expect(writes()).toEqual(['regionWriteError', 'regionSave']);
      });
    }
    case 'region-duplicate': {
      await phase(0, async () => {
        await verifyRow();
        await fillDraft();
        await choose();
        await expect(select).toBeFocused();
      });
      return phase(1, async () => {
        await stage.click();
        const message = '同一设备和通道只能绑定一个行政区域。';
        const inline = panel.locator('#collection-binding-channel-error');
        // Duplicate bindings flag the channel. The summary belongs to missing fields.
        await expect(inline).toBeVisible();
        await expect(inline).toHaveText(message);
        await expect(channel).toBeFocused();
        await expect(channel).toHaveValue(channelId);
        await expect(channel).toHaveAttribute('aria-invalid', 'true');
        await expect(channel).toHaveAttribute(
          'aria-describedby',
          'collection-binding-channel-error',
        );
        await verifyRow();
        await expect(save).toBeDisabled();
        expect(writes()).toEqual([]);
        await inspectPanel('duplicate');
        await cancel.click();
        await expect(add).toBeFocused();
        await expect(inline).toHaveCount(0);
        await expect(panel.locator('[aria-invalid="true"]')).toHaveCount(0);
        await expect(save).toBeDisabled();
        await expect(panel.getByRole('alert')).toHaveCount(0);
        await verifyRow();
        expect(writes()).toEqual([]);
      });
    }
    case 'region-unbind': {
      await phase(0, async () => {
        await verifyRow();
        const wrapper = panel.locator('table').locator('..');
        const remove = btn(/移\s*除/);
        await remove.focus();
        const position = await wrapper.evaluate((node) => {
          const button = node
            .querySelector('tbody button:last-child')
            .getBoundingClientRect();
          const rect = node.getBoundingClientRect();
          return {
            visible:
              button.left >= rect.left - 1 && button.right <= rect.right + 1,
            scrolled:
              node.scrollLeft > 0 &&
              node.scrollWidth > node.clientWidth &&
              getComputedStyle(node).overflowX === 'auto',
            outer: document.documentElement.scrollLeft,
          };
        });
        expect(position).toEqual({
          visible: true,
          scrolled: width === 390,
          outer: 0,
        });
        await inspectPanel('actions');
        await btn(/编\s*辑/).click();
        await expect(device).toHaveValue(deviceId);
        await expect(channel).toHaveValue(channelId);
        await cancel.click();
        await verifyRow();
        expect(writes()).toEqual([]);
      });
      await phase(1, async () => {
        await btn(/移\s*除/).click();
        await expect(empty).toBeVisible();
        await save.click();
        await answer(clearPrompt, false);
        await expect(modal).toBeHidden();
        expect(writes()).toEqual([]);
      });
      return phase(2, async () => {
        await save.click();
        await answer(clearPrompt);
        await expect(modal).toBeHidden();
        await expect(
          panel.getByText('行政区划绑定已保存', { exact: true }),
        ).toBeVisible();
        await reload.click();
        await expect.poll(() => calls.at(-1)?.id).toBe('regionCleared');
        await expect(
          panel.getByText('行政区划绑定已保存', { exact: true }),
        ).toHaveCount(0);
        await expect(empty).toBeVisible();
        await expect(save).toBeDisabled();
        expect(writes()).toEqual(['regionClear']);
        await inspectPanel('cleared');
      });
    }
    default: {
      throw new Error(`Unknown region scenario ${scenario.id}`);
    }
  }
}
