import { flushPromises, mount } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import PythonPluginRegistry from './PythonPluginRegistry.vue';

const { request } = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('#/api/request', () => ({
  requestWithErrorMeta: request,
  toApiRequestErrorMeta: () => ({}),
}));
vi.mock('ant-design-vue', () => ({
  Alert: { props: ['message'], template: '<p role="alert">{{ message }}</p>' },
  Button: { props: ['loading'], template: '<button type="button"><slot /></button>' },
  Card: { props: ['title'], template: '<section><h2>{{ title }}</h2><slot name="extra" /><slot /></section>' },
  Popconfirm: {
    emits: ['confirm'],
    template: '<div><slot /><button data-testid="confirm" @click="$emit(\'confirm\')">确认</button></div>',
  },
  Skeleton: { template: '<div />' },
  Tag: { template: '<span><slot /></span>' },
}));

const plugin = {
  manifestSha256: '0'.repeat(64),
  pluginId: 'test-plugin',
  profiles: ['demo.test'],
  revision: 9,
  state: 'SELF_TESTED',
  updatedAt: '2026-12-08T12:00:00Z',
  version: '1.0.0',
  zipSha256: '1'.repeat(64),
};

const caps = { enabled: true, runtimeAvailable: false };
const capabilityPath = '/api/v1/vision/plugin-management/capabilities';
beforeEach(() => request.mockReset());

describe('Python plugin registry', () => {
  it.each([[404,'暂时无法读取'],[403,'仅站点管理员'],[503,'暂时无法读取']])('distinguishes API failure %i from an empty list', async (httpStatus, message) => {
    request.mockRejectedValueOnce({meta:{httpStatus}});
    const view = mount(PythonPluginRegistry);
    await flushPromises();
    expect(view.get('[role=alert]').text()).toContain(message);
    expect(view.text()).not.toContain('尚无已登记版本');
    expect(view.find('input[type=file]').exists()).toBe(false);
  });

  it('does not request versions or show imports when the real capability is disabled', async () => {
    request.mockResolvedValueOnce({ enabled: false, runtimeAvailable: false });
    const view = mount(PythonPluginRegistry);
    await flushPromises();
    expect(view.get('[role=alert]').text()).toBe('Python 插件管理未开启');
    expect(view.text()).not.toContain('导入 ZIP');
    expect(request.mock.calls).toEqual([[capabilityPath, { method: 'GET', responseReturn: 'body' }]]);
  });

  it('does not interpret a real HTTP-200/Ajax-500 envelope as a disabled feature', async () => {
    request.mockResolvedValueOnce({ code: 500, msg: 'No static resource' });
    const view = mount(PythonPluginRegistry);
    await flushPromises();
    expect(view.get('[role=alert]').text()).toBe('暂时无法读取 Python 插件');
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('shows true version status, disables missing upload integration and only transitions after confirmation', async () => {
    request.mockResolvedValueOnce(caps).mockResolvedValueOnce([plugin]).mockResolvedValueOnce(plugin)
      .mockResolvedValueOnce({ ...plugin, revision:10, state:'APPROVED' });
    const view = mount(PythonPluginRegistry);
    await flushPromises();
    const importButton = view.findAll('button').find((button) => button.text() === '导入 ZIP');
    expect(importButton?.attributes()).toHaveProperty('disabled');
    expect(view.text()).toContain('已通过自检');
    await view.get('.version-toggle').trigger('click');
    await flushPromises();
    expect(view.text()).toContain('demo.test');
    expect(view.text()).toContain('未提供报告明细');
    expect(request).toHaveBeenCalledTimes(3);
    await view.get('[data-testid=confirm]').trigger('click');
    await flushPromises();
    expect(request).toHaveBeenLastCalledWith(
      '/api/v1/vision/plugin-versions/test-plugin/1.0.0/approve',
      {method:'POST',data:{expectedRevision:9}},
    );
    expect(view.get('[role=status]').text()).toContain('已审批');
  });

  it('shows a stale conflict without inventing a successful state', async () => {
    request.mockResolvedValueOnce(caps).mockResolvedValueOnce([plugin]).mockResolvedValueOnce(plugin)
      .mockRejectedValueOnce({meta:{httpStatus:409}});
    const view = mount(PythonPluginRegistry);
    await flushPromises();
    await view.get('.version-toggle').trigger('click');
    await flushPromises();
    await view.get('[data-testid=confirm]').trigger('click');
    await flushPromises();
    expect(view.get('[role=alert]').text()).toContain('版本状态已变化');
    expect(view.find('[role=status]').exists()).toBe(false);
    await view.get('[data-testid=confirm]').trigger('click');
    expect(request).toHaveBeenCalledTimes(4);
  });
});
