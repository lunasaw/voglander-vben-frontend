import type { SystemMenuApi } from '../system/menu';
import type { SystemUserApi } from '../system/user';

import { beforeEach, describe, expect, expectTypeOf, it, vi } from 'vitest';

import { createMenu, updateMenu } from '../system/menu';
import { updateUser } from '../system/user';

const { requestClient } = vi.hoisted(() => ({
  requestClient: { post: vi.fn(), put: vi.fn() },
}));

vi.mock('#/api/request', () => ({ requestClient }));

beforeEach(() => {
  vi.clearAllMocks();
});

describe('管理表单写入参数', () => {
  it('用户更新时以当前路径 ID 覆盖旧草稿中的 ID，不改写草稿', async () => {
    const values = { id: 7, roleIds: [3], status: 1 as const };
    await updateUser(8, values);
    expect(requestClient.put).toHaveBeenCalledWith('/user/8', {
      ...values,
      id: 8,
    });
    expect(values.id).toBe(7);
  });

  const menu = {
    name: 'DemoZone',
    type: 'catalog',
    authCode: 'QA:DemoZone',
    path: '/demo-zone',
    meta: { title: '演示目录' },
  } as const;

  it.each([undefined, '', 0, '0'])(
    '创建顶层菜单时将 %s 规范为字符串 0',
    async (pid) => {
      await createMenu({ ...menu, pid });
      expect(requestClient.post).toHaveBeenCalledWith('/system/menu', {
        ...menu,
        pid: '0',
      });
    },
  );

  it('更新子菜单保留父节点并将数字 ID 序列化为字符串', async () => {
    const draft = { ...menu, pid: 10 };
    await updateMenu(11, draft);
    expect(requestClient.put).toHaveBeenCalledWith('/system/menu/11', {
      ...menu,
      pid: '10',
    });
    expect(draft.pid).toBe(10);
  });

  it('区分登录角色名、用户详情角色对象和菜单数字 ID', () => {
    expectTypeOf<SystemUserApi.UserInfo['roles']>().toEqualTypeOf<
      string[] | undefined
    >();
    expectTypeOf<
      NonNullable<SystemUserApi.UserVO['roles']>[number]['name']
    >().toBeString();
    expectTypeOf<number>().toMatchTypeOf<SystemMenuApi.SystemMenu['id']>();
  });
});
