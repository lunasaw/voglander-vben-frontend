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

// Mounted fields and loaded fonts precede VXE's final resize. An entering
// route may still be translated even before CSS reports a running animation.
export async function readyGrid({ page, expect }, target, inputs, selects) {
  const form = page.locator('.vxe-grid form');
  await expect(form.locator('input.ant-input:visible')).toHaveCount(inputs);
  await expect(form.locator('.ant-select-selector:visible')).toHaveCount(
    selects,
  );
  await expect(page.locator('.vxe-loading.is--visible')).toHaveCount(0);
  await page.evaluate(() => document.fonts.ready.then(() => true));
  await expect
    .poll(() =>
      target.evaluate(async (button) => {
        const read = () => {
          if (
            !button.isConnected ||
            document.fonts.status !== 'loaded' ||
            document.querySelector('.vxe-loading.is--visible')
          )
            return undefined;
          for (let el = button; el; el = el.parentElement) {
            if (
              [...el.classList].some((c) => /-enter-(from|active)$/.test(c)) ||
              el
                .getAnimations()
                .some((a) => a.pending || a.playState === 'running')
            )
              return undefined;
            const style = getComputedStyle(el);
            if (
              style.opacity !== '1' ||
              (style.transform !== 'none' &&
                !new DOMMatrixReadOnly(style.transform).isIdentity)
            )
              return undefined;
          }
          const { x, y, width, height } = button.getBoundingClientRect();
          return width > 0 && height > 0 ? [x, y, width, height] : undefined;
        };
        const initial = read();
        if (!initial) return false;
        for (let i = 0; i < 2; i++) {
          await new Promise((done) => requestAnimationFrame(done));
          const current = read();
          if (
            !current ||
            initial.some((value, index) => value !== current[index])
          )
            return false;
        }
        return true;
      }),
    )
    .toBe(true);
}

// VXE renders rows before the form's ResizeObserver finishes sizing the
// table. Check its clipping container and the actual page button together.
function readPager(active) {
  return active.evaluate(async (button) => {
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
      scrollOverflow: content.scrollHeight - content.clientHeight,
      parentOverflow: parent.scrollHeight - parent.clientHeight,
      parentPixels: parent.offsetHeight,
      cardPixels: card.offsetHeight,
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
      stable: Object.keys(before).every((key) => before[key] === after[key]),
    };
  });
}
const activePage = (page) =>
  page.locator('.vxe-grid--pager-wrapper .vxe-pager--num-btn.is--active');

function record(measure, stage, state) {
  for (const [key, value] of Object.entries(state ?? {}))
    measure(`${stage}-${key}`, value);
}

// Read once after the original screenshot. A later resize must not turn
// a clipped pager or a moving table at capture time into a passing check.
export async function assertCapturedPager({ page, expect, measure }, stage) {
  const active = activePage(page);
  const state = await readPager(active);
  record(measure, stage, state);
  expect(state?.stable).toBe(true);
  expect(state.scrollTop).toBe(0);
  expect(state.parentHeight).toBeGreaterThan(0);
  expect(state.cardHeight).toBe(state.parentHeight);
  expect(state.cardBottom).toBe(state.parentBottom);
  expect(state.tableHeight).toBeGreaterThan(0);
  expect(state.tableBottom).toBeLessThanOrEqual(state.pagerTop);
  expect(state.pagerTop).toBeLessThan(state.pagerBottom);
  expect(state.pagerBottom).toBe(state.bodyBottom);
  expect(state.bodyBottom).toBeLessThanOrEqual(state.cardBottom);
  expect(state.activeTop).toBeGreaterThanOrEqual(state.pagerTop);
  expect(state.activeBottom).toBeLessThanOrEqual(state.pagerBottom);
  expect(state.ratio).toBe(1);
  expect(await active.textContent()).toBe('1');
}

async function checkPager(
  { page, expect, measure },
  stage,
  fits = (state) =>
    state.cardHeight === state.parentHeight &&
    state.cardBottom <= state.parentBottom,
) {
  const active = activePage(page);
  await expect(active).toHaveText('1');
  await expect(page.locator('.vxe-loading.is--visible')).toHaveCount(0);
  await page.evaluate(() => document.fonts.ready.then(() => true));
  let state;
  try {
    await expect
      .poll(async () => {
        state = await readPager(active);
        return Boolean(
          state?.stable &&
          (stage !== 'entry' || state.scrollTop === 0) &&
          state.parentHeight > 0 &&
          fits(state) &&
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
    return state;
  } catch (error) {
    record(measure, stage, state);
    throw error;
  }
}

// The cascade toolbar wraps on phones. Its CSS height can be fractional
// while the browser reports equal integer layout heights and zero overflow.
// The pager and active button must still fit in the raw parent rectangle.
export function fitsCascadeCard(state) {
  return (
    state.scrollTop === 0 &&
    state.scrollOverflow === 0 &&
    state.parentOverflow === 0 &&
    state.cardPixels === state.parentPixels &&
    Math.round(state.cardBottom) === Math.round(state.parentBottom) &&
    Math.abs(state.cardHeight - state.parentHeight) < 0.5 &&
    state.pagerBottom <= state.parentBottom &&
    state.activeTop >= state.pagerTop &&
    state.activeBottom <= state.pagerBottom
  );
}

// Record the exact first screen before any click, then compare immediately
// after the original capture. Do not poll away a change that reached the PNG.
async function unchanged(ctx, initial) {
  const active = activePage(ctx.page);
  const current = await readPager(active);
  record(ctx.measure, 'captured', current);
  ctx.expect(current).toEqual(initial);
  await ctx.expect(active).toHaveText('1');
  await ctx.expect(active).toBeInViewport({ ratio: 1 });
}

export async function checkCascadePager(ctx, inputs, selects, denyAndCapture) {
  await readyGrid(ctx, activePage(ctx.page), inputs, selects);
  const initial = await checkPager(ctx, 'entry', fitsCascadeCard);
  record(ctx.measure, 'entry', initial);
  await denyAndCapture();
  await unchanged(ctx, initial);
  ctx
    .expect(ctx.calls.map((c) => c.id).toSorted())
    .toEqual(ctx.scenario.responses.toSorted());
}

export async function checkPagerEdge(ctx, inputs, permissions) {
  const { step, scenario, page, expect, measure, calls } = ctx;
  let initial;
  await step('只读首屏筛选已展开且当前页码完整可见', async () => {
    await readyGrid(ctx, activePage(page), inputs, 1);
    await permissions();
    // Inspect the parent edge in the dedicated checkpoint below, never
    // as a readiness condition. Preserve the actual untouched first screen.
    initial = await checkPager(
      ctx,
      'entry',
      (state) =>
        state.activeTop >= state.pagerTop &&
        state.activeBottom <= state.pagerBottom,
    );
    record(measure, 'entry', initial);
    await ctx.capture('pager');
    await unchanged(ctx, initial);
    // Keep diagnostics from a redraw separate from the initial checkpoint.
    const field = page.locator('.vxe-grid form input.ant-input').first();
    const toggle = page.locator('.vxe-grid .vxe-icon-search');
    let previous = initial;
    for (const stage of ['collapsed', 'restored']) {
      await toggle.click();
      await (stage === 'collapsed'
        ? expect(field).toBeHidden()
        : readyGrid(ctx, activePage(page), inputs, 1));
      let current;
      await expect
        .poll(async () => {
          current = await readPager(activePage(page));
          return (
            current?.stable &&
            (stage === 'collapsed'
              ? current.tableHeight > previous.tableHeight
              : current.tableHeight < previous.tableHeight)
          );
        })
        .toBe(true);
      record(measure, stage, current);
      await expect(activePage(page)).toHaveText('1');
      await permissions(stage);
      previous = current;
    }
    expect(calls.map((c) => c.id).toSorted()).toEqual(
      scenario.responses.toSorted(),
    );
  });
  await step(scenario.steps.at(-1), async () => {
    measure('activeOverflow', initial.activeBottom - initial.parentBottom);
    expect(initial.activeBottom <= initial.parentBottom).toBe(true);
  });
}
