export async function run(ctx) {
  const { page, expect, calls, scenario, capture, step } = ctx;
  const root = page.getByTestId('startup-analysis');
  const refresh = root.getByTestId('startup-analysis-refresh');
  const warning = root.getByRole('alert');
  const time = root.locator('.startup-update time');
  const counts = root.locator('.startup-counts dd');
  const firstFailed = scenario.responses[0] === 'failed';
  const recover = scenario.id === 'recover';
  async function snapshot(name) {
    // The scroll container clips a full report on phones. Keep the whole
    // desktop report and the corresponding alert or priority panel on mobile.
    const panel =
      name === 'failed' ? warning : root.locator('.startup-attention');
    await capture(
      name,
      ctx.width === 390 || (name === 'failed' && !firstFailed) ? panel : root,
    );
  }
  async function report(updated) {
    await expect(time).toHaveAttribute(
      'datetime',
      updated ? '2026-01-15T03:59:00.000Z' : '2026-01-15T03:45:00.000Z',
    );
    await expect(root.getByTestId('startup-status-protocolLab')).toContainText(
      '未启用',
    );
    await expect(root.getByTestId('startup-status-zlm')).toContainText(
      updated ? '3 / 3' : '2 / 2',
    );
    await expect(root.getByTestId('startup-status-database')).toContainText(
      updated ? '就绪' : '不可用',
    );
    await expect(counts).toHaveText(
      updated ? ['0', '3', '2', '0', '1'] : ['1', '3', '1', '0', '1'],
    );
    if (updated) {
      await expect(root.getByText('未发现已确认的异常')).toBeVisible();
      await expect(root.getByTestId('startup-attention-list')).toHaveCount(0);
    } else {
      await expect(root.getByTestId('startup-attention-list')).toContainText(
        '数据库',
      );
    }
  }
  await step(scenario.steps[0], async () => {
    await expect(root.getByRole('heading', { name: '启动分析' })).toBeVisible();
    await expect(root.getByText('业务设置', { exact: true })).toHaveCount(0);
    if (!firstFailed) {
      await report(false);
      await expect.poll(() => calls.length).toBe(3);
      if (recover) await refresh.click();
    }
    if (recover) {
      await expect(warning).toContainText(
        firstFailed
          ? '暂时无法读取启动状态，请刷新重试。'
          : '刷新失败，下方仍是上次记录。',
      );
      if (firstFailed) {
        await expect(time).toHaveCount(0);
      } else {
        await expect(root.locator('.startup-stale')).toHaveText('上次记录');
        await report(false);
      }
    }
    await snapshot(recover ? 'failed' : 'before');
  });
  await step(scenario.steps[1], async () => {
    await refresh.click();
    await report(true);
    await expect(warning).toHaveCount(0);
    await expect(root.locator('.startup-stale')).toHaveCount(0);
    await expect
      .poll(() => calls.map(({ id }) => id))
      .toEqual(scenario.responses);
    await snapshot(recover ? 'recovered' : 'after');
  });
}
