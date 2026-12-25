import type { DeviceEventApi } from '#/api/device-event';

import { flushPromises, mount } from '@vue/test-utils';
import { defineComponent, h, ref } from 'vue';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DeviceEventRequestError } from '#/api/device-event';

import DeviceEventList from '../list.vue';

let mockCanQuery = true;
let mockAccessToken: null | string = 'tkn-page';

const listMock = vi.fn();
const getMock = vi.fn();
const typesMock = vi.fn();

vi.mock('@vben/access', () => ({
  useAccess: () => ({
    hasAccessByCodes: (codes: string[]) =>
      mockCanQuery && codes.includes('Device:Device:Query'),
  }),
}));

vi.mock('@vben/hooks', () => ({
  useAppConfig: () => ({ apiURL: '/api' }),
}));

vi.mock('@vben/stores', () => ({
  useAccessStore: () => ({
    get accessToken() {
      return mockAccessToken;
    },
  }),
}));

vi.mock('#/locales', async () => {
  const { default: messages } =
    await import('#/locales/langs/zh-CN/deviceEvent.json');
  return {
    $t(key: string): string {
      const path = key.replace(/^deviceEvent\./, '').split('.');
      let node: any = messages;
      for (const part of path) {
        node = node?.[part];
      }
      return typeof node === 'string' ? node : key;
    },
  };
});

vi.mock('@vben/common-ui', () => ({
  Page: defineComponent({
    name: 'PageStub',
    setup(_, { slots }) {
      return () => h('div', { class: 'page-stub' }, slots.default?.());
    },
  }),
  useVbenDrawer: (options: any = {}) => {
    const open = ref(false);
    let storedData: any;
    const api = {
      close() {
        if (!open.value) return;
        open.value = false;
        options.onOpenChange?.(false);
      },
      getData() {
        return storedData;
      },
      open() {
        open.value = true;
        options.onOpenChange?.(true);
        return api;
      },
      setData(data: any) {
        storedData = data;
        return api;
      },
    };

    if (options.connectedComponent) {
      const Connected = options.connectedComponent;
      const Wrapper = defineComponent({
        name: 'ConnectedDrawerStub',
        inheritAttrs: false,
        setup(_, { attrs, expose }) {
          const innerRef = ref<any>(null);
          expose({
            refreshIfOpen(eventId?: string) {
              innerRef.value?.refreshIfOpen?.(eventId);
            },
          });
          return () =>
            open.value
              ? h(Connected, {
                  ...attrs,
                  ref: innerRef,
                })
              : null;
        },
      });
      // Inject shared drawer state so connected component's useVbenDrawer reads storedData.
      (globalThis as any).__deviceEventDrawerBridge = { api, open };
      return [Wrapper, api];
    }

    const bridge = (globalThis as any).__deviceEventDrawerBridge;
    const innerApi = {
      close: () => bridge?.api.close(),
      getData: () => bridge?.api.getData(),
    };
    const Drawer = defineComponent({
      name: 'DrawerStub',
      props: {
        description: { default: '', type: String },
        title: { default: '', type: String },
      },
      setup(props, { slots }) {
        // Trigger connected component's onOpenChange(true) when mounted while open.
        options.onOpenChange?.(true);
        return () =>
          h(
            'section',
            { class: 'drawer-stub', 'data-testid': 'event-drawer' },
            [
              h('h3', props.title),
              h('p', props.description),
              slots.default?.(),
            ],
          );
      },
    });
    return [Drawer, innerApi];
  },
}));

vi.mock('#/api/device-event', async (importOriginal) => {
  const actual = await importOriginal<typeof import('#/api/device-event')>();
  return {
    ...actual,
    getDeviceEvent: (...args: any[]) => getMock(...args),
    getDeviceEventTypes: (...args: any[]) => typesMock(...args),
    listDeviceEvents: (...args: any[]) => listMock(...args),
  };
});

class FakeEventSource {
  static instances: FakeEventSource[] = [];

  closed = false;
  listeners: Record<string, ((e: any) => void)[]> = {};
  url: string;

  constructor(url: string) {
    this.url = url;
    FakeEventSource.instances.push(this);
  }

  static last(): FakeEventSource {
    return FakeEventSource.instances.at(-1) as FakeEventSource;
  }

  static reset() {
    FakeEventSource.instances = [];
  }

  addEventListener(type: string, cb: (e: any) => void) {
    (this.listeners[type] ||= []).push(cb);
  }

  close() {
    this.closed = true;
  }

  emit(type: string, payload?: { data?: string; lastEventId?: string }) {
    for (const cb of this.listeners[type] ?? []) {
      cb({
        data: payload?.data,
        lastEventId: payload?.lastEventId ?? '',
      });
    }
  }
}

function makeEvent(
  overrides: Partial<DeviceEventApi.DeviceEventVO> = {},
): DeviceEventApi.DeviceEventVO {
  return {
    channelId: '34020000001320000001',
    channelName: '主码流',
    description: null,
    deviceId: '34020000001320000011',
    deviceName: '门口摄像机',
    durationMs: 6000,
    endedTime: 1_767_258_009_000,
    eventId: '6f5a0e2b49d246a0b6ebf5f8899b3a11',
    eventMode: 'DURATION',
    eventName: '移动侦测',
    eventType: 'motion.detected',
    lastObservedTime: 1_767_258_009_000,
    occurredTime: 1_767_258_003_000,
    originalType:
      'ONVIF/http://www.onvif.org/ver10/topics/RuleEngine/CellMotionDetector/Motion',
    protocol: 'ONVIF',
    receivedTime: 1_767_258_003_050,
    revision: '3',
    sourceKey:
      '3f497f295c1720f7ef33210db5bba8fd8ce1a124ac287a7c04f2c92051ffbb39',
    sourceLevel: null,
    sourceType: 'DEVICE',
    status: 'ENDED',
    timeSource: 'DEVICE',
    updatedTime: 1_767_258_009_000,
    ...overrides,
  };
}

beforeEach(() => {
  mockCanQuery = true;
  mockAccessToken = 'tkn-page';
  FakeEventSource.reset();
  vi.stubGlobal('EventSource', FakeEventSource);
  listMock.mockReset();
  getMock.mockReset();
  typesMock.mockReset().mockResolvedValue({
    items: [
      {
        eventName: '移动侦测',
        eventType: 'motion.detected',
        modes: ['INSTANT', 'DURATION'],
      },
    ],
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  delete (globalThis as any).__deviceEventDrawerBridge;
});

describe('deviceEventList 页面与 EventDetailDrawer 交互验证', () => {
  it('缺少 Device:Device:Query 权限时阻止业务请求与 SSE 建连', async () => {
    mockCanQuery = false;
    const wrapper = mount(DeviceEventList);
    await flushPromises();

    expect(wrapper.text()).toContain('缺少 Device:Device:Query 权限');
    expect(typesMock).not.toHaveBeenCalled();
    expect(listMock).not.toHaveBeenCalled();
    expect(FakeEventSource.instances).toHaveLength(0);
    wrapper.unmount();
  });

  it('首屏加载保留服务端顺序、展示空态且打开精确主题 SSE', async () => {
    const first = makeEvent({
      deviceName: '东门相机',
      durationMs: null,
      endedTime: null,
      eventId: 'aaa00000000000000000000000000001',
      eventMode: 'INSTANT',
      lastObservedTime: null,
      occurredTime: null,
      protocol: 'GB28181',
      revision: '1',
      sourceKey: null,
      status: 'OCCURRED',
      timeSource: 'RECEIVED',
    });
    const second = makeEvent({
      deviceName: '西门相机',
      eventId: 'zzz00000000000000000000000000002',
    });
    listMock.mockResolvedValueOnce({
      items: [first, second],
      page: 1,
      size: 20,
      total: 2,
    });

    const wrapper = mount(DeviceEventList);
    await flushPromises();

    const text = wrapper.text();
    expect(text.indexOf('东门相机')).toBeLessThan(text.indexOf('西门相机'));
    expect(text).toContain('未知（按接收时间排序）');
    expect(FakeEventSource.instances).toHaveLength(1);
    expect(FakeEventSource.last().url).toContain(
      'topics=event.created%2Cevent.updated',
    );
    wrapper.unmount();
  });

  it('空结果展示中性空态，不误报无权限', async () => {
    listMock.mockResolvedValueOnce({
      items: [],
      page: 1,
      size: 20,
      total: 0,
    });

    const wrapper = mount(DeviceEventList);
    await flushPromises();

    expect(wrapper.text()).toContain('当前筛选下暂无事件');
    expect(wrapper.text()).not.toContain('无权限');
    wrapper.unmount();
  });

  it('通道筛选缺少设备 ID 时前端直接拦截并不发请求', async () => {
    listMock.mockResolvedValueOnce({
      items: [],
      page: 1,
      size: 20,
      total: 0,
    });

    const wrapper = mount(DeviceEventList);
    await flushPromises();
    expect(listMock).toHaveBeenCalledTimes(1);

    const channelInput = wrapper.findAll('input')[1];
    expect(channelInput).toBeDefined();
    await channelInput?.setValue('ch-only');
    await wrapper.find('form').trigger('submit');
    await flushPromises();

    expect(wrapper.text()).toContain('按通道筛选时必须同时填写设备 ID');
    expect(listMock).toHaveBeenCalledTimes(1);
    wrapper.unmount();
  });

  it('点击详情回读 GET /api/v1/events/{eventId}；404 移除行，500 保留旧版并提示更新待确认', async () => {
    const row = makeEvent({
      deviceName: '南门相机',
      durationMs: null,
      endedTime: null,
      eventId: 'evt-detail-1',
      revision: '2',
      status: 'ACTIVE',
    });
    listMock.mockResolvedValueOnce({
      items: [row],
      page: 1,
      size: 20,
      total: 1,
    });
    getMock.mockRejectedValueOnce(
      new DeviceEventRequestError({
        businessCode: 500,
        httpStatus: 500,
        kind: 'server',
        message: '操作失败',
        transport: 'response',
      }),
    );

    const wrapper = mount(DeviceEventList);
    await flushPromises();

    const detailBtn = wrapper
      .findAll('button')
      .find((b) => /详\s*情/.test(b.text().trim()));
    expect(detailBtn).toBeDefined();
    await detailBtn?.trigger('click');
    await flushPromises();

    expect(getMock).toHaveBeenCalledWith('evt-detail-1', expect.any(Object));
    expect(wrapper.text()).toContain('更新待确认');
    expect(wrapper.text()).toContain('南门相机');

    // 重新读取遇 404：显示统一“事件不存在”并从列表移除该行
    getMock.mockRejectedValueOnce(
      new DeviceEventRequestError({
        businessCode: 404,
        httpStatus: 404,
        kind: 'notFound',
        message: '事件不存在',
        transport: 'response',
      }),
    );
    const retryBtn = wrapper
      .findAll('button')
      .find((b) => /重新读取/.test(b.text().trim()));
    expect(retryBtn).toBeDefined();
    await retryBtn?.trigger('click');
    await flushPromises();

    expect(wrapper.text()).toContain('事件不存在');
    expect(wrapper.find('tbody').text()).not.toContain('南门相机');
    wrapper.unmount();
  });

  it('sse event.updated 原地更新 E26 匹配行而不影响同源并存事件，401/403 立即熔断 SSE 并清缓存', async () => {
    const eventA = makeEvent({
      deviceName: '北门A',
      durationMs: null,
      endedTime: null,
      eventId: 'evt-a',
      revision: '2',
      status: 'UNKNOWN',
    });
    const eventB = makeEvent({
      deviceName: '北门B',
      durationMs: null,
      endedTime: null,
      eventId: 'evt-b',
      revision: '1',
      status: 'ACTIVE',
    });
    listMock.mockResolvedValueOnce({
      items: [eventA, eventB],
      page: 1,
      size: 20,
      total: 2,
    });
    getMock.mockResolvedValueOnce(
      makeEvent({
        deviceName: '北门A',
        durationMs: null,
        endedTime: null,
        eventId: 'evt-a',
        revision: '3',
        status: 'ENDED',
      }),
    );

    const wrapper = mount(DeviceEventList);
    await flushPromises();
    const es = FakeEventSource.last();
    es.emit('open');

    // ping 空 data 不改变列表
    es.emit('ping', { data: '' });

    // evt-a 转 ENDED (rev 3)，evt-b 保持 ACTIVE (rev 1)
    es.emit('event.updated', {
      data: '{"eventId":"evt-a","eventType":"motion.detected","revision":"3"}',
      lastEventId: 'evt-a:3',
    });
    await flushPromises();

    expect(getMock).toHaveBeenCalledWith('evt-a', expect.any(Object));
    expect(wrapper.text()).toContain('已结束');
    expect(wrapper.text()).toContain('进行中');
    expect(wrapper.text()).toContain('v3');
    expect(wrapper.text()).toContain('v1');

    // 刷新遇 HTTP 401/401：熔断 SSE 并清空列表缓存
    listMock.mockRejectedValueOnce(
      new DeviceEventRequestError({
        businessCode: 401,
        httpStatus: 401,
        kind: 'unauthorized',
        message: '未登录或 token 已过期',
        transport: 'response',
      }),
    );
    const refreshBtn = wrapper
      .findAll('button')
      .find((b) => /刷\s*新/.test(b.text().trim()));
    expect(refreshBtn).toBeDefined();
    await refreshBtn?.trigger('click');
    await flushPromises();

    expect(es.closed).toBe(true);
    expect(wrapper.text()).toContain('登录会话已失效');
    expect(wrapper.text()).not.toContain('北门A');
    wrapper.unmount();
  });
});
