import { button, loginPage } from '../helper.mjs';

export async function run(ctx) {
  const { page, step, capture, expect, scenario } = ctx;
  const qr = page.getByAltText('qrcode');
  const entry = page.url();
  async function verify() {
    await expect(page.getByText('请用手机扫描二维码登录')).toBeVisible();
    await expect(qr).toBeVisible();
    await expect
      .poll(() =>
        qr.evaluate(
          (img) =>
            img.complete &&
            img.naturalWidth > 0 &&
            img.naturalWidth === img.naturalHeight,
        ),
      )
      .toBe(true);
  }
  await step(scenario.steps[0], async () => {
    await verify();
    await capture('qr');
  });
  await step(scenario.steps[1], async () => {
    await button(page, '返回').click();
    await loginPage(ctx);
    await capture('login');
  });
  await step(scenario.steps[2], async () => {
    await page.goto(entry);
    await verify();
  });
}
