import type {
  ComponentRecordType,
  GenerateMenuAndRoutesOptions,
} from '@vben/types';

import { generateAccessible } from '@vben/access';
import { preferences } from '@vben/preferences';

import { message } from 'ant-design-vue';

import { getUserPermissionMenusApi } from '#/api';
import { currentSession } from '#/api/session';
import { BasicLayout, IFrameView } from '#/layouts';
import { $t } from '#/locales';

const forbiddenComponent = () => import('#/views/_core/fallback/forbidden.vue');

async function generateAccess(options: GenerateMenuAndRoutesOptions) {
  const session = currentSession();
  const pageMap: ComponentRecordType = import.meta.glob('../views/**/*.vue');

  // The built-in administrator menu uses /about/index.
  pageMap['/about/index.vue'] = () => import('#/views/_core/about/index.vue');

  const layoutMap: ComponentRecordType = {
    BasicLayout,
    IFrameView,
  };

  return await generateAccessible(preferences.app.accessMode, {
    ...options,
    fetchMenuListAsync: async () => {
      message.loading({
        content: `${$t('common.loadingMenu')}...`,
        duration: 1.5,
      });

      try {
        const result = await getUserPermissionMenusApi();
        return currentSession() === session ? result : [];
      } catch (error) {
        console.error('❌ 菜单获取失败', error);
        throw error;
      }
    },
    // 可以指定没有权限跳转403页面
    forbiddenComponent,
    // 如果 route.meta.menuVisibleWithForbidden = true
    layoutMap,
    pageMap,
  });
}

export { generateAccess };
