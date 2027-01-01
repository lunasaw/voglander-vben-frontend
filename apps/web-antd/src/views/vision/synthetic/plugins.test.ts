import type { VueWrapper } from '@vue/test-utils';

import { createRequire } from 'node:module';

import { flushPromises, mount } from '@vue/test-utils';
import {
  createMemoryHistory,
  createRouter,
  isNavigationFailure,
  NavigationFailureType,
  RouterView,
} from 'vue-router';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import Plugins from './plugins.vue';

const { request, status, confirmDiscard } = vi.hoisted(() => ({
  confirmDiscard: vi.fn(),
  request: vi.fn(),
  status: vi.fn(),
}));

vi.mock('../plugin-flows/designer/PluginFlowDesigner.vue', () => ({
  default: {
    name: 'TestEditor',
    emits: ['dirty', 'busy'],
    template: '<div data-testid="editor"/>',
  },
}));
vi.mock('../plugin-flows/runtime/PluginFlowRuntime.vue', () => ({
  default: { template: '<div data-testid="runtime"/>' },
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
    Modal: { ...wrapper, confirm: confirmDiscard },
    Empty: wrapper,
    Popconfirm: wrapper,
    Skeleton: wrapper,
    Space: wrapper,
    Switch: { template: '<button role="switch"/>' },
    Tag: wrapper,
  };
});

const snapshot = createRequire(import.meta.url)(
  '../../../../tests/e2e/apifox.mjs',
).loadBundledApifox();
const capability = '/api/v1/vision/plugin-management/capabilities';
function response(key: string, path = capability) {
  return snapshot.response(key, 'GET', path);
}
const demoOn = response('page:VisionPlugins:off').body;
const olderServer = response(
  'legacy:plugin-vision-integrated-browser:management',
).body;
const demoOff = response('page:VisionPlugins:cap').body;
const versions = response(
  'page:VisionPlugins:list',
  '/api/v1/vision/plugin-versions',
).body.data;

async function select(view: VueWrapper, key: string) {
  const trigger = view.get(`#plugin-tab-${key}`);
  await trigger.trigger('click');
  await flushPromises();
  expect(trigger.attributes('aria-selected')).toBe('true');
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  status.mockResolvedValue(
    response('page:VisionPlugins:ws', '/api/v1/synthetic-vision/workspace').body
      .data,
  );
});
afterEach(() => {
  vi.resetAllMocks();
  vi.useRealTimers();
});

describe('synthetic demo discovery', () => {
  it('does not poll a disabled demo, even with the registry enabled', async () => {
    request
      .mockResolvedValueOnce(demoOff)
      .mockResolvedValueOnce(versions)
      .mockResolvedValueOnce(demoOff);
    const view = mount(Plugins);
    try {
      await flushPromises();
      expect(request).not.toHaveBeenCalled();
      await select(view, 'versions');
      expect(request).toHaveBeenCalledTimes(2);
      expect(view.text()).toContain(versions[0].pluginId);
      await select(view, 'demo');
      await vi.advanceTimersByTimeAsync(7500);
      expect(request).toHaveBeenCalledTimes(3);
      expect(request.mock.calls.map(([path]) => path)).toEqual([
        capability,
        '/api/v1/vision/plugin-versions',
        capability,
      ]);
      expect(status).not.toHaveBeenCalled();
      expect(view.text()).toContain('vision.plugins.demoDisabled');
      expect(view.find('[role=switch]').exists()).toBe(false);
    } finally {
      view.unmount();
    }
  });

  it.each([
    ['explicit', demoOn],
    ['legacy', olderServer],
  ])(
    'polls independently of Python management for %s discovery and stops on unmount',
    async (_, demo) => {
      request.mockResolvedValueOnce(demo);
      status.mockRejectedValueOnce(new Error('offline'));
      const view = mount(Plugins);
      try {
        expect(status).not.toHaveBeenCalled();
        await select(view, 'demo');
        expect(view.text()).toContain('vision.plugins.demoDisconnected');
        await vi.advanceTimersByTimeAsync(2500);
        expect(status).toHaveBeenCalledTimes(2);
        expect(view.text()).not.toContain('vision.plugins.demoDisconnected');
        expect(request).toHaveBeenCalledTimes(1);
      } finally {
        view.unmount();
      }
      await vi.advanceTimersByTimeAsync(5000);
      expect(status).toHaveBeenCalledTimes(2);
    },
  );

  it.each([401, 403, 503])(
    'does not infer disabled or poll after discovery fails with %i',
    async (code) => {
      const error = response(`page:VisionPlugins:flowCapability${code}`);
      expect(error.status).toBe(code);
      request.mockRejectedValueOnce({ meta: { httpStatus: error.status } });
      const view = mount(Plugins);
      try {
        await select(view, 'demo');
        expect(view.text()).toContain(
          code === 503 ? 'pluginFlow.demoError' : 'pluginFlow.forbidden',
        );
        expect(view.text()).not.toContain('vision.plugins.demoDisabled');
        await vi.advanceTimersByTimeAsync(5000);
        expect(status).not.toHaveBeenCalled();
      } finally {
        view.unmount();
      }
    },
  );

  it('stops polling on tab leave and rechecks the capability before resuming', async () => {
    request.mockResolvedValueOnce(demoOn).mockResolvedValueOnce(demoOff);
    const view = mount(Plugins);
    try {
      await select(view, 'demo');
      expect(status).toHaveBeenCalledTimes(1);
      await select(view, 'designer');
      await vi.advanceTimersByTimeAsync(5000);
      expect(status).toHaveBeenCalledTimes(1);
      await select(view, 'demo');
      await vi.advanceTimersByTimeAsync(5000);
      expect(status).toHaveBeenCalledTimes(1);
      expect(view.text()).toContain('vision.plugins.demoDisabled');
    } finally {
      view.unmount();
    }
  });

  it('rechecks management on return from business settings without polling a stale demo', async () => {
    request
      .mockResolvedValueOnce(demoOn)
      .mockResolvedValueOnce(demoOn)
      .mockResolvedValueOnce(demoOff)
      .mockResolvedValueOnce(demoOff)
      .mockResolvedValueOnce(
        response('page:VisionPlugins:empty', '/api/v1/vision/plugin-versions')
          .body.data,
      );
    const view = mount({
      components: { Plugins },
      data: () => ({ visible: true }),
      template: '<KeepAlive><Plugins v-if="visible" /></KeepAlive>',
    });
    try {
      await select(view, 'versions');
      expect(view.text()).toContain('Python 插件管理未开启');
      await select(view, 'demo');
      await view.setData({ visible: false });
      await vi.advanceTimersByTimeAsync(5000);
      await view.setData({ visible: true });
      await flushPromises();
      expect(request).toHaveBeenCalledTimes(3);
      expect(view.text()).toContain('vision.plugins.demoDisabled');
      await select(view, 'versions');
      expect(request).toHaveBeenCalledTimes(5);
      expect(view.text()).toContain('尚无已登记版本');
      expect(status).toHaveBeenCalledTimes(1);
    } finally {
      view.unmount();
    }
  });
});

describe('plugin page lifetime', () => {
  it('does not fetch the inventory after a late capability response when the tab has closed', async () => {
    let finish!: (value: typeof demoOff) => void;
    request.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const view = mount(Plugins);
    try {
      await select(view, 'versions');
      expect(request).toHaveBeenCalledTimes(1);
      await select(view, 'designer');
      finish(demoOff);
      await flushPromises();
      expect(request).toHaveBeenCalledTimes(1);
      expect(view.text()).not.toContain(versions[0].pluginId);
    } finally {
      view.unmount();
    }
  });

  it('clears the cached runtime when the demo capability explicitly denies the account', async () => {
    const denial = response('page:VisionPlugins:flowCapability403');
    request.mockRejectedValueOnce({ meta: { httpStatus: denial.status } });
    const view = mount(Plugins);
    try {
      await select(view, 'runtime');
      expect(view.find('[data-testid=runtime]').exists()).toBe(true);
      await select(view, 'demo');
      expect(view.text()).toContain('pluginFlow.forbidden');
      expect(view.find('[data-testid=runtime]').exists()).toBe(false);
      await vi.advanceTimersByTimeAsync(5000);
      expect(status).not.toHaveBeenCalled();
    } finally {
      view.unmount();
    }
  });

  it('guards replacement of the same route by pageKey while a draft is dirty or a write is pending', async () => {
    const path = '/synthetic-vision/plugins';
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path, component: Plugins }],
    });
    await router.push({ path, query: { pageKey: 'first' } });
    await router.isReady();
    const view = mount(RouterView, { global: { plugins: [router] } });
    try {
      const editor = view.getComponent({ name: 'TestEditor' });
      editor.vm.$emit('dirty', true);
      const change = () => router.push({ path, query: { pageKey: 'next' } });
      confirmDiscard.mockImplementationOnce(({ onCancel }) => onCancel());
      expect(
        isNavigationFailure(await change(), NavigationFailureType.aborted),
      ).toBe(true);
      expect(confirmDiscard).toHaveBeenCalledTimes(1);
      expect(router.currentRoute.value.query.pageKey).toBe('first');
      editor.vm.$emit('busy', true);
      expect(
        isNavigationFailure(await change(), NavigationFailureType.aborted),
      ).toBe(true);
      expect(confirmDiscard).toHaveBeenCalledTimes(1);
      editor.vm.$emit('busy', false);
      confirmDiscard.mockImplementationOnce(({ onOk }) => onOk());
      const remove = router.beforeResolve(() => false);
      expect(
        isNavigationFailure(await change(), NavigationFailureType.aborted),
      ).toBe(true);
      remove();
      expect(view.getComponent({ name: 'TestEditor' }).vm).toBe(editor.vm);
      expect(router.currentRoute.value.query.pageKey).toBe('first');
      expect(request).not.toHaveBeenCalled();
    } finally {
      view.unmount();
    }
  });
});
