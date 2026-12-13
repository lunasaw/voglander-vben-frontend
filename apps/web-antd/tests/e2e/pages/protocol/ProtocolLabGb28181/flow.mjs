import { button, verifySequence } from '../helper.mjs';

export async function run(ctx) {
  const {
    page,
    expect,
    step,
    capture,
    scenario: { id },
    calls,
  } = ctx;
  const server = page
    .locator('.panel-card')
    .filter({ hasText: '平台端 (Server)' });
  const client = page
    .locator('.panel-card')
    .filter({ hasText: '设备端 (Client)' });
  const events = page.locator('.device-list');
  const switches = events.locator('.device-item.active .device-subs');
  const subscription = switches.getByRole('switch').first();
  if (id === 'settings-entry') {
    const tab = page.getByTestId('settings-tab-protocol');
    const group = page.locator('#settings-protocol');
    const enter = button(group, '打开协议验证台');
    const reads = ['regionMap', 'regionRoute', 'labOn', 'regionEmpty'];
    await step(ctx.scenario.steps[0], async () => {
      await expect(page).toHaveURL(/#\/business-settings$/);
      await tab.click();
      await expect(tab).toHaveAttribute('aria-pressed', 'true');
      await expect(group.locator('.ant-tag')).toHaveText('已开启');
      await expect(enter).toBeEnabled();
      await expect
        .poll(() => calls.map((c) => c.id).toSorted())
        .toEqual([...reads].toSorted());
      await capture('entry', group.locator('.ant-space'));
    });
    await step(ctx.scenario.steps[1], async () => {
      await enter.click();
      await expect(page).toHaveURL(/#\/protocol-lab\/gb28181$/);
      await expect(group).toBeHidden();
      await expect(client).toContainText('192.0.2.1:5061');
      await expect(server.locator('.channel-empty')).toContainText(
        '暂无可用通道',
      );
      await expect(button(server, '实时点播')).toBeDisabled();
      await expect
        .poll(() =>
          calls
            .slice(reads.length)
            .map((c) => c.id)
            .toSorted(),
        )
        .toEqual(['config', 'events', 'first', 'push']);
      await page
        .getByText('加载菜单中...', { exact: true })
        .waitFor({ state: 'hidden' });
      const heading = client.locator('.ant-card-head-title');
      await expect(heading).toBeInViewport({ ratio: 1 });
      await capture('device', heading);
    });
    await step(ctx.scenario.steps[2], async () => {
      await page.goBack();
      await expect(page).toHaveURL(/#\/business-settings$/);
      await expect(client).toBeHidden();
      await expect(tab).toBeVisible();
      await tab.click();
      await expect(tab).toHaveAttribute('aria-pressed', 'true');
      await expect(group.locator('.ant-tag')).toHaveText('已开启');
      await expect(enter).toBeEnabled();
      await expect
        .poll(() =>
          calls
            .slice(reads.length + 4)
            .map((c) => c.id)
            .toSorted(),
        )
        .toEqual([...reads].toSorted());
      // The channel page is a POST query. The lab switch must remain read-only.
      expect(calls.filter((c) => c.method !== 'GET').map((c) => c.id)).toEqual([
        'first',
      ]);
      await capture('returned', enter);
    });
    verifySequence(ctx);
    return;
  }
  if (id === 'disabled') {
    await step('关闭态不提供设备或平台操作', async () => {
      const warning = page
        .locator('.ant-alert')
        .filter({ hasText: '协议验证台未开启' });
      await expect(warning).toBeVisible();
      await expect(page.locator('.lab-grid')).toHaveCount(0);
      await expect(button(page, '查询目录')).toHaveCount(0);
      await capture('disabled', warning);
    });
  } else if (id === 'managed') {
    const lab = page.getByTestId('managed-gb-lab');
    const feedback = lab.getByTestId('managed-timeline-status').locator('..');
    const command = lab.getByTestId('managed-platform-catalog');
    await step('设备端注册并从平台查询目录', async () => {
      await lab.getByTestId('managed-device-register').click();
      await expect(lab).toContainText('注册内置设备：请求已受理');
      await command.click();
      await expect(lab).toContainText('查询目录失败，请检查内置验证台状态。');
      await capture('rejected', feedback.getByRole('alert'));
    });
    await step('重试后清除错误并显示受理反馈', async () => {
      await command.click();
      await expect(lab).toContainText('查询目录：请求已受理');
      await expect(lab).not.toContainText('查询目录失败');
      await capture(
        'accepted',
        feedback
          .getByRole('status')
          .filter({ hasText: '查询目录：请求已受理' }),
      );
    });
  } else {
    await step('设备端回填身份，平台首台无通道禁用点播', async () => {
      await expect(client).toContainText('192.0.2.1:5061');
      await expect(events.locator('.device-item.active')).toContainText(
        '34020000001320000001',
      );
      await expect(server.locator('.channel-empty')).toContainText(
        '暂无可用通道',
      );
      await expect(button(server, '实时点播')).toBeDisabled();
      await expect(button(server, '上')).toBeDisabled();
    });
    if (id === 'channels') {
      await step('展开注册参数，切换设备并改选南门', async () => {
        await client.getByText('自定义注册信息', { exact: true }).click();
        await expect(
          client.getByPlaceholder('如 34020000002000000001'),
        ).toHaveValue('34020000002000000001');
        const registration = client.locator('.register-form');
        if (ctx.width === 390) {
          // Keep the last field and its registration action on screen together.
          const actions = client.locator('.action-row').first();
          await actions.scrollIntoViewIfNeeded();
          await actions.evaluate((el) =>
            el.scrollIntoView({ block: 'end', behavior: 'instant' }),
          );
          await expect(registration).toBeInViewport({ ratio: 1 });
        }
        await capture('client', registration);
        await events.getByText('34020000001320000002').click();
        const select = server.locator('.channel-select');
        await expect(select).toContainText('北门');
        await select.click();
        await page
          .locator('.ant-select-item-option')
          .filter({ hasText: '南门' })
          .click();
        await expect(select).toContainText('南门');
        await expect(button(server, '实时点播')).toBeEnabled();
        await capture('selected', server.locator('.channel-target'));
      });
      await step('查询目录，按放方向键后单独下发停止', async () => {
        await button(server, '查询目录').click();
        await expect(
          page.getByText('指令已下发', { exact: true }),
        ).toBeVisible();
        const up = button(server, '上');
        await up.hover();
        await page.mouse.down();
        expect(calls.some((call) => call.id === 'UP')).toBe(false);
        await page.mouse.up();
        await expect(page.getByText('PTZ 指令已下发').first()).toBeVisible();
        await button(server, '停止').click();
        await expect.poll(() => calls.at(-1)?.id).toBe('STOP');
        await expect(up).toBeEnabled();
      });
    } else {
      await step('拒绝订阅时保持关闭', async () => {
        // A click during the route transition can leave the active row
        // cropped by the panel header or the lower edge of the viewport.
        await page.getByText('加载菜单中...', { exact: true }).waitFor({
          state: 'hidden',
        });
        await page.evaluate(() => document.fonts.ready.then(() => true));
        await events.scrollIntoViewIfNeeded();
        await events.evaluate((list) =>
          list.scrollIntoView({
            block: 'center',
            inline: 'nearest',
            behavior: 'instant',
          }),
        );
        await expect(events).toBeInViewport({ ratio: 1 });
        await expect(switches.getByRole('switch')).toHaveCount(3);
        await expect(switches.locator('label')).toHaveText([
          '目录',
          '位置',
          '告警',
        ]);
        await expect(switches).toBeInViewport({ ratio: 1 });
        await subscription.click();
        const denied = id === 'no-code';
        await expect(
          page.getByText(denied ? '您没有执行该操作的权限' : '模拟服务拒绝'),
        ).toBeVisible();
        await expect(subscription).not.toBeChecked();
        await expect(switches).toBeInViewport({ ratio: 1 });
        await capture(denied ? 'blocked' : 'denied', switches);
      });
      if (id === 'subscription') {
        await step('原设备重试订阅成功', async () => {
          await subscription.click();
          await expect(subscription).toBeChecked();
          await expect(switches).toBeInViewport({ ratio: 1 });
          await capture('enabled', switches);
        });
      }
    }
  }
  verifySequence(ctx);
}
