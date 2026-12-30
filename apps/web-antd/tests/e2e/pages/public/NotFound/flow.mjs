import { run as runExtra } from '../fallback-menus.mjs';
import { button, loginPage, overview } from '../helper.mjs';

async function runPage(ctx) {
  const { page, expect, capture, step, scenario, origin } = ctx;
  const missing = `${origin}/#/__missing_230__`;
  if (scenario.anonymous) {
    await step(scenario.steps[0], async () => {
      await expect(page).toHaveURL(/\/auth\/login\?redirect=/);
      await loginPage(ctx);
      expect(decodeURIComponent(decodeURIComponent(page.url()))).toContain(
        'redirect=/__missing_230__',
      );
      await capture('redirect');
    });
    return;
  }
  async function verify(url = missing) {
    await expect(page).toHaveURL(url);
    await expect(page.getByText('哎呀！未找到页面')).toBeVisible();
    await expect(
      page.getByText('抱歉，我们无法找到您要找的页面。'),
    ).toBeVisible();
    await expect(button(page, '返回首页')).toBeVisible();
    await expect(page.locator('.ant-message-notice')).toHaveCount(0);
  }
  await step(scenario.steps[0], async () => {
    await verify();
    await capture('missing');
  });
  const home = `${origin}/#${scenario.homePath}`;
  if (scenario.resolvedDefect) {
    await step(scenario.steps.at(-1), async () => {
      await button(page, '返回首页').click();
      await page.waitForURL((url) => url.href !== missing);
      const destination = page.url();
      let actual;
      if (destination === home) {
        const panel = await overview(ctx);
        const title = await panel.getByRole('heading', { level: 1 }).innerText();
        actual = `${new URL(page.url()).hash.slice(1)} ${title.trim()}`;
      } else if (scenario.id === 'return') {
        await expect(page).toHaveURL(`${origin}/#/dashboard`);
        expect(ctx.calls.map(({ id }) => id)).toEqual(['menu']);
        await expect(
          page
            .getByText('工作台', { exact: true })
            .filter({ visible: true })
            .first(),
        ).toBeVisible();
        await expect(button(page, '返回首页')).toHaveCount(0);
        const main = page.locator('main.relative');
        await expect(main).toBeVisible();
        await expect(main).toHaveText('');
        await expect(
          main.locator('input, button, canvas, img, iframe, video'),
        ).toHaveCount(0);
        actual = '/dashboard 工作台空白';
      } else {
        await verify(`${origin}/#/dashboard`);
        actual = '/dashboard 404';
      }
      await capture('destination');
      expect(actual).toBe('/analytics 系统监控');
    });
    return;
  }
  await step(scenario.steps[1], async () => {
    expect(ctx.calls.map(({ id }) => id)).toEqual(['menu']);
    await page.goto(home);
    await capture('home', await overview(ctx));
  });
  await step(scenario.steps[2], async () => {
    await page.goto(missing);
    await verify();
  });
}

export async function run(ctx) {
  if (['about-menu', 'forbidden-menu'].includes(ctx.scenario.id))
    return runExtra(ctx);
  return runPage(ctx);
}
