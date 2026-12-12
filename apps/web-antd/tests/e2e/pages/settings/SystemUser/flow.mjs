import { controls } from '../helper.mjs';
export async function run(ctx) {
  await controls(ctx).ready();
  const {
    page,
    expect,
    calls,
    scenario: { id },
    step,
    capture,
  } = ctx;
  const {
    dialog,
    grid,
    rows,
    action,
    button,
    confirm,
    writes,
    reject,
    retry,
    list,
  } = controls(ctx);
  if (await list(true)) return undefined;
  const edit = action(/修\s*改/);
  if (['dismiss', 'escape'].includes(ctx.scenario.id))
    return controls(ctx).dismiss(
      button(page, /新增用户/),
      dialog.getByPlaceholder('请输入用户名'),
    );
  if (id === 'switch-aria') {
    return step(ctx.scenario.subject, async () => {
      const toggle = rows.first().getByRole('switch');
      await toggle.scrollIntoViewIfNeeded();
      await expect(toggle).toHaveClass(/ant-switch-checked/);
      await expect(toggle).toBeVisible();
      const actual = await toggle.getAttribute('aria-checked');
      if (actual === 'true') await expect(toggle).toBeChecked();
      await capture('switch', toggle);
      await ctx.defect(id, actual, 'true');
    });
  }
  if (id === 'first-focus')
    return step(ctx.scenario.subject, async () => {
      await button(page, /新增用户/).click();
      const input = dialog.getByPlaceholder('请输入用户名');
      await input.fill('demo');
      await input.clear();
      await confirm();
      await expect(dialog).toContainText('请输入用户名');
      await capture('focus', dialog);
      const active = await input.evaluate((el) => {
        if (document.activeElement === el) return 'username';
        return document.activeElement?.textContent
          .trim()
          .replaceAll(/\s/g, '') === '确认'
          ? 'confirm'
          : 'other';
      });
      await ctx.defect('first-focus', active, 'username');
    });
  if (id === 'no-edit') {
    await step('撤销编辑权限，不提供编辑入口', async () => {
      const filter = page.getByRole('textbox', { name: '用户名' }).first();
      const toggle = page.locator('.vxe-grid .vxe-icon-search');
      const checkFilters = async () => {
        await expect(filter).toBeVisible();
        await expect(filter).toHaveValue('');
        for (const placeholder of [
          '请输入昵称',
          '请输入邮箱',
          '请输入手机号',
        ]) {
          await expect(
            page.getByPlaceholder(placeholder, { exact: true }),
          ).toBeVisible();
        }
        const status = page
          .locator('.vxe-grid .ant-select-selector')
          .filter({ hasText: '请选择状态' });
        await expect(status).toBeVisible();
      };
      const permissions = async () => {
        await expect(rows).toHaveCount(2);
        await expect(rows.first()).toContainText('alpha');
        await expect(rows.last()).toContainText('beta');
        await expect(action(/删\s*除/)).toBeVisible();
        await expect(edit).toHaveCount(0);
      };
      // Keep the initial permission and screenshot checks before any action.
      await checkFilters();
      await permissions();
      await checkPager(ctx, 'entry');
      await capture('actions', grid);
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
    });
  } else if (id === 'cancel-status') {
    await step('取消禁用，状态与请求保持不变', async () => {
      const toggle = rows.first().getByRole('switch');
      await expect(toggle).toHaveClass(/ant-switch-checked/);
      await expect(toggle).toHaveAttribute('loading', 'false');
      await toggle.click();
      const modal = page.locator('.ant-modal-confirm');
      await expect(modal).toContainText('用户【alpha】');
      await expect(modal).toContainText('禁用');
      await capture('confirm', modal.locator('.ant-modal-content'));
      await button(modal, /取\s*消/).click();
      await expect(modal).toBeHidden();
      await expect(toggle).toHaveClass(/ant-switch-checked/);
      await expect(toggle).toHaveAttribute('loading', 'false');
    });
  } else if (id === 'required') {
    await step('新增时清空必填用户名，取消不提交', async () => {
      await button(page, /新增用户|新建用户|创建用户/).click();
      const username = dialog.getByPlaceholder('请输入用户名');
      await username.fill('demo');
      await username.clear();
      await confirm();
      await expect(dialog).toContainText('请输入用户名');
      await username.focus();
      await expect(username).toBeFocused();
      await capture('required', dialog);
      await page.keyboard.type('delta');
      await page.keyboard.press('Tab');
      await expect(username).toHaveValue('delta');
      await expect(
        dialog.getByText('请输入用户名', { exact: true }),
      ).toHaveCount(0);
      await expect(dialog).toContainText('请输入密码');
      await capture('corrected', dialog);
      await button(dialog, /取\s*消/).click();
      await expect(dialog).toBeHidden();
    });
  } else {
    const nick = dialog.getByPlaceholder('请输入昵称');
    const email = dialog.getByPlaceholder('请输入邮箱');
    await step('编辑只读用户名，空密码，拦截非法邮箱', async () => {
      await edit.click();
      const username = dialog.getByPlaceholder('用户名不可修改');
      await expect(username).toHaveValue('alpha');
      await expect(username).toBeDisabled();
      await expect(dialog.getByPlaceholder('留空则不修改密码')).toHaveValue('');
      await expect(nick).toHaveValue('东区巡检');
      await expect(dialog).toContainText('巡检专员');
      await email.fill('bad');
      await confirm();
      await expect(dialog).toContainText('请输入正确的邮箱');
      expect(writes()).toEqual([]);
      await capture('invalid', dialog);
    });
    await step('修改昵称，失败保稿，原用户重试且密码字段不提交', async () => {
      await email.fill('alpha@example.invalid');
      await nick.fill('东区复核');
      await reject();
      await expect(nick).toHaveValue('东区复核');
      // After a rejected submission the user can resume editing without
      // losing the draft or dismissing the error to unlock the form.
      await nick.click();
      await expect(nick).toBeFocused();
      await expect(nick).toBeEditable();
      await expect(nick).toHaveValue('东区复核');
      await expect(
        ctx.page
          .getByText('内部服务器错误，请稍后再试。', { exact: true })
          .first(),
      ).toBeVisible();
      await capture('rejected', dialog);
      await retry();
      for (const call of calls.filter((c) => c.method === 'PUT'))
        expect('password' in call.body).toBe(false);
      await expect(rows.first()).toContainText('东区复核');
      await expect(rows.last()).toContainText('西区巡检');
      await edit.click();
      await expect(nick).toHaveValue('东区复核');
      await expect(dialog.getByPlaceholder('用户名不可修改')).toHaveValue(
        'alpha',
      );
      await expect(dialog.getByPlaceholder('留空则不修改密码')).toHaveValue('');
      await expect(page.locator('.ant-message-notice').first()).toBeHidden();
      await capture('readback', dialog);
    });
    return undefined;
  }
  expect(writes()).toEqual([]);
  return undefined;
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
