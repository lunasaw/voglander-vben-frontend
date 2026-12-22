import { paging } from '../paging.mjs';
export async function run({
  page,
  expect,
  scenario,
  step,
  capture,
  calls,
  measure,
  width,
}) {
  if (scenario.id === 'paging')
    return paging(
      { page, expect, step, capture, measure, width, scenario },
      'asset',
    );
  const gallery = page.locator('.asset-gallery').last();
  const query = page.locator('.asset-page__query').last();
  const field = query.locator('input.ant-input').first();
  let retryLabel;
  const drawer = page.locator('.asset-detail');
  const dialog = page.getByRole('dialog');
  const heading = dialog.locator('[data-slot="sheet-header"]');
  const closeButton = heading.getByRole('button');
  const south = gallery
    .locator('.asset-gallery__card')
    .filter({ hasText: '南门晨景' })
    .getByRole('button', { name: /详\s*情/ });
  async function loaded(locator) {
    await expect(locator).toBeVisible();
    await locator.scrollIntoViewIfNeeded();
    await expect
      .poll(() => locator.evaluate((img) => img.naturalWidth))
      .toBe(240);
  }
  async function thumbnail(name) {
    const preview = gallery.locator(
      `.asset-gallery__preview[aria-label="${name}"]`,
    );
    await expect(preview).toBeVisible();
    // Vue replaces the route after a filter change. Let its previous view
    // leave and scroll the new lazy thumbnail once, after the card settles.
    await expect(page.getByText('加载菜单中...', { exact: true })).toBeHidden();
    await expect(page.locator('.asset-page')).toHaveCount(1);
    await preview.scrollIntoViewIfNeeded();
    await preview.evaluate((node) =>
      node.scrollIntoView({
        block: 'center',
        inline: 'nearest',
        behavior: 'instant',
      }),
    );
    await expect(preview).toBeInViewport({ ratio: 1 });
    await loaded(preview.getByAltText(name));
    await expect(preview.locator('.asset-thumbnail')).toHaveAttribute(
      'aria-busy',
      'false',
    );
  }
  async function filter(text) {
    await field.fill(text);
    await query.getByRole('button', { name: /搜\s*索/ }).click();
    await expect
      .poll(() => calls.filter((c) => c.id === 'stats').length)
      .toBe(2);
    await expect(page.locator('.asset-page')).toHaveCount(1);
  }
  async function close() {
    await closeButton.click();
    await expect(drawer).toBeHidden();
  }
  if (scenario.id === 'readonly') {
    await step('只读资产列表无预览、上传或删除入口，筛选至空态', async () => {
      await expect(
        page.getByText('北门晨景', { exact: true }).first(),
      ).toBeVisible();
      await expect(
        page.getByRole('button', { name: /^(上传图像|删\s*除|详\s*情)$/ }),
      ).toHaveCount(0);
      await expect(gallery).toHaveCount(0);
      await filter('空白');
      await expect(
        page.getByText('没有符合当前筛选条件的图像资产'),
      ).toBeVisible();
      await capture('empty', page.locator('.asset-page__empty'));
    });
    return;
  }
  await step('核对两张缩略图', async () => {
    for (const name of ['南门晨景', '北门晨景']) await thumbnail(name);
    if (scenario.id === 'gallery') {
      for (const [index, key] of ['gallery', 'north'].entries()) {
        const card = gallery.locator('.asset-gallery__card').nth(index);
        await card.evaluate((node) => node.scrollIntoView({ block: 'center' }));
        await expect(card).toBeInViewport({ ratio: 1 });
        await capture(key, card);
      }
      await filter('南门');
      await expect(field).toHaveValue('南门');
      await expect(page).toHaveURL(
        (url) =>
          new URLSearchParams(url.hash.split('?')[1]).get('assetName') ===
          '南门',
      );
      await expect(gallery.locator('.asset-gallery__card')).toHaveCount(1);
      await expect(south).toBeVisible();
      await thumbnail('南门晨景');
    }
  });
  await step('打开南门原图详情', async () => {
    await south.click();
    await expect(drawer).toContainText('南门晨景');
    await expect(heading).toContainText('资产详情');
    await closeButton.hover();
    await expect(closeButton).toBeInViewport({ ratio: 1 });
    // The close button enters the viewport before the sliding panel's right edge.
    await expect
      .poll(async () => {
        const box = await dialog.boundingBox();
        return box ? box.x + box.width : Number.POSITIVE_INFINITY;
      })
      .toBeLessThanOrEqual(width);
    const bounds = await dialog.boundingBox();
    const end = await closeButton.boundingBox();
    expect(bounds.x).toBeGreaterThanOrEqual(0);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(width);
    expect(end.x + end.width).toBeLessThanOrEqual(width);
    expect(bounds.height).toBeGreaterThan(500);
    await expect(drawer).toContainText('用户上传');
    await expect(drawer).toContainText('240 × 140');
    await expect(
      dialog.getByRole('button', { name: /下\s*载/ }),
    ).toBeInViewport();
    if (scenario.id === 'preview') {
      await expect(drawer).toContainText('原图预览加载失败');
      const label = await drawer
        .locator('.asset-detail__preview button')
        .innerText();
      retryLabel = label.replaceAll(/\s/g, '');
      await capture('failed', drawer.locator('.asset-detail__preview'));
      await close();
      await south.click();
    }
    await loaded(drawer.getByAltText('南门晨景'));
    await expect(drawer).not.toContainText('加载失败');
    if (scenario.id === 'copy') {
      const copy = drawer.locator('.ant-descriptions button');
      await expect(copy).toBeVisible();
      const label = await copy.innerText();
      retryLabel = label.replaceAll(/\s/g, '');
      await capture('copy', drawer);
    } else {
      await capture(
        scenario.id === 'gallery' ? 'detail' : 'recovered',
        drawer.locator('.asset-detail__preview'),
      );
      if (scenario.id === 'gallery') {
        await capture('heading', heading);
        await capture(
          'properties',
          drawer.locator('.ant-descriptions-row').filter({ hasText: '尺寸' }),
        );
      }
    }
    await close();
  });
  if (scenario.id === 'copy')
    await step('核对资产复制文案', async () => {
      expect(retryLabel).toBe('复制');
    });
  if (scenario.id === 'preview')
    await step('核对原图重试中文文案', async () => {
      expect(retryLabel).toBe('重试');
    });
  if (scenario.id === 'gallery')
    await step('清空过滤后恢复第二张图', async () => {
      await query.getByRole('button', { name: /重\s*置/ }).click();
      await expect
        .poll(() => calls.filter((c) => c.id === 'stats').length)
        .toBe(3);
      await expect(page.locator('.asset-page')).toHaveCount(1);
      await expect(field).toHaveValue('');
      await expect(page).toHaveURL(
        (url) => !new URLSearchParams(url.hash.split('?')[1]).has('assetName'),
      );
      await thumbnail('南门晨景');
      await thumbnail('北门晨景');
    });
}
