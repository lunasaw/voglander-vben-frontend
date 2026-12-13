export function controls({ page, expect, calls, scenario }) {
  const button = (name) =>
    page.getByRole('button', { name, exact: typeof name === 'string' });
  const visible = (text) =>
    expect(page.getByText(text, { exact: true })).toBeVisible();
  const decoded = async (img, size = [320, 180]) => {
    await expect(img).toBeVisible();
    await expect
      .poll(() =>
        img.evaluate((node) => [node.naturalWidth, node.naturalHeight]),
      )
      .toEqual(size);
  };
  const writes = (...ids) =>
    expect(calls.filter((c) => c.method === 'POST').map((c) => c.id)).toEqual(
      ids,
    );
  return { button, visible, decoded, writes, id: scenario.id };
}

// Bring the entire result into view before capture. Vben throttles scroll
// events and inserts BackTop asynchronously on these long narrow pages.
export async function captureFeedback(ctx, name, area, text = area) {
  const { page, expect, capture, width } = ctx;
  await area.scrollIntoViewIfNeeded();
  await area.evaluate((el) =>
    el.scrollIntoView({
      block: 'center',
      inline: 'center',
      behavior: 'instant',
    }),
  );
  await expect(area).toBeInViewport({ ratio: 1 });
  if (width === 390) {
    const top = page.locator('button.fixed.z-popup.rounded-full');
    await expect(top).toBeVisible();
    await expect(top).toHaveCSS('opacity', '1');
    await expect(top).toHaveCSS('transform', 'none');
  }
  await expect
    .poll(() =>
      text.evaluate((el) => {
        const range = document.createRange();
        range.selectNodeContents(el);
        const r = range.getBoundingClientRect();
        return (
          r.width > 0 &&
          [r.left + 1, r.right - 1].every((x) =>
            el.contains(document.elementFromPoint(x, r.top + r.height / 2)),
          )
        );
      }),
    )
    .toBe(true);
  await capture(name, area);
}
