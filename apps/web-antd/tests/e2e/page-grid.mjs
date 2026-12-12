// For single-list permission cases, retain the untouched first screen and
// verify that redrawing the toolbar neither restores edit nor reloads data.
export async function checkPermissionGrid(
  ctx,
  { grid, filter, fields, states, permissions, snapshot },
) {
  const { page, expect, capture, calls } = ctx;
  const toggle = page.locator('.vxe-grid .vxe-icon-search');
  const checkFilters = async () => {
    await expect(filter).toBeVisible();
    await expect(filter).toHaveValue('');
    for (const placeholder of fields)
      await expect(
        page.getByPlaceholder(placeholder, { exact: true }),
      ).toBeVisible();
    for (const text of states) {
      const status = page
        .locator('.vxe-grid .ant-select-selector')
        .filter({ hasText: text });
      await expect(status).toBeVisible();
    }
  };
  // Keep the initial permission and screenshot checks before any action.
  await checkFilters();
  await permissions();
  await checkPager(ctx, 'entry');
  await capture(snapshot, grid);
  await expect(
    page.locator('[data-layout-region="page-content"]'),
  ).toHaveJSProperty('scrollTop', 0);
  // A toolbar redraw must not restore the revoked action or refetch data.
  await toggle.click();
  await expect(filter).toBeHidden();
  await permissions();
  await checkPager(ctx, 'collapsed');
  const expanded = await grid.boundingBox();
  await toggle.click();
  await checkFilters();
  await checkPager(ctx, 'restored');
  const restored = await grid.boundingBox();
  expect(restored.height).toBeLessThan(expanded.height);
  await permissions();
  expect(calls.map((c) => c.id)).toEqual(['list']);
}

// VXE renders rows before the form's ResizeObserver finishes sizing the
// table. Check its clipping container and the actual page button together.
async function checkPager({ page, expect, measure }, stage) {
  const active = page.locator(
    '.vxe-grid--pager-wrapper .vxe-pager--num-btn.is--active',
  );
  await expect(active).toHaveText('1');
  await expect(page.locator('.vxe-loading.is--visible')).toHaveCount(0);
  await page.evaluate(() => document.fonts.ready.then(() => true));
  let state;
  try {
    await expect
      .poll(async () => {
        state = await active.evaluate(async (button) => {
          const card = button.closest('.vxe-grid');
          const body = button.closest('.vxe-grid--layout-body-content-wrapper');
          const pager = button.closest('.vxe-grid--pager-wrapper');
          const table = card?.querySelector('.vxe-table');
          const parent = card?.parentElement;
          const content = card?.closest('[data-layout-region="page-content"]');
          if (!card || !parent || !body || !pager || !table || !content)
            return undefined;
          const read = () => ({
            scrollTop: content.scrollTop,
            parentHeight: parent.getBoundingClientRect().height,
            parentBottom: parent.getBoundingClientRect().bottom,
            cardHeight: card.getBoundingClientRect().height,
            tableHeight: table.getBoundingClientRect().height,
            tableBottom: table.getBoundingClientRect().bottom,
            pagerTop: pager.getBoundingClientRect().top,
            pagerBottom: pager.getBoundingClientRect().bottom,
            bodyBottom: body.getBoundingClientRect().bottom,
            cardBottom: card.getBoundingClientRect().bottom,
            activeTop: button.getBoundingClientRect().top,
            activeBottom: button.getBoundingClientRect().bottom,
          });
          const before = read();
          await new Promise((done) =>
            requestAnimationFrame(() => requestAnimationFrame(done)),
          );
          const ratio = await new Promise((done) => {
            const observer = new IntersectionObserver(([entry]) => {
              observer.disconnect();
              done(entry.intersectionRatio);
            });
            observer.observe(button);
          });
          const after = read();
          return {
            ...after,
            ratio,
            stable: Object.keys(before).every(
              (key) => before[key] === after[key],
            ),
          };
        });
        return Boolean(
          state?.stable &&
          (stage !== 'entry' || state.scrollTop === 0) &&
          state.parentHeight > 0 &&
          state.cardHeight === state.parentHeight &&
          state.cardBottom <= state.parentBottom &&
          state.tableHeight > 0 &&
          state.tableBottom <= state.pagerTop &&
          state.pagerTop < state.pagerBottom &&
          state.pagerBottom === state.bodyBottom &&
          state.bodyBottom <= state.cardBottom &&
          state.ratio === 1,
        );
      })
      .toBe(true);
    await expect(active).toBeInViewport({ ratio: 1 });
  } catch (error) {
    // Save only numeric / boolean layout evidence. Never swallow an assertion.
    for (const [key, value] of Object.entries(state ?? {}))
      measure(`${stage}-${key}`, value);
    throw error;
  }
}
