export async function run(ctx) {
  const { page, expect, scenario, step, capture, calls } = ctx;
  const rows = page.locator('.ant-table-tbody tr.ant-table-row');
  const deviceInput = page.getByPlaceholder('输入设备编号');
  const channelInput = page.getByPlaceholder('需配合设备 ID');
  const searchBtn = page.getByRole('button', { name: /查\s*询/ });
  const resetBtn = page.getByRole('button', { name: /重\s*置/ });

  const waitCalls = async (...ids) => {
    await expect.poll(() => calls.map((c) => c.id)).toEqual(ids);
  };

  if (scenario.id === 'no-query-permission') {
    await step(
      '缺少 Device:Device:Query 权限时展示提示且零请求零订阅',
      async () => {
        const alert = page.getByText(
          '缺少 Device:Device:Query 权限，无法查看设备感知事件。',
          { exact: true },
        );
        await expect(alert).toBeVisible();
        await expect(page.locator('.event-table-card')).toHaveCount(0);
        expect(calls).toHaveLength(0);
        await capture('denied');
      },
    );
    return;
  }

  if (scenario.id === 'sse-live') {
    await step(
      '首屏展示进行中事件后通过 SSE 提示回读更新为已结束',
      async () => {
        await expect
          .poll(() => calls.map((c) => c.id))
          .toEqual(['types', 'listActive', 'events', 'listActive', 'detail']);
        await expect(rows).toHaveCount(1);
        await expect(rows.first()).toContainText('门口摄像机');
        await expect(rows.first()).toContainText('已结束');
        await expect(rows.first()).toContainText('v3');
        await expect(rows.first()).toContainText('6s');
        await capture('updated');
      },
    );
    return;
  }

  if (scenario.id === 'filter-empty') {
    await step('仅填通道 ID 时拦截查询且不发请求', async () => {
      await waitCalls('types', 'list');
      await expect(rows).toHaveCount(1);
      await channelInput.fill('34020000001320000001');
      await searchBtn.click();
      await expect(
        page.getByText('按通道筛选时必须同时填写设备 ID', { exact: true }),
      ).toBeVisible();
      await waitCalls('types', 'list');
    });
    await step('按设备筛选进入空态并重置恢复首屏', async () => {
      await channelInput.fill('');
      await deviceInput.fill('34020000001320000099');
      await searchBtn.click();
      await waitCalls('types', 'list', 'empty');
      await expect(rows).toHaveCount(0);
      await expect(
        page.getByText('当前筛选下暂无事件', { exact: true }),
      ).toBeVisible();
      await capture('empty');
      // The draft must not change the submitted device filter on refresh.
      await deviceInput.fill('draft');
      await page.getByRole('button', { name: /刷\s*新/ }).click();
      await waitCalls('types', 'list', 'empty', 'empty');
      await expect(deviceInput).toHaveValue('draft');
      await expect(rows).toHaveCount(0);
      await resetBtn.click();
      await waitCalls('types', 'list', 'empty', 'empty', 'list');
      await expect(deviceInput).toHaveValue('');
      await expect(rows).toHaveCount(1);
      await expect(rows.first()).toContainText('门口摄像机');
    });
    return;
  }

  if (scenario.id === 'detail-missing') {
    await step('打开详情收到 404 事件不存在并从列表中移除该行', async () => {
      await waitCalls('types', 'list');
      await expect(rows).toHaveCount(1);
      const detailBtn = rows.first().getByRole('button', { name: /详\s*情/ });
      await detailBtn.scrollIntoViewIfNeeded();
      await detailBtn.click();
      await waitCalls('types', 'list', 'detailNotFound', 'listActive');
      await expect(page.locator('.event-table-card')).toContainText(
        '更新待确认',
      );
      const dialog = page.getByRole('dialog');
      await expect(dialog).toBeVisible();
      await expect(
        dialog.getByText('事件不存在', { exact: true }),
      ).toBeVisible();
      await expect(rows).toHaveCount(0);
      await expect(page.getByText('事件不存在', { exact: true })).toHaveCount(
        1,
      );
      await capture('not-found');
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
      await expect(page.getByRole('button', { name: /刷\s*新/ })).toBeFocused();
      await expect(page.getByText('事件不存在', { exact: true })).toHaveCount(
        0,
      );
    });
    return;
  }

  await step('事件列表展示服务端顺序与核心字段', async () => {
    await waitCalls('types', 'list');
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText('门口摄像机');
    await expect(rows.first()).toContainText('主码流');
    await expect(rows.first()).toContainText('ONVIF');
    await expect(rows.first()).toContainText('持续');
    await expect(rows.first()).toContainText('已结束');
    await expect(rows.first()).toContainText('v3');
    await expect(rows.first()).toContainText('6s');
    await capture('list');
  });

  await step('打开详情抽屉核对诊断字段并关闭恢复焦点', async () => {
    const detailBtn = rows.first().getByRole('button', { name: /详\s*情/ });
    await detailBtn.scrollIntoViewIfNeeded();
    await detailBtn.click();
    await waitCalls('types', 'list', 'detail');
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('事件详情');
    await expect(dialog).toContainText('移动侦测');
    await expect(dialog).toContainText('34020000001320000011');
    await dialog.getByText('诊断字段', { exact: true }).click();
    await expect(dialog).toContainText('6f5a0e2b49d246a0b6ebf5f8899b3a11');
    await expect(dialog).toContainText(
      '3f497f295c1720f7ef33210db5bba8fd8ce1a124ac287a7c04f2c92051ffbb39',
    );
    const sourceKey = dialog.getByText(
      '3f497f295c1720f7ef33210db5bba8fd8ce1a124ac287a7c04f2c92051ffbb39',
      { exact: true },
    );
    await sourceKey.scrollIntoViewIfNeeded();
    await expect(sourceKey).toBeInViewport();
    const overflow = await dialog.evaluate(
      (element) => element.scrollWidth - element.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(1);
    await capture('detail');
    const closeBtn = dialog
      .locator('[data-slot="sheet-header"]')
      .getByRole('button')
      .first();
    await closeBtn.click();
    await expect(dialog).toBeHidden();
    await expect(detailBtn).toBeFocused();
  });
}
