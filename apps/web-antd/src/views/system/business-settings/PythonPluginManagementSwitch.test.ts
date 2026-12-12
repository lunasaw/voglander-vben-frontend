import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';

import PythonPluginManagementSwitch from './PythonPluginManagementSwitch.vue';

const { get, put } = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn() }));
vi.mock('#/api/request', () => ({ requestClient: { get, put } }));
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
  key: 'pythonPluginManagementEnabled', type: 'BOOLEAN', value, version,
});

afterEach(() => vi.resetAllMocks());

describe('Python plugin administration setting', () => {
  it('saves with the observed version and verifies through a fresh read', async () => {
    get.mockResolvedValueOnce({ items: [item(false, 1)] })
      .mockResolvedValueOnce({ items: [item(true, 2)] });
    put.mockResolvedValueOnce(item(true, 2));
    const page = mount(PythonPluginManagementSwitch);
    try {
      await flushPromises();
      expect(page.text()).toContain('已关闭');
      await page.get('[data-testid="python-plugin-management-toggle"]').trigger('click');
      await flushPromises();
      expect(put).toHaveBeenCalledWith('/business-settings/runtime/pythonPluginManagementEnabled',
        { value: true, expectedVersion: 1 }, { suppressGlobalError: true });
      expect(get).toHaveBeenCalledTimes(2);
      expect(page.text()).toContain('Python 插件管理已开启');
    } finally {
      page.unmount();
    }
  });

  it('does not offer a write when the server has no switch or denies access', async () => {
    get.mockResolvedValueOnce({ items: [] })
      .mockRejectedValueOnce({ response: { status: 403 } });
    const old = mount(PythonPluginManagementSwitch);
    const denied = mount(PythonPluginManagementSwitch);
    try {
      await flushPromises();
      expect(old.text()).toContain('尚不支持网页开关');
      expect(denied.text()).toContain('仅站点管理员可设置');
      expect(old.find('[data-testid="python-plugin-management-toggle"]').exists()).toBe(false);
      expect(denied.find('[data-testid="python-plugin-management-toggle"]').exists()).toBe(false);
      expect(put).not.toHaveBeenCalled();
    } finally {
      old.unmount();
      denied.unmount();
    }
  });

  it('does not auto-retry a conflicted change or report it as saved', async () => {
    get.mockResolvedValueOnce({ items: [item(true, 7)] });
    put.mockRejectedValueOnce({ response: { status: 409 } });
    const page = mount(PythonPluginManagementSwitch);
    try {
      await flushPromises();
      await page.get('[data-testid="python-plugin-management-toggle"]').trigger('click');
      await flushPromises();
      expect(page.text()).toContain('状态已变化');
      expect(page.find('[data-testid="python-plugin-management-toggle"]').exists()).toBe(false);
      expect(put).toHaveBeenCalledTimes(1);
    } finally {
      page.unmount();
    }
  });
});
