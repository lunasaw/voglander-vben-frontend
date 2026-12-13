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
  const card = (title) =>
    page
      .locator('.ant-card')
      .filter({ has: page.getByText(title, { exact: true }) });
  const server = card('Server · 模拟摄像头');
  const client = card('Client · 模拟平台');
  const address = client.getByPlaceholder(/device_service/);
  const preview = page.locator('section[aria-label="模拟码流验收"]');
  const start = button(server, '启动模拟设备');
  const runClient = button(client, '运行Client验证');
  const play = button(preview, '预览模拟主码流');
  let clearance;
  const stop = button(preview, '停止模拟预览');
  // Card heights change as the result appears. A native scroll places the
  // entire panel in view before comparing it, away from the sticky header.
  async function capturePanel(name, panel) {
    await page
      .getByText('加载菜单中...', { exact: true })
      .waitFor({ state: 'hidden' });
    await page.evaluate(() => document.fonts.ready.then(() => true));
    await panel.scrollIntoViewIfNeeded();
    await panel.evaluate((el) =>
      el.scrollIntoView({
        block: 'center',
        inline: 'nearest',
        behavior: 'instant',
      }),
    );
    await expect(panel).toBeInViewport({ ratio: 1 });
    const title = panel.locator('.ant-card-head-title');
    await expect(title).toBeVisible();
    await expect
      .poll(() =>
        title.evaluate((el) => {
          const rect = el.getBoundingClientRect();
          return el.contains(
            document.elementFromPoint(rect.x + 6, rect.y + rect.height / 2),
          );
        }),
      )
      .toBe(true);
    await capture(name, panel);
  }
  await step('读取模拟服务配置，空地址不可验证', async () => {
    await expect
      .poll(() => calls.some((call) => call.id === 'person'))
      .toBe(true);
    await expect(address).toHaveValue('');
    await expect(runClient).toBeDisabled();
  });
  if (id === 'disabled') {
    await step('未配置脚本时无法启动或预览', async () => {
      await expect(server).toContainText('模拟 Server 未配置');
      await expect(start).toBeDisabled();
      await expect(play).toBeDisabled();
      await capturePanel('disabled', server);
    });
  } else if (id === 'readonly') {
    await step('只读账号无停止入口且禁止输入和预览', async () => {
      await expect(server).toContainText('运行中');
      await expect(
        page.getByText('你可以查看设备列表，但无法发起 ONVIF 操作。'),
      ).toBeVisible();
      await expect(button(server, '停止模拟设备')).toHaveCount(0);
      await expect(address).toBeDisabled();
      await expect(play).toBeDisabled();
      await capturePanel('readonly', client);
    });
  } else if (id === 'lifecycle') {
    await step('启动、自有设备回填与验证', async () => {
      await start.click();
      await expect(server).toContainText('运行中');
      await button(server, '使用模拟设备地址').click();
      await expect(address).toHaveValue(
        'http://192.0.2.80/onvif/device_service',
      );
      await capturePanel('running', server);
      await runClient.click();
      await expect(client.locator('.ant-alert-success')).toContainText(
        /Atlas-7.*main.*2/,
      );
      await capturePanel('result', client);
    });
    await step('停止服务后重新读取配置', async () => {
      await button(server, '停止模拟设备').click();
      await expect(server).toContainText('未启动');
      await expect(start).toBeEnabled();
      await expect(play).toBeDisabled();
      await capturePanel('stopped', server);
    });
  } else {
    await step('主码流启动失败允许重试', async () => {
      await play.click();
      await expect(preview).toContainText('预览未启动');
      await expect(stop).toHaveCount(0);
      // Scroll the status into view, away from the floating back-to-top button.
      await preview.evaluate((el) =>
        el.scrollIntoView({ block: 'center', behavior: 'instant' }),
      );
      await capture('failed', preview);
    });
    await step('重试后请求约定媒体资源', async () => {
      await play.click();
      await expect(stop).toBeVisible();
      await expect(preview.locator('video')).toBeAttached();
      await expect
        .poll(() => calls.some((call) => call.id === 'flv'))
        .toBe(true);
      await expect(preview).not.toContainText('预览未启动');
      const buttonBox = await stop.boundingBox();
      const videoBox = await preview.locator('video').boundingBox();
      const bottom = buttonBox.y + buttonBox.height;
      expect(videoBox.width).toBeGreaterThan(0);
      expect(videoBox.x).toBeLessThan(buttonBox.x + buttonBox.width);
      expect(videoBox.x + videoBox.width).toBeGreaterThan(buttonBox.x);
      expect(videoBox.y).toBeGreaterThan(buttonBox.y);
      clearance = videoBox.y - bottom;
      ctx.measure('stopBottom', bottom);
      ctx.measure('videoTop', videoBox.y);
      ctx.measure('clearance', clearance);
      // Measure actual video clearance before any screenshot-induced scroll.
      await capture('playing', preview.locator('.ant-space').first());
    });
    await step('停止并释放同一模拟流', async () => {
      await stop.click();
      await expect(stop).toHaveCount(0);
      await expect(preview.locator('video')).toHaveCount(0);
      await expect.poll(() => calls.at(-1)?.id).toBe('release');
      await capture('released', preview);
    });
  }
  verifySequence(ctx);
  if (id === 'preview') {
    await step('播放器不覆盖停止模拟预览按钮', async () => {
      expect(Number.isFinite(clearance)).toBe(true);
      expect(clearance >= 0).toBe(true);
    });
  }
}
