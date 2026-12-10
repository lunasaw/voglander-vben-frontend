import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { reactive } from 'vue';

import Detail from './detail.vue';

const calls = vi.hoisted(() => ({
  node: vi.fn(),
  nodeQuery: vi.fn(),
  nodes: vi.fn(),
  push: vi.fn(),
}));
const tabPath = '/media/node/detail/A?nodeName=First';
const route = reactive({
  fullPath: tabPath,
  params: { nodeKey: 'A' as string | undefined },
  query: { nodeName: 'First' },
});

vi.mock('vue-router', () => ({
  useRoute: () => route,
  useRouter: () => ({ push: calls.push }),
}));
vi.mock('@vben/access', () => ({
  useAccess: () => ({ hasAccessByCodes: () => true }),
}));
vi.mock('@vben/stores', () => ({
  getTabKey: (route: { fullPath: string }) => route.fullPath,
}));
vi.mock('@vben/common-ui', () => ({
  Page: { template: '<main><slot name="header"/><slot/></main>' },
}));
vi.mock('@vben/icons', () =>
  Object.fromEntries(
    ['ArrowLeft', 'CarbonPower', 'RotateCw', 'Search', 'SearchX', 'X'].map(
      (key) => [key, {}],
    ),
  ),
);
vi.mock('#/store', () => ({
  useNodeStore: () => ({ setCurrentNodeKey: calls.node }),
}));
vi.mock('#/utils/node-state', () => ({
  setCurrentNodeKey: calls.node,
  clearCurrentNodeKey: vi.fn(),
}));
vi.mock('#/locales', () => ({ $t: (key: string) => key }));
vi.mock('#/api/media/medianode', () => ({
  getEnabledMediaNodeList: calls.nodes,
}));
vi.mock('#/api/media/zlm-query', () => ({
  getZlmApiList: calls.nodeQuery,
  getZlmServerConfig: calls.nodeQuery,
  getZlmStatistic: calls.nodeQuery,
  getZlmThreadsLoad: calls.nodeQuery,
  getZlmVersion: calls.nodeQuery,
  getZlmWorkThreadsLoad: calls.nodeQuery,
  restartZlmServer: vi.fn(),
  setZlmServerConfig: vi.fn(),
}));
vi.mock('./protocol-diagnostics.vue', () => ({
  default: { template: '<div />' },
}));
vi.mock('ant-design-vue', () => {
  const block = { template: '<div><slot name="title"/><slot/></div>' };
  return {
    Button: { template: '<button><slot/></button>' },
    Card: block,
    Col: block,
    Descriptions: Object.assign({ ...block }, { Item: block }),
    Input: {
      props: ['value'],
      emits: ['update:value'],
      template:
        '<input :value="value" @input="$emit(\'update:value\', $event.target.value)"/>',
    },
    Modal: {},
    Row: block,
    Spin: block,
    Table: block,
    Tag: block,
    Select: Object.assign({ ...block }, { Option: block }),
    message: { error: vi.fn(), success: vi.fn(), warning: vi.fn() },
  };
});

let visibility: DocumentVisibilityState;
function visibilityTo(value: DocumentVisibilityState) {
  visibility = value;
  document.dispatchEvent(new Event('visibilitychange'));
}
beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  visibility = 'visible';
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(
    () => visibility,
  );
  route.fullPath = tabPath;
  route.params.nodeKey = 'A';
  calls.nodes.mockResolvedValue([
    { serverId: 'different', id: 'different', enabled: true },
  ]);
  calls.nodeQuery.mockResolvedValue([]);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('media node detail in Vben DOM-cached tabs', () => {
  it('polls only this visible tab, aborts stale work and preserves this view on return', async () => {
    let oldRead!: (value: unknown[]) => void;
    calls.nodes.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          oldRead = resolve;
        }),
    );
    const page = mount(Detail);
    try {
      await flushPromises();
      expect(calls.nodes).toHaveBeenCalledTimes(1);
      expect(calls.nodeQuery).toHaveBeenCalledTimes(6);
      await page.findAll('input').at(-1)!.setValue('my API filter');
      route.params.nodeKey = 'B';
      route.fullPath = '/media/node/detail/B';
      expect(calls.nodes.mock.calls[0]![0].aborted).toBe(true);
      oldRead([{ serverId: 'different' }]);
      await vi.advanceTimersByTimeAsync(30000);
      expect(calls.nodes).toHaveBeenCalledTimes(1);
      expect(calls.nodeQuery.mock.calls.every(([key]) => key === 'A')).toBe(
        true,
      );
      expect(calls.push).not.toHaveBeenCalled();
      route.params.nodeKey = undefined;
      route.fullPath = '/media/list';
      await vi.advanceTimersByTimeAsync(10000);
      expect(calls.nodes).toHaveBeenCalledTimes(1);

      route.params.nodeKey = 'A';
      route.fullPath = tabPath;
      await flushPromises();
      expect(calls.nodes).toHaveBeenCalledTimes(2);
      expect(
        (page.findAll('input').at(-1)!.element as HTMLInputElement).value,
      ).toBe('my API filter');
      visibilityTo('hidden');
      await vi.advanceTimersByTimeAsync(30000);
      expect(calls.nodes).toHaveBeenCalledTimes(2);
      visibilityTo('visible');
      await flushPromises();
      expect(calls.nodes).toHaveBeenCalledTimes(3);
      await vi.advanceTimersByTimeAsync(10000);
      expect(calls.nodes).toHaveBeenCalledTimes(4);
      expect(calls.push).not.toHaveBeenCalled();
    } finally {
      page.unmount();
    }
  });
});
