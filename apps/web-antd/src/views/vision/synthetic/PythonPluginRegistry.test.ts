import { createRequire } from 'node:module';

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
  Button: {
    props: ['loading'],
    template: '<button type="button"><slot /></button>',
  },
  Card: {
    props: ['title'],
    template:
      '<section><h2>{{ title }}</h2><slot name="extra" /><slot /></section>',
  },
  Popconfirm: {
    emits: ['confirm'],
    template:
      '<div><slot /><button data-testid="confirm" @click="$emit(\'confirm\')">确认</button></div>',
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
const versionsPath = '/api/v1/vision/plugin-versions';
const snapshot = createRequire(import.meta.url)(
  '../../../../tests/e2e/apifox.mjs',
).loadBundledApifox();

function response(key: string, path = capabilityPath, method = 'GET') {
  return snapshot.response(`page:VisionPlugins:${key}`, method, path).body;
}

function liveSignal(): AbortSignal {
  const signal: AbortSignal = request.mock.calls[0]?.[1].signal;
  expect(signal).toBeInstanceOf(AbortSignal);
  expect(signal.aborted).toBe(false);
  for (const [, options] of request.mock.calls) {
    expect(options.signal).toBe(signal);
  }
  return signal;
}

beforeEach(() => request.mockReset());

describe('python plugin registry', () => {
  it.each([
    [404, '暂时无法读取'],
    [403, '仅站点管理员'],
    [503, '暂时无法读取'],
  ])(
    'distinguishes API failure %i from an empty list',
    async (httpStatus, message) => {
      request.mockRejectedValueOnce({ meta: { httpStatus } });
      const view = mount(PythonPluginRegistry);
      await flushPromises();
      expect(view.get('[role=alert]').text()).toContain(message);
      expect(view.text()).not.toContain('尚无已登记版本');
      expect(view.find('input[type=file]').exists()).toBe(false);
    },
  );

  it('does not request versions or show imports when the real capability is disabled', async () => {
    request.mockResolvedValueOnce({ enabled: false, runtimeAvailable: false });
    const view = mount(PythonPluginRegistry);
    await flushPromises();
    expect(view.get('[role=alert]').text()).toBe('Python 插件管理未开启');
    expect(view.text()).not.toContain('导入 ZIP');
    const signal = liveSignal();
    expect(request.mock.calls).toStrictEqual([
      [capabilityPath, { method: 'GET', responseReturn: 'body', signal }],
    ]);
    view.unmount();
    expect(signal.aborted).toBe(true);
  });

  it('aborts discovery and ignores a late enabled response after a new registry has opened', async () => {
    const pending = Promise.withResolvers<unknown>();
    request
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce(response('off'));
    const previous = mount(PythonPluginRegistry);
    const oldSignal = liveSignal();
    previous.unmount();
    expect(oldSignal.aborted).toBe(true);

    const current = mount(PythonPluginRegistry);
    await flushPromises();
    const signal: AbortSignal = request.mock.calls[1]?.[1].signal;
    expect(signal).toBeInstanceOf(AbortSignal);
    expect(signal).not.toBe(oldSignal);
    expect(signal.aborted).toBe(false);
    pending.resolve(response('cap'));
    await flushPromises();
    expect(request.mock.calls).toStrictEqual([
      [
        capabilityPath,
        { method: 'GET', responseReturn: 'body', signal: oldSignal },
      ],
      [capabilityPath, { method: 'GET', responseReturn: 'body', signal }],
    ]);
    expect(current.get('[role=alert]').text()).toBe('Python 插件管理未开启');
    current.unmount();
    expect(signal.aborted).toBe(true);
  });

  it('does not interpret a real HTTP-200/Ajax-500 envelope as a disabled feature', async () => {
    request.mockResolvedValueOnce({ code: 500, msg: 'No static resource' });
    const view = mount(PythonPluginRegistry);
    await flushPromises();
    expect(view.get('[role=alert]').text()).toBe('暂时无法读取 Python 插件');
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('shows true version status, disables missing upload integration and only transitions after confirmation', async () => {
    request
      .mockResolvedValueOnce(caps)
      .mockResolvedValueOnce([plugin])
      .mockResolvedValueOnce(plugin)
      .mockResolvedValueOnce({ ...plugin, revision: 10, state: 'APPROVED' });
    const view = mount(PythonPluginRegistry);
    await flushPromises();
    const importButton = view
      .findAll('button')
      .find((button) => button.text() === '导入 ZIP');
    expect(importButton?.attributes()).toHaveProperty('disabled');
    expect(view.text()).toContain('已通过自检');
    await view.get('.version-toggle').trigger('click');
    await flushPromises();
    expect(view.text()).toContain('demo.test');
    expect(view.text()).toContain('未提供报告明细');
    expect(request).toHaveBeenCalledTimes(3);
    await view.get('[data-testid=confirm]').trigger('click');
    await flushPromises();
    const signal = liveSignal();
    const path = `${versionsPath}/test-plugin/1.0.0`;
    expect(request.mock.calls).toStrictEqual([
      [capabilityPath, { method: 'GET', responseReturn: 'body', signal }],
      [versionsPath, { method: 'GET', signal }],
      [path, { method: 'GET', signal }],
      [
        `${path}/approve`,
        {
          method: 'POST',
          data: { expectedRevision: 9 },
          replayAfterRefresh: false,
          signal,
        },
      ],
    ]);
    expect(view.emitted('writing')).toStrictEqual([[true], [false]]);
    expect(view.get('[role=status]').text()).toContain('已审批');
    view.unmount();
    expect(signal.aborted).toBe(true);
  });

  it('aborts a pending transition on unmount and does not replay it on late success', async () => {
    const path = `${versionsPath}/demo-zone/1.0`;
    const pending = Promise.withResolvers<unknown>();
    request
      .mockResolvedValueOnce(response('cap'))
      .mockResolvedValueOnce(response('list', versionsPath).data)
      .mockResolvedValueOnce(response('detail', path).data)
      .mockReturnValueOnce(pending.promise);
    const onWriting = vi.fn();
    const view = mount(PythonPluginRegistry, { props: { onWriting } });
    await flushPromises();
    await view.get('.version-toggle').trigger('click');
    await flushPromises();
    await view.get('[data-testid=confirm]').trigger('click');
    const signal = liveSignal();
    expect(request).toHaveBeenCalledTimes(4);
    expect(request.mock.calls[3]).toStrictEqual([
      `${path}/revoke`,
      {
        method: 'POST',
        data: { expectedRevision: 3 },
        replayAfterRefresh: false,
        signal,
      },
    ]);
    expect(onWriting.mock.calls).toStrictEqual([[true]]);
    view.unmount();
    expect(signal.aborted).toBe(true);
    pending.resolve(response('revoke', `${path}/revoke`, 'POST').data);
    await flushPromises();
    expect(onWriting.mock.calls).toStrictEqual([[true]]);
    expect(request).toHaveBeenCalledTimes(4);
  });

  it('shows a stale conflict without inventing a successful state', async () => {
    request
      .mockResolvedValueOnce(caps)
      .mockResolvedValueOnce([plugin])
      .mockResolvedValueOnce(plugin)
      .mockRejectedValueOnce({ meta: { httpStatus: 409 } });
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
