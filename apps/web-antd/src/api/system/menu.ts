import type { Recordable } from '@vben/types';

import { requestClient } from '#/api/request';

export namespace SystemMenuApi {
  /** 徽标颜色集合 */
  export const BadgeVariants = [
    'default',
    'destructive',
    'primary',
    'success',
    'warning',
  ] as const;
  /** 徽标类型集合 */
  export const BadgeTypes = ['dot', 'normal'] as const;
  /** 菜单类型集合 */
  export const MenuTypes = [
    'catalog',
    'menu',
    'embedded',
    'link',
    'button',
  ] as const;
  /** 写入只使用 MenuReq 声明的字段，根节点可以不选择父级。 */
  export interface MenuReq {
    authCode: string;
    component?: string;
    meta: NonNullable<SystemMenu['meta']> & { title: string };
    name: string;
    path: string;
    pid?: number | string;
    redirect?: string;
    status?: 0 | 1;
    type: (typeof MenuTypes)[number];
  }

  /** 系统菜单 */
  export interface SystemMenu {
    [key: string]: any;
    /** 后端权限标识 */
    authCode: string;
    /** 子级 */
    children?: null | SystemMenu[];
    /** 组件 */
    component?: string;
    /** 菜单ID */
    id: number | string;
    /** 菜单元数据 */
    meta?: {
      /** 激活时显示的图标 */
      activeIcon?: string;
      /** 作为路由时，需要激活的菜单的Path */
      activePath?: string;
      /** 固定在标签栏 */
      affixTab?: boolean;
      /** 在标签栏固定的顺序 */
      affixTabOrder?: number;
      /** 徽标内容(当徽标类型为normal时有效) */
      badge?: string;
      /** 徽标类型 */
      badgeType?: (typeof BadgeTypes)[number];
      /** 徽标颜色 */
      badgeVariants?: (typeof BadgeVariants)[number];
      /** 在菜单中隐藏下级 */
      hideChildrenInMenu?: boolean;
      /** 在面包屑中隐藏 */
      hideInBreadcrumb?: boolean;
      /** 在菜单中隐藏 */
      hideInMenu?: boolean;
      /** 在标签栏中隐藏 */
      hideInTab?: boolean;
      /** 菜单图标 */
      icon?: string;
      /** 内嵌Iframe的URL */
      iframeSrc?: string;
      /** 是否缓存页面 */
      keepAlive?: boolean;
      /** 外链页面的URL */
      link?: string;
      /** 同一个路由最大打开的标签数 */
      maxNumOfOpenTab?: number;
      /** 无需基础布局 */
      noBasicLayout?: boolean;
      /** 是否在新窗口打开 */
      openInNewWindow?: boolean;
      /** 菜单排序 */
      order?: number;
      /** 额外的路由参数 */
      query?: Recordable<any>;
      /** 菜单标题 */
      title?: string;
    };
    /** 菜单名称 */
    name: string;
    /** 路由路径 */
    path: string;
    /** 父级ID */
    pid: number | string;
    status?: 0 | 1;
    /** 重定向 */
    redirect?: null | string;
    /** 菜单类型 */
    type: (typeof MenuTypes)[number];
  }
}

/**
 * 获取菜单数据列表
 */
async function getMenuList(options?: { suppressGlobalError?: boolean }) {
  return requestClient.get<Array<SystemMenuApi.SystemMenu>>(
    '/system/menu/list',
    { suppressGlobalError: options?.suppressGlobalError },
  );
}

async function isMenuNameExists(
  name: string,
  id?: SystemMenuApi.SystemMenu['id'],
) {
  return requestClient.get<boolean>('/system/menu/name-exists', {
    params: { id, name },
  });
}

async function isMenuPathExists(
  path: string,
  id?: SystemMenuApi.SystemMenu['id'],
) {
  return requestClient.get<boolean>('/system/menu/path-exists', {
    params: { id, path },
  });
}

// MenuResp uses numeric IDs. MenuReq uses a string and represents the root as '0'.
function menuRequest(data: SystemMenuApi.MenuReq) {
  const { authCode, component, meta, name, path, pid, redirect, status, type } =
    data;
  return {
    authCode,
    component,
    meta,
    name,
    path,
    pid: String(pid ?? '0') || '0',
    redirect,
    status,
    type,
  };
}

/**
 * 创建菜单
 * @param data 菜单数据
 */
async function createMenu(data: SystemMenuApi.MenuReq) {
  return requestClient.post('/system/menu', menuRequest(data));
}

/**
 * 更新菜单
 *
 * @param id 菜单 ID
 * @param data 菜单数据
 */
async function updateMenu(
  id: SystemMenuApi.SystemMenu['id'],
  data: SystemMenuApi.MenuReq,
) {
  return requestClient.put(`/system/menu/${id}`, menuRequest(data));
}

/**
 * 删除菜单
 * @param id 菜单 ID
 */
async function deleteMenu(id: SystemMenuApi.SystemMenu['id']) {
  return requestClient.delete(`/system/menu/${id}`);
}

export {
  createMenu,
  deleteMenu,
  getMenuList,
  isMenuNameExists,
  isMenuPathExists,
  updateMenu,
};
