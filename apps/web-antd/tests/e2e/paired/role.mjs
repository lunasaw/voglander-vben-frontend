import assert from 'node:assert/strict';

import { controls } from '../pages/settings/helper.mjs';

export const flow = import.meta.filename;
const api = '/api/system/role';

export function register({ add, from, original }) {
  const role = (name, ...args) => from(`pair:role:${name}`, ...args);
  const lists = {};
  for (const id of [
    'empty',
    'list',
    'disabled',
    'renamed',
    'added',
    'replaced',
    'cleared',
    'emptyRenamed',
    'missingGrants',
  ]) {
    const row = role(id, 'GET', `${api}/list`);
    row.query = { ...original.contract.responses.list.query, pageNum: '1' };
    assert.ok(!Object.hasOwn(row.body.data, 'total'));
    assert.equal(row.body.data.items.length, id === 'empty' ? 0 : 1);
    lists[id] = row;
  }
  const record = (id) => lists[id].body.data.items[0];
  assert.deepEqual(record('cleared').permissions, []);
  assert.deepEqual(record('emptyRenamed').permissions, []);
  assert.notEqual(record('cleared').name, record('emptyRenamed').name);
  assert.ok(record('renamed').permissions.length > 0);
  const member = `${api}/${record('list').id}`;
  const responses = {
    ...lists,
    menus: role('menus', 'GET', '/api/system/menu/list'),
    menuError: role('menuError', 'GET', '/api/system/menu/list', 503, 503),
    updated: role('updated', 'PUT', member),
    created: role('created', 'POST', api),
    deleted: role('deleted', 'DELETE', member),
    forbidden: role('forbidden', 'PUT', member, 403, 403),
  };
  function scenario(id, title, before, after, sequence, steps, snapshots) {
    const target = record(after);
    assert.ok(
      Number.isSafeInteger(target.id) && target.id === record('list').id,
    );
    const names = [before, ...sequence];
    add(
      {
        id,
        title,
        before,
        after,
        target,
        steps,
        snapshots,
        responses: names,
        ...(['role-menu-error', 'role-missing'].includes(id) && {
          scope: 'tolerance',
        }),
      },
      'readback',
      Object.fromEntries(names.map((name) => [name, responses[name]])),
    );
  }
  for (const [id, title, before, after] of [
    ['role-rename', '仅修改名称，保留原授权', 'list', 'renamed'],
    ['role-add', '保留查询并增加导出', 'renamed', 'added'],
    ['role-remove', '仅移除查询并保留导出', 'added', 'replaced'],
    ['role-replace', '撤销查询并换成导出', 'renamed', 'replaced'],
    ['role-clear', '明确清空最后一项授权', 'replaced', 'cleared'],
    [
      'role-empty-rename',
      '清空授权后再次改名，原权限仍为空数组',
      'cleared',
      'emptyRenamed',
    ],
    ['role-forbidden', '无权写入时保留草稿并重试', 'list', 'added'],
    ['role-menu-error', '菜单读取失败后改名仍保留权限', 'list', 'renamed'],
    ['role-restore', '恢复启用，保留授权和备注', 'disabled', 'list'],
    ['role-disable', '仅切换状态，保留授权和备注', 'list', 'disabled'],
  ]) {
    const menu = id === 'role-menu-error' ? 'menuError' : 'menus';
    const denied = id === 'role-forbidden';
    const toggle = ['role-disable', 'role-restore'].includes(id);
    scenario(
      id,
      title,
      before,
      after,
      [
        ...(toggle ? [] : [menu, menu]),
        ...(denied ? ['forbidden'] : []),
        'updated',
        after,
        'menus',
        'menus',
      ],
      [
        '无 total 的列表展示数字角色 ID 与原有授权',
        title,
        '核对写入字段和重新查询后抽屉的实际勾选',
      ],
      [
        ...(denied ? ['draft'] : []),
        ...(menu === 'menuError' ? ['unavailable'] : []),
        'reopened',
      ],
    );
  }
  scenario(
    'role-missing',
    '权限字段缺失时禁止改写',
    'missingGrants',
    'list',
    [],
    ['缺失权限时禁止打开编辑抽屉', '切换状态同样受阻且不发写请求'],
    ['blocked'],
  );
  scenario(
    'role-lifecycle',
    '从空列表新增角色，回读后删除',
    'empty',
    'list',
    ['menus', 'menus', 'created', 'list', 'menus', 'menus', 'deleted', 'empty'],
    [
      '在空列表新建角色并选择查询权限',
      '回读数字权限并重新打开抽屉',
      '确认删除后再次读取空列表',
    ],
    ['created', 'empty'],
  );
}

export async function run(ctx) {
  const { scenario: s, step, page, calls, expect, readFixture, capture } = ctx;
  const { ready, rows, dialog, action, grid, confirm, writes, button } =
    controls(ctx);
  const edit = action(/修\s*改/);
  const toggle = grid.getByRole('switch').first();
  const name = dialog.getByRole('textbox', { name: '角色名称' });
  const grant = (title) =>
    dialog
      .getByRole('treeitem')
      .filter({ hasText: title })
      .getByRole('checkbox');
  const submitted = (id) => calls.find((c) => c.id === id)?.body;
  const checkWrite = (id) => {
    const data = submitted(id);
    expect(Object.keys(data).toSorted()).toEqual([
      'name',
      'permissions',
      'remark',
      'status',
    ]);
    for (const key of Object.keys(data))
      expect(data[key]).toEqual(s.target[key]);
    expect(data.permissions.every(Number.isSafeInteger)).toBe(true);
  };
  async function checkGrants(record) {
    await expect(name).toHaveValue(record.name);
    await expect(dialog.locator('textarea')).toHaveValue(record.remark);
    await expect(
      dialog.getByRole('radio', { name: record.status ? '启用' : '禁用' }),
    ).toBeChecked();
    await expect(grant('设备查询')).toBeVisible();
    const children = readFixture('menus').flatMap((row) => row.children ?? []);
    expect(children.map((c) => c.meta.title)).toEqual([
      '设备查询',
      '设备导出',
      '设备审核',
    ]);
    expect(record.permissions.every(Number.isSafeInteger)).toBe(true);
    for (const child of children) {
      expect(Number.isSafeInteger(child.id)).toBe(true);
      await expect(grant(child.meta.title)).toBeChecked({
        checked: record.permissions.includes(child.id),
      });
    }
  }
  async function open(record) {
    await expect(rows.first()).toContainText(record.name);
    await expect(rows.first()).toContainText(String(record.id));
    await edit.click();
    await checkGrants(record);
  }
  async function readback(id, shot) {
    await expect(dialog).toBeHidden();
    await expect.poll(() => calls.at(-1)?.id).toBe(s.after);
    checkWrite(id);
    const { items } = readFixture(s.after);
    expect(items).toEqual([s.target]);
    await open(items[0]);
    await expect(page.locator('.ant-message-notice').first()).toBeHidden();
    await capture(shot, dialog);
  }
  await ready();
  await expect.poll(() => calls[0]?.id).toBe(s.before);
  const before = readFixture(s.before).items[0];
  if (s.id === 'role-missing') {
    const error = page.getByText('未能读取原有权限，请刷新角色列表后重试。', {
      exact: true,
    });
    await step(s.steps[0], async () => {
      expect(Object.hasOwn(before, 'permissions')).toBe(false);
      await edit.click();
      await expect(error).toBeVisible();
      await expect(dialog).toBeHidden();
      await capture('blocked', error);
      await expect(error).toBeHidden();
    });
    await step(s.steps[1], async () => {
      await toggle.click();
      await expect(error).toBeVisible();
      await expect(toggle).toBeChecked();
      expect(writes()).toEqual([]);
    });
  } else if (s.id === 'role-lifecycle') {
    await step(s.steps[0], async () => {
      await expect(rows).toHaveCount(0);
      await button(page, /新增角色/).click();
      await name.fill(s.target.name);
      await dialog.locator('textarea').fill(s.target.remark);
      await grant('设备查询').click();
      await checkGrants(s.target);
      await confirm();
    });
    await step(s.steps[1], async () => {
      await readback('created', 'created');
      await button(dialog, /取\s*消/).click();
      await expect(dialog).toBeHidden();
    });
    await step(s.steps[2], async () => {
      await action(/删\s*除/).click();
      const popup = page.locator('.ant-popconfirm:visible');
      await expect(popup).toContainText(s.target.name);
      await button(popup, /确\s*(认|定)/).click();
      await expect(rows).toHaveCount(0);
      await expect(page.locator('.ant-message-notice').first()).toBeHidden();
      expect(writes()).toEqual(['created', 'deleted']);
      await capture('empty', grid);
    });
  } else {
    await step(s.steps[0], async () => {
      expect(before.id).toBe(s.target.id);
      await expect(rows).toHaveCount(1);
      await expect(rows.first()).toContainText(before.name);
      if (['role-disable', 'role-restore'].includes(s.id)) {
        expect(before.status).not.toBe(s.target.status);
        expect(before.permissions).toEqual(s.target.permissions);
        await expect(toggle).toBeChecked({ checked: Boolean(before.status) });
      } else if (s.id === 'role-menu-error') {
        await edit.click();
        await expect(name).toHaveValue(before.name);
        await expect(page.locator('.ant-message-error').first()).toBeVisible();
        await expect(dialog.locator('.ant-spin-spinning')).toHaveCount(0);
        await expect(grant('设备查询')).toHaveCount(0);
        ctx.measure(
          'menu-error-notices',
          await page.locator('.ant-message-error').count(),
        );
        await expect(page.locator('.ant-message-notice').first()).toBeHidden();
        await capture('unavailable', dialog);
      } else await open(before);
    });
    await step(s.steps[1], async () => {
      if (['role-disable', 'role-restore'].includes(s.id)) {
        await toggle.click();
        const modal = page.locator('.ant-modal-confirm');
        await expect(modal).toContainText(s.target.status ? '启用' : '禁用');
        await button(modal, /确\s*(认|定)/).click();
        await expect(toggle).toBeChecked({ checked: Boolean(s.target.status) });
        checkWrite('updated');
        await button(page, /重\s*置/).click();
        return;
      }
      if (before.name !== s.target.name) await name.fill(s.target.name);
      if (s.id === 'role-empty-rename') {
        expect(before.permissions).toEqual([]);
        expect(s.target.permissions).toEqual([]);
        await checkGrants(s.target);
      }
      if (['role-remove', 'role-replace'].includes(s.id))
        await grant('设备查询').click();
      if (
        ['role-add', 'role-clear', 'role-forbidden', 'role-replace'].includes(
          s.id,
        )
      )
        await grant('设备导出').click();
      if (s.id === 'role-forbidden') {
        await confirm();
        await expect(page.locator('.ant-message-error').first()).toContainText(
          '没有权限',
        );
        checkWrite('forbidden');
        await checkGrants(s.target);
        await expect(name).toBeEditable();
        await expect(button(dialog, /确\s*(认|定)/)).toBeEnabled();
        await capture('draft', dialog);
      }
      await confirm();
      await expect(dialog).toBeHidden();
    });
    await step(s.steps[2], async () => {
      await readback('updated', 'reopened');
      if (s.id === 'role-forbidden')
        expect(submitted('updated')).toEqual(submitted('forbidden'));
    });
  }
  expect(calls.map((c) => c.id)).toEqual(s.responses);
}
