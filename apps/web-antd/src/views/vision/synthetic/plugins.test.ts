import { flushPromises, mount } from '@vue/test-utils';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import Plugins from './plugins.vue';

const { request, status } = vi.hoisted(() => ({
  request: vi.fn(),
  status: vi.fn(),
}));

vi.mock('#/api/request', () => ({
  requestWithErrorMeta: request,
  toApiRequestErrorMeta: () => ({}),
}));
vi.mock('#/locales', () => ({ $t: (key: string) => key }));
vi.mock('./workspace', () => ({ search: { status }, time: vi.fn() }));
vi.mock('@vben/common-ui', () => ({
  Page: { template: '<div><slot/></div>' },
}));
vi.mock('ant-design-vue', () => {
  const wrapper = { template: '<div><slot/></div>' };
  return {
    Alert: { props: ['message'], template: '<p>{{ message }}</p>' },
    Button: { template: '<button><slot/></button>' },
    Card: { template: '<section><slot name="extra"/><slot/></section>' },
    Descriptions: { ...wrapper, Item: wrapper },
    Empty: wrapper,
    Popconfirm: wrapper,
    Skeleton: wrapper,
    Space: wrapper,
    Switch: { template: '<button role="switch"/>' },
    Tag: wrapper,
  };
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  status.mockResolvedValue({ cameras: [], events: [], ready: true });
});
afterEach(() => {
  vi.resetAllMocks();
  vi.useRealTimers();
});

const managementOff = { enabled: false, runtimeAvailable: false };

describe('synthetic demo discovery', () => {
  it('does not poll a disabled demo, even with the registry enabled', async () => {
    request
      .mockResolvedValueOnce({
        ...managementOff,
        enabled: true,
        syntheticVisionEnabled: false,
      })
      .mockResolvedValueOnce([]);
    const view = mount(Plugins);
    try {
      await flushPromises();
      await vi.advanceTimersByTimeAsync(7500);
      expect(request).toHaveBeenCalledTimes(2);
      expect(status).not.toHaveBeenCalled();
      expect(view.text()).toContain('vision.plugins.demoDisabled');
      expect(view.find('[role=switch]').exists()).toBe(false);
    } finally {
      view.unmount();
    }
  });

  it.each([{ syntheticVisionEnabled: true }, {}])(
    'polls independently of Python management for %j and stops on unmount',
    async (demo) => {
      request.mockResolvedValueOnce({ ...managementOff, ...demo });
      status.mockRejectedValueOnce(new Error('offline'));
      const view = mount(Plugins);
      try {
        expect(status).not.toHaveBeenCalled();
        await flushPromises();
        expect(view.text()).toContain('vision.plugins.demoDisconnected');
        await vi.advanceTimersByTimeAsync(2500);
        expect(status).toHaveBeenCalledTimes(2);
        expect(view.text()).not.toContain('vision.plugins.demoDisconnected');
      } finally {
        view.unmount();
      }
      await vi.advanceTimersByTimeAsync(5000);
      expect(status).toHaveBeenCalledTimes(2);
    },
  );

  it.each([403, 503])(
    'does not infer disabled or poll after discovery fails with %i',
    async (httpStatus) => {
      request.mockRejectedValueOnce({ meta: { httpStatus } });
      const view = mount(Plugins);
      try {
        await flushPromises();
        expect(view.text()).toContain(
          httpStatus === 403 ? '仅站点管理员' : '暂时无法读取',
        );
        expect(view.text()).not.toContain('vision.plugins.demoDisabled');
        expect(status).not.toHaveBeenCalled();
      } finally {
        view.unmount();
      }
    },
  );

  it('stops polling after a capability refresh reports the demo disabled', async () => {
    request
      .mockResolvedValueOnce({ ...managementOff, syntheticVisionEnabled: true })
      .mockResolvedValueOnce({
        ...managementOff,
        syntheticVisionEnabled: false,
      });
    const view = mount(Plugins);
    try {
      await flushPromises();
      expect(status).toHaveBeenCalledTimes(1);
      await view
        .get('[data-testid=python-plugin-registry] button')
        .trigger('click');
      await flushPromises();
      await vi.advanceTimersByTimeAsync(5000);
      expect(status).toHaveBeenCalledTimes(1);
      expect(view.text()).toContain('vision.plugins.demoDisabled');
    } finally {
      view.unmount();
    }
  });

  it('rechecks management on return from business settings without polling a stale demo', async () => {
    request
      .mockResolvedValueOnce({ ...managementOff, syntheticVisionEnabled: true })
      .mockResolvedValueOnce({
        ...managementOff,
        enabled: true,
        syntheticVisionEnabled: false,
      })
      .mockResolvedValueOnce([]);
    const view = mount({
      components: { Plugins },
      data: () => ({ visible: true }),
      template: '<KeepAlive><Plugins v-if="visible" /></KeepAlive>',
    });
    try {
      await flushPromises();
      expect(view.text()).toContain('Python 插件管理未开启');
      await view.setData({ visible: false });
      await vi.advanceTimersByTimeAsync(5000);
      await view.setData({ visible: true });
      await flushPromises();
      expect(request).toHaveBeenCalledTimes(3);
      expect(view.text()).toContain('尚无已登记版本');
      expect(status).toHaveBeenCalledTimes(1);
    } finally {
      view.unmount();
    }
  });
});
