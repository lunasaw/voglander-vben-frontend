export function controls({
  page,
  expect,
  calls,
  scenario,
  readFixture,
  measure,
  release,
  step,
  capture,
}) {
  async function ready() {
    await expect(grid).toBeVisible();
    await expect(page.locator('.ant-message-notice').first()).toBeHidden();
  }
  const dialog = page.getByRole('dialog');
  const grid = page.locator('.vxe-table').first();
  const body = grid.locator('.vxe-table--main-wrapper');
  const rows = body.locator('tr.vxe-body--row');
  const button = (scope, name) => scope.getByRole('button', { name }).first();
  const action = (name) => button(grid, name);
  const confirm = () => button(dialog, /确\s*(认|定)/).click();
  const writes = () => calls.filter((c) => c.method !== 'GET').map((c) => c.id);
  async function expand(child) {
    const target = rows.filter({ hasText: child });
    if (!(await target.count()))
      await grid.locator('.vxe-cell--tree-btn:visible').first().click();
    await expect(target).toHaveCount(1);
  }
  async function reject({ requireMask = false } = {}) {
    const key = scenario.responses.find((k) =>
      ['nameError', 'reject', 'selectionError'].includes(k),
    );
    await confirm();
    await expect.poll(writes).toEqual([key]);
    const cancel = button(dialog, /取\s*消/);
    await expect(cancel).toBeDisabled();
    const submit = button(dialog, /确\s*(认|定)/);
    const box = await submit.boundingBox();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await page.keyboard.press('Escape');
    const expectLocked = async () => {
      await expect(dialog).toBeVisible();
      await expect(cancel).toBeDisabled();
      expect(writes()).toEqual([key]);
    };
    const bounds = await dialog.boundingBox();
    if (requireMask) {
      await expectLocked();
      // 窄屏左右仅留 10px。点击弹窗下方的真实遮罩，单独核对 Escape 和指针操作。
      await page.locator('[data-dismissable-modal]:visible').click({
        position: {
          x: bounds.x + bounds.width / 2,
          y: (bounds.y + bounds.height + page.viewportSize().height) / 2,
        },
      });
    } else if (bounds.x > 15) {
      await page.mouse.click(8, 350);
    }
    await expectLocked();
    await release(key);
    await expect(
      page.getByText('内部服务器错误，请稍后再试。', { exact: true }).first(),
    ).toBeVisible();
    await expect(dialog).toBeVisible();
    await expect(button(dialog, /确\s*(认|定)/)).toBeEnabled();
  }
  async function retry() {
    await confirm();
    await expect(dialog).toBeHidden();
    const retry =
      scenario.id === 'rename' ? ['nameError', 'rename'] : ['reject', 'save'];
    expect(writes()).toEqual(scenario.id === 'create' ? ['save'] : retry);
    await expect
      .poll(() => calls.at(-1)?.id)
      .toBe(scenario.id === 'rename' ? 'renamed' : 'updated');
  }
  async function dismiss(trigger, field, draft = dialog, editDraft) {
    return step(scenario.title, async () => {
      await trigger.click();
      await expect(field).toHaveValue('');
      if (editDraft) await editDraft();
      await field.click();
      await field.fill('临时草稿');
      await field.focus();
      await expect(field).toBeFocused();
      await expect(field).toHaveValue('临时草稿');
      if (scenario.id === 'escape') {
        await capture('before', draft);
        await field.focus();
        await expect(field).toBeFocused();
        await page.keyboard.press('Escape');
        await capture('after');
        expect(writes()).toEqual([]);
        const visible = await dialog.isVisible();
        if (visible) {
          await expect(dialog).toHaveAttribute('data-state', 'open');
          await expect(field).toHaveValue('临时草稿');
        }
        expect(visible ? 'open' : 'closed').toBe('closed');
        return;
      }
      const bounds = await dialog.boundingBox();
      measure('mask-available', bounds.x > 15);
      await (bounds.x > 15
        ? page.mouse.click(8, 350)
        : button(dialog, /取\s*消/).click());
      await expect(dialog).toBeHidden();
      await expect(page.locator('body')).not.toHaveCSS(
        'pointer-events',
        'none',
      );
      const checkMask = scenario.resolvedDefect?.checkpoint === 'mask-return';
      if (checkMask) {
        expect(bounds.x > 15).toBe(page.viewportSize().width === 1440);
        await capture('first-close', grid);
      }
      const first = await trigger.evaluate((t) => document.activeElement === t);
      measure('first-restored', first);
      if (checkMask && bounds.x <= 15) await expect(trigger).toBeFocused();
      await trigger.click();
      await expect(field).toHaveValue('');
      await capture('reopened', dialog);
      await button(dialog, /取\s*消/).click();
      await expect(dialog).toBeHidden();
      await expect(page.locator('body')).not.toHaveCSS(
        'pointer-events',
        'none',
      );
      expect(writes()).toEqual([]);
      await capture('closed', grid);
      const focus = await trigger.evaluate((t) => {
        if (document.activeElement === t) return 'trigger';
        return document.activeElement === document.body ? 'body' : 'other';
      });
      measure('cancel-restored', focus === 'trigger');
      if (checkMask) {
        await expect(trigger).toBeFocused();
        expect(first).toBe(true);
      } else {
        expect(focus).toBe('trigger');
      }
    });
  }
  async function empty() {
    await expect(
      grid.locator('.vxe-table--empty-content:visible').first(),
    ).toHaveText('暂无数据');
    await expect(rows).toHaveCount(0);
    await capture('empty', grid);
  }
  async function expectFormattedTimes({ scroll = false } = {}) {
    const texts = await rows.allTextContents();
    expect(texts.length).toBeGreaterThan(0);
    for (const text of texts) {
      expect(text).not.toMatch(/\b\d{13}\b/);
      expect(text).toMatch(/\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/);
    }
    if (scroll) {
      const cell = rows
        .first()
        .locator('td')
        .filter({ hasText: /\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/ })
        .first();
      await cell.evaluate((el) => {
        let scroller = el.parentElement;
        while (scroller && scroller !== document.body) {
          if (scroller.scrollWidth > scroller.clientWidth + 1) break;
          scroller = scroller.parentElement;
        }
        if (scroller && scroller !== document.body) {
          const sRect = scroller.getBoundingClientRect();
          const cRect = el.getBoundingClientRect();
          scroller.scrollLeft += cRect.left - sRect.left;
        }
      });
      await expect(cell).toBeVisible();
      const box = await cell.boundingBox();
      expect(box).not.toBeNull();
      const hit = await cell.evaluate((el) => {
        const rect = el.getBoundingClientRect();
        const target = document.elementFromPoint(
          rect.left + Math.min(rect.width / 2, 60),
          rect.top + rect.height / 2,
        );
        return Boolean(target && (el === target || el.contains(target)));
      });
      expect(hit).toBe(true);
    }
  }
  async function list(user) {
    const name = user ? 'alpha' : '巡检专员';
    if (scenario.id === 'paging') {
      await step('核对首页数据与总条数', async () => {
        const { items, total } = readFixture('many');
        expect(total).toBe(21);
        expect(items).toHaveLength(20);
        await expect(rows).toHaveCount(20);
        await expect(rows.first()).toContainText(name);
        await expect(rows.last()).toContainText(user ? 'beta' : '报表专员');
        await expectFormattedTimes();
        const records = await rows.allTextContents();
        for (const [index, item] of items.entries())
          expect(records[index]).toContain(user ? item.username : item.name);
      });
      await step('翻到第二页，原记录消失', async () => {
        await page.locator('.vxe-pager--next-btn').click();
        await expect(rows).toHaveCount(1);
        await expect(rows.first()).toContainText(user ? 'gamma' : '夜班专员');
        await expectFormattedTimes();
        expect(calls.find((c) => c.id === 'second').query).toMatchObject({
          pageNum: '2',
          pageSize: '20',
        });
        await capture('second', grid);
      });
      return true;
    }
    await step('核对两条不同记录', async () => {
      await expect(rows).toHaveCount(2);
      await expect(rows.first()).toContainText(name);
      await expect(rows.last()).toContainText(user ? 'beta' : '报表专员');
      await expectFormattedTimes();
    });
    if (scenario.id === 'filter') {
      await step('输入无匹配条件并重置', async () => {
        const input = page
          .getByRole('textbox', { name: user ? '用户名' : '角色名称' })
          .first();
        await input.fill('nomatch');
        await empty();
        await button(page, /重\s*置/).click();
        await expect(input).toHaveValue('');
        await expect(rows).toHaveCount(2);
        await expect(rows.first()).toContainText(name);
        await expectFormattedTimes();
        await capture('restored', grid);
        await expectFormattedTimes({ scroll: true });
      });
      return true;
    }
    return false;
  }
  return {
    ready,
    dismiss,
    dialog,
    grid,
    rows,
    button,
    action,
    confirm,
    writes,
    expand,
    reject,
    retry,
    empty,
    expectFormattedTimes,
    list,
  };
}
