import { flushPromises, mount } from '@vue/test-utils';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { requestClient } from '#/api/request';

import PythonPluginManagementSwitch from './PythonPluginManagementSwitch.vue';

vi.mock('@vben/hooks', () => ({ useAppConfig: () => ({ apiURL: '/api' }) }));
vi.mock('@vben/locales', () => ({
  i18n: { global: { locale: { value: 'zh-CN' } } },
  $t: (s: string) => s,
}));
vi.mock('@vben/preferences', () => ({
  preferences: { app: { enableRefreshToken: true } },
}));
vi.mock('@vben/stores', () => ({
  useAccessStore: () => ({ accessToken: null }),
}));
vi.mock('#/store', () => ({ useAuthStore: vi.fn() }));
vi.mock('#/utils/node-state', () => ({ getCurrentNodeKey: vi.fn() }));
vi.mock('#/api/core', () => ({ refreshTokenApi: vi.fn() }));
vi.mock('ant-design-vue', () => ({
  Alert: { props: ['message'], template: '<div>{{ message }}</div>' },
  Button: {
    props: ['disabled'],
    template: '<button type="button" :disabled="disabled"><slot /></button>',
  },
  Space: { template: '<div><slot /></div>' },
  Tag: { template: '<span><slot /></span>' },
}));

const item = (value: boolean, version: number) => ({
  key: 'pythonPluginManagementEnabled',
  type: 'BOOLEAN',
  value,
  version,
});

// Mock the HTTP adapter only. Mocking get/put directly would hide status loss
// when the client unwraps an HTTP error into its response body.
const get = vi.fn();
const put = vi.fn();
const originalAdapter = requestClient.instance.defaults.adapter;
beforeEach(() => {
  requestClient.instance.defaults.adapter = async (config) => {
    if (config.method !== 'get' && config.method !== 'put')
      throw new Error('Unexpected HTTP method');
    const opts = {
      suppressGlobalError: Reflect.get(config, 'suppressGlobalError'),
    };
    try {
      const data =
        config.method === 'get'
          ? await get(config.url, opts)
          : await put(config.url, JSON.parse(config.data), opts);
      return {
        config,
        status: 200,
        statusText: 'OK',
        headers: {},
        data: { code: 0, data },
      };
    } catch (error) {
      throw Object.assign(new Error('HTTP failure'), {
        config,
        response: {
          config,
          status: error,
          data: { code: error, msg: 'raw failure' },
        },
      });
    }
  };
});
afterEach(() => {
  requestClient.instance.defaults.adapter = originalAdapter;
  vi.resetAllMocks();
});

describe('python plugin administration setting', () => {
  it('saves with the observed version and verifies through a fresh read', async () => {
    get
      .mockResolvedValueOnce({ items: [item(false, 1)] })
      .mockResolvedValueOnce({ items: [item(true, 2)] });
    put.mockResolvedValueOnce(item(true, 2));
    const page = mount(PythonPluginManagementSwitch);
    try {
      await flushPromises();
      expect(page.text()).toContain('已关闭');
      await page
        .get('[data-testid="python-plugin-management-toggle"]')
        .trigger('click');
      await flushPromises();
      expect(put).toHaveBeenCalledWith(
        '/business-settings/runtime/pythonPluginManagementEnabled',
        { value: true, expectedVersion: 1 },
        { suppressGlobalError: true },
      );
      expect(get).toHaveBeenCalledTimes(2);
      expect(get).toHaveBeenCalledWith('/business-settings/runtime', {
        suppressGlobalError: true,
      });
      expect(page.text()).toContain('Python 插件管理已开启');
    } finally {
      page.unmount();
    }
  });

  it('does not offer a write when the server has no switch or denies access', async () => {
    get.mockResolvedValueOnce({ items: [] }).mockRejectedValueOnce(403);
    const old = mount(PythonPluginManagementSwitch);
    const denied = mount(PythonPluginManagementSwitch);
    try {
      await flushPromises();
      expect(old.text()).toContain('尚不支持网页开关');
      expect(denied.text()).toContain('仅站点管理员可设置');
      expect(
        old.find('[data-testid="python-plugin-management-toggle"]').exists(),
      ).toBe(false);
      expect(
        denied.find('[data-testid="python-plugin-management-toggle"]').exists(),
      ).toBe(false);
      expect(put).not.toHaveBeenCalled();
    } finally {
      old.unmount();
      denied.unmount();
    }
  });

  it('does not auto-retry a conflicted change or report it as saved', async () => {
    get.mockResolvedValueOnce({ items: [item(true, 7)] });
    put.mockRejectedValueOnce(409);
    const page = mount(PythonPluginManagementSwitch);
    try {
      await flushPromises();
      await page
        .get('[data-testid="python-plugin-management-toggle"]')
        .trigger('click');
      await flushPromises();
      expect(page.text()).toContain('状态已变化');
      expect(
        page.find('[data-testid="python-plugin-management-toggle"]').exists(),
      ).toBe(false);
      expect(put).toHaveBeenCalledTimes(1);
    } finally {
      page.unmount();
    }
  });

  it.each([
    ['write', 403, '仅站点管理员可设置 Python 插件管理。'],
    ['readback', 403, '仅站点管理员可设置 Python 插件管理。'],
    ['readback', 503, '未能确认是否保存，请重新读取。'],
  ] as const)(
    'preserves %s failure status %i without reporting success',
    async (stage, status, text) => {
      get.mockResolvedValueOnce({ items: [item(false, 4)] });
      if (stage === 'write') put.mockRejectedValueOnce(status);
      else {
        put.mockResolvedValueOnce(item(true, 5));
        get.mockRejectedValueOnce(status);
      }
      const page = mount(PythonPluginManagementSwitch);
      try {
        await flushPromises();
        const toggle = '[data-testid="python-plugin-management-toggle"]';
        await page.get(toggle).trigger('click');
        await flushPromises();
        expect(page.text()).toContain(text);
        expect(page.text()).not.toContain('raw failure');
        expect(
          page.find('[data-testid="python-plugin-management-toggle"]').exists(),
        ).toBe(false);
        expect(page.find('[role="status"]').exists()).toBe(false);
        expect(put).toHaveBeenCalledTimes(1);
        expect(get).toHaveBeenCalledTimes(stage === 'write' ? 1 : 2);
      } finally {
        page.unmount();
      }
    },
  );
});
