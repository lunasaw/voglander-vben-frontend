import assert from 'node:assert/strict';

import { controls } from '../pages/settings/helper.mjs';

// Historical scenarios keep their original scripts and reference images. Only
// these projections need a different assertion about the new wire format.
export function projection(snapshot, page, scenario, bound, run) {
  if (!snapshot.source.promotions) return run;
  const { responses } = bound.contract;
  const mapped = (name) =>
    responses[name]?.apifox?.originalKey === `page:${page}:${name}`;
  if (page === 'SystemRole' && ['readback', 'write'].includes(scenario.id)) {
    const source = scenario.id === 'readback' ? 'list' : 'unassigned';
    if (!mapped(source) && !mapped('menus')) return run;
    assert.ok(mapped(source) && mapped('menus'), 'Incomplete role projection');
    return projectedRole;
  }
  if (
    page === 'SystemDept' &&
    ['append', 'create'].includes(scenario.id) &&
    mapped('list')
  ) {
    assert.ok(mapped('save'), 'Incomplete department projection');
    const { save, list } = responses;
    const endpoint = snapshot.endpoints.find(
      (e) => e.id === save.apifox.apiDetailId,
    );
    const ref = endpoint.requestBody.jsonSchema.$ref;
    const schema = snapshot.schemas.find(
      (s) => `#/definitions/${s.id}` === ref,
    );
    const fields = schema.jsonSchema.properties;
    assert.equal(fields.parentId.type, 'string');
    assert.ok(!Object.hasOwn(fields, 'pid'));
    const [parent] = list.body.data;
    assert.equal(typeof parent.id, 'string');
    assert.equal(parent.name, '研发中心');
    for (const item of [save, responses.reject].filter(Boolean)) {
      const { pid, ...request } = item.request;
      assert.equal(parent.id, String(pid));
      item.request = { ...request, parentId: parent.id };
    }
    return async (ctx) => {
      const observe = (request) => {
        const url = new URL(request.url());
        if (
          request.method() !== save.method ||
          url.origin !== ctx.origin ||
          url.pathname !== save.path
        )
          return;
        const body = request.postDataJSON();
        ctx.measure(
          'department-parentId-present',
          Object.hasOwn(body ?? {}, 'parentId'),
        );
        ctx.measure(
          'department-parentId-matches',
          body?.parentId === parent.id,
        );
        ctx.measure('department-pid-matches', body?.pid === parent.id);
      };
      ctx.page.on('request', observe);
      try {
        return await run(ctx);
      } finally {
        ctx.page.off('request', observe);
      }
    };
  }
  return run;
}

async function projectedRole(ctx) {
  const { calls, capture, step, expect, scenario, readFixture } = ctx;
  const { dialog, ready, list, action, reject } = controls(ctx);
  await ready();
  await list(false);
  const box = (title) =>
    dialog
      .getByRole('treeitem')
      .filter({ hasText: title })
      .getByRole('checkbox');
  await step(scenario.resolvedDefect.subject, async () => {
    const read = scenario.id === 'readback';
    const [role] = readFixture(read ? 'list' : 'unassigned').items;
    expect(role.id).toBe(21);
    expect(role.name).toBe('巡检专员');
    expect(role.permissions).toEqual(read ? [11] : []);
    await action(/修\s*改/).click();
    await expect(dialog.getByRole('textbox', { name: '角色名称' })).toHaveValue(
      role.name,
    );
    await expect
      .poll(() => calls.filter((call) => call.id === 'menus').length)
      .toBe(2);
    await expect(dialog.locator('.ant-spin-spinning')).toHaveCount(0);
    const menus = readFixture('menus').flatMap((menu) => menu.children ?? []);
    expect(menus.find((menu) => menu.meta.title === '设备查询')?.id).toBe(11);
    expect(menus.find((menu) => menu.meta.title === '设备导出')?.id).toBe(12);
    const query = box('设备查询');
    const grant = box('设备导出');
    await expect(query).toBeVisible();
    await expect(box('设备审核')).not.toBeChecked();
    await expect(grant).not.toBeChecked();
    if (read) {
      await expect(query).toBeChecked();
      await expect(query).toHaveAttribute('aria-checked', 'true');
      await capture('readback', dialog);
    } else {
      await expect(query).not.toBeChecked();
      await grant.click();
      await expect(grant).toBeChecked();
      await reject();
      await expect(grant).toBeChecked();
      const parent = box('设备中心');
      await expect(parent.locator('svg.lucide-minus')).toBeVisible();
      ctx.measure(
        'parent-aria-mixed',
        (await parent.getAttribute('aria-checked')) === 'mixed',
      );
      await expect(query).not.toBeChecked();
      await capture('write', dialog);
      const rejected = calls.find((call) => call.id === 'selectionError');
      expect(rejected.body.permissions).toEqual([12]);
    }
  });
}
