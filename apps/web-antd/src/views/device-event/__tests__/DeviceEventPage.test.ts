import type { FunctionalComponent } from 'vue';

import type { DeviceEventApi } from '#/api/device-event';

import { createRequire } from 'node:module';

import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { defineComponent, h, KeepAlive, reactive, ref } from 'vue';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DeviceEventRequestError } from '#/api/device-event';
import { changeSession } from '#/api/session';

import DeviceEventList from '../list.vue';

let mockCanQuery = true;
const access = reactive<{
  accessCodes: string[];
  accessToken: null | string;
  loginExpired: boolean;
}>({
  accessCodes: ['Device:Device:Query'],
  accessToken: 'tkn-page',
  loginExpired: false,
});

const listMock = vi.fn();
const getMock = vi.fn();
const typesMock = vi.fn();

vi.mock('@vben/access', () => ({
  useAccess: () => ({
    hasAccessByCodes: (codes: string[]) =>
      mockCanQuery && codes.some((code) => access.accessCodes.includes(code)),
  }),
}));

vi.mock('@vben/hooks', () => ({
  useAppConfig: () => ({ apiURL: '/api' }),
}));

vi.mock('@vben/stores', () => ({
  useAccessStore: () => access,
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

let closeTestDrawer: () => void;

vi.mock('@vben/common-ui', () => {
  const Page: FunctionalComponent = (_, { slots }) =>
    h('div', { class: 'page-stub' }, slots.default?.());
  return {
    Page,
    useVbenDrawer: (options: any = {}) => {
      if (options.connectedComponent) {
        const open = ref(false);
        const api = {
          close() {
            if (!open.value) return;
            open.value = false;
            options.onOpenChange?.(false);
            options.onClosed?.();
          },
          open() {
            open.value = true;
            options.onOpenChange?.(true);
            return api;
          },
        };
        // The real outer drawer forwards attributes, not methods on its child.
        const Wrapper: FunctionalComponent = (_, { attrs }) =>
          open.value ? h(options.connectedComponent, attrs) : null;
        Wrapper.inheritAttrs = false;
        closeTestDrawer = () => api.close();
        return [Wrapper, api];
      }
      const Drawer = defineComponent({
        name: 'DrawerStub',
        props: {
          description: { default: '', type: String },
          title: { default: '', type: String },
        },
        setup(props, { slots }) {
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
      return [Drawer, {}];
    },
  };
});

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

enableAutoUnmount(afterEach);

beforeEach(() => {
  mockCanQuery = true;
  access.accessToken = 'tkn-page';
  access.accessCodes = ['Device:Device:Query'];
  access.loginExpired = false;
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

// All new responses (including rejected requests and raw SSE) come from
// existing, locked bindings. Only the delivery order changes in these tests.
const snapshot = createRequire(import.meta.url)(
  '../../../../tests/e2e/apifox.mjs',
).loadBundledApifox();
const eventPath = '/api/v1/events';
const frozenList = (name: 'list' | 'listActive') =>
  snapshot.response(`page:DeviceEventList:${name}`, 'POST', `${eventPath}/page`)
    .body.data as DeviceEventApi.DeviceEventPageResp;
const active = frozenList('listActive');
const ended = frozenList('list');
const empty = snapshot.response(
  'device-event.v1.page.empty',
  'POST',
  `${eventPath}/page`,
).body.data;
const eventId = active.items[0]?.eventId;
if (!eventId) throw new Error('Missing frozen event');
const detail = snapshot.response(
  'page:DeviceEventList:detail',
  'GET',
  `${eventPath}/${eventId}`,
).body.data;
const types = snapshot.response(
  'page:DeviceEventList:types',
  'GET',
  `${eventPath}/types`,
).body.data;
const frame = snapshot.response(
  'device-event.v1.stream.events',
  'GET',
  '/api/v1/stream/events',
).text as string;
function deliverUpdate(socket = FakeEventSource.last()) {
  const data = /^data: (.+)$/m.exec(frame)?.[1];
  const lastEventId = /^id: (.+)$/m.exec(frame)?.[1];
  if (!data || !lastEventId) throw new Error('Missing frozen event frame');
  socket.emit('event.updated', { data, lastEventId });
}
function failure(endpoint: 'get' | 'page' | 'types', kind: string) {
  const { status, body } = snapshot.response(
    `device-event.v1.${endpoint}.${kind}`,
    endpoint === 'page' ? 'POST' : 'GET',
    `${eventPath}/${endpoint === 'get' ? eventId : endpoint}`,
  );
  return { response: { status, data: body } };
}

type ListWrapper = ReturnType<typeof mount<typeof DeviceEventList>>;
async function click(wrapper: ListWrapper, label: RegExp) {
  const button = wrapper
    .findAll('button')
    .find((item) => label.test(item.text()));
  expect(button).toBeDefined();
  await button?.trigger('click');
  await flushPromises();
}
const refresh = /刷\s*新/;
const open = /详\s*情/;
const retry = /重新读取/;

describe('设备事件恢复 · 已冻结输入及受控时序', () => {
  beforeEach(() => {
    typesMock.mockResolvedValue(types);
    listMock.mockResolvedValue(active);
    getMock.mockResolvedValue(detail);
  });

  it('首次分页失败可手动恢复，首个 open 只补读一次，手动刷新不额外建连', async () => {
    listMock.mockRejectedValueOnce(failure('page', 'error'));
    const wrapper = mount(DeviceEventList);
    await flushPromises();
    expect(FakeEventSource.instances).toHaveLength(0);
    await click(wrapper, refresh);
    expect(FakeEventSource.instances).toHaveLength(1);
    listMock.mockResolvedValue(ended);
    FakeEventSource.last().emit('open');
    FakeEventSource.last().emit('open');
    await flushPromises();
    expect(listMock).toHaveBeenCalledTimes(3);
    expect(wrapper.find('tbody').text()).toContain('v3');
    await click(wrapper, refresh);
    await click(wrapper, refresh);
    expect(listMock).toHaveBeenCalledTimes(5);
    expect(FakeEventSource.instances).toHaveLength(1);
  });

  it('首次读取为空，连接前产生事件，只有 open 没有消息仍能恢复', async () => {
    listMock.mockResolvedValueOnce(empty);
    const wrapper = mount(DeviceEventList);
    await flushPromises();
    expect(wrapper.text()).toContain('当前筛选下暂无事件');
    FakeEventSource.last().emit('open');
    await flushPromises();
    expect(listMock).toHaveBeenCalledTimes(2);
    expect(wrapper.get('tbody').text()).toContain('门口摄像机');
    expect(wrapper.get('tbody').text()).toContain('v2');
    expect(getMock).not.toHaveBeenCalled();
  });

  it('刷新、首连与断线补读只使用已提交参数，草稿不影响查询或校验', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const wrapper = mount(DeviceEventList);
    await flushPromises();
    const firstQuery = listMock.mock.calls[0]?.[0];
    await wrapper.get('input[placeholder="需配合设备 ID"]').setValue('draft');
    await click(wrapper, refresh);
    FakeEventSource.last().emit('open');
    await flushPromises();
    FakeEventSource.last().emit('error');
    await click(wrapper, refresh);
    expect(FakeEventSource.instances).toHaveLength(1);
    vi.advanceTimersByTime(1000);
    FakeEventSource.last().emit('open');
    await flushPromises();
    expect(listMock.mock.calls.map((args) => args[0])).toEqual(
      Array.from({ length: 5 }, () => firstQuery),
    );
    expect(wrapper.text()).not.toContain('按通道筛选时必须');
    expect(FakeEventSource.instances).toHaveLength(2);
  });

  it('在连接断开后打开详情，重连时列表与真实包装语义下的详情都补读', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const wrapper = mount(DeviceEventList);
    await flushPromises();
    FakeEventSource.last().emit('open');
    await flushPromises();
    FakeEventSource.last().emit('error');
    await click(wrapper, open);
    vi.advanceTimersByTime(1000);
    FakeEventSource.last().emit('open');
    await flushPromises();
    expect(listMock).toHaveBeenCalledTimes(3);
    expect(getMock).toHaveBeenCalledTimes(2);
    expect(wrapper.get('.drawer-stub').text()).toContain('v3');
    expect(wrapper.get('.event-table-card tbody').text()).toContain('v3');
  });

  it('慢列表 v2 迟到不降版，重复帧不回读，抽屉和行共享一个详情请求', async () => {
    const oldPage = Promise.withResolvers<DeviceEventApi.DeviceEventPageResp>();
    const pendingDetail = Promise.withResolvers<DeviceEventApi.DeviceEventVO>();
    const wrapper = mount(DeviceEventList);
    await flushPromises();
    listMock.mockReturnValueOnce(oldPage.promise);
    getMock.mockReturnValueOnce(pendingDetail.promise);
    await click(wrapper, refresh);
    await click(wrapper, open);
    deliverUpdate();
    expect(getMock).toHaveBeenCalledTimes(1);
    pendingDetail.resolve(detail);
    await flushPromises();
    expect(wrapper.get('.drawer-stub').text()).toContain('v3');
    oldPage.resolve(active);
    await flushPromises();
    deliverUpdate();
    await flushPromises();
    expect(getMock).toHaveBeenCalledTimes(1);
    expect(wrapper.get('.event-table-card tbody').text()).toContain('v3');
    expect(wrapper.get('.event-table-card tbody').text()).not.toContain(
      '进行中',
    );
  });

  it('更新 500 保留 v2 和待确认提示，重复帧不重复请求，手动重试读 v3', async () => {
    getMock.mockRejectedValueOnce(failure('get', 'error'));
    const wrapper = mount(DeviceEventList);
    await flushPromises();
    deliverUpdate();
    await flushPromises();
    deliverUpdate();
    await flushPromises();
    expect(getMock).toHaveBeenCalledTimes(1);
    expect(wrapper.get('.event-table-card tbody').text()).toContain('v2');
    expect(wrapper.text()).toContain('更新待确认');
    await click(wrapper, retry);
    expect(getMock).toHaveBeenCalledTimes(2);
    expect(wrapper.get('.event-table-card tbody').text()).toContain('v3');
    expect(wrapper.text()).not.toContain('更新待确认');
  });

  it('详情 404 清除选择数据并重查当页，晚到的旧列表不得恢复事件', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const oldPage = Promise.withResolvers<DeviceEventApi.DeviceEventPageResp>();
    listMock
      .mockResolvedValueOnce(active)
      .mockReturnValueOnce(oldPage.promise)
      .mockResolvedValue(empty);
    getMock.mockRejectedValueOnce(failure('get', 'notFound'));
    const wrapper = mount(DeviceEventList);
    await flushPromises();
    await click(wrapper, refresh);
    await click(wrapper, open);
    expect(wrapper.get('.drawer-stub').text()).toContain('事件不存在');
    oldPage.resolve(active);
    await flushPromises();
    expect(wrapper.get('.event-table-card tbody').text()).not.toContain(
      '门口摄像机',
    );
    vi.advanceTimersByTime(300);
    await flushPromises();
    expect(listMock).toHaveBeenCalledTimes(3);
    expect(wrapper.get('.event-table-card tbody').text()).toContain(
      '当前筛选下暂无事件',
    );
  });

  it('类型 403 优先于晚到的列表成功，区分资源无权和缺查询码', async () => {
    typesMock.mockRejectedValueOnce(failure('types', 'forbidden'));
    const late = Promise.withResolvers<DeviceEventApi.DeviceEventPageResp>();
    listMock.mockReturnValueOnce(late.promise);
    const wrapper = mount(DeviceEventList);
    await flushPromises();
    expect(listMock.mock.calls[0]?.[1].signal.aborted).toBe(true);
    late.resolve(active);
    await flushPromises();
    expect(wrapper.text()).toContain('请联系管理员核对站点和资源授权');
    expect(wrapper.text()).not.toContain('门口摄像机');
    expect(FakeEventSource.instances).toHaveLength(0);
  });

  it('同令牌换代立即隔离旧请求，等待新会话功能码才能重新订阅', async () => {
    const late = Promise.withResolvers<DeviceEventApi.DeviceEventVO>();
    getMock.mockReturnValueOnce(late.promise);
    const wrapper = mount(DeviceEventList);
    await flushPromises();
    await click(wrapper, open);
    const old = FakeEventSource.last();
    changeSession();
    expect(old.closed).toBe(true);
    expect(getMock.mock.calls[0]?.[1].signal.aborted).toBe(true);
    await flushPromises();
    expect(wrapper.text()).not.toContain('门口摄像机');
    expect(listMock).toHaveBeenCalledTimes(1);
    listMock.mockResolvedValue(empty);
    access.accessCodes = [...access.accessCodes];
    await flushPromises();
    late.resolve(detail);
    await flushPromises();
    expect(listMock).toHaveBeenCalledTimes(2);
    expect(FakeEventSource.instances).toHaveLength(2);
    expect(wrapper.text()).not.toContain('门口摄像机');
    expect(wrapper.text()).toContain('当前筛选下暂无事件');
  });

  it('功能码撤销或过期立即清空，恢复权限后仅建一条流', async () => {
    const wrapper = mount(DeviceEventList);
    await flushPromises();
    await click(wrapper, open);
    access.accessCodes = [];
    await flushPromises();
    expect(FakeEventSource.last().closed).toBe(true);
    expect(wrapper.text()).not.toContain('门口摄像机');
    expect(wrapper.text()).toContain('缺少 Device:Device:Query 权限');
    access.accessCodes = ['Device:Device:Query'];
    await flushPromises();
    expect(FakeEventSource.instances).toHaveLength(2);
    expect(wrapper.get('.event-table-card tbody').text()).toContain('v2');
    access.loginExpired = true;
    await flushPromises();
    expect(FakeEventSource.last().closed).toBe(true);
    expect(wrapper.text()).not.toContain('门口摄像机');
  });

  it('缓存停用时断流和取消，恢复只做一次初始化，旧回包不能覆盖', async () => {
    const showing = ref(true);
    const wrapper = mount({
      setup: () => () =>
        h(KeepAlive, null, {
          default: () => (showing.value ? h(DeviceEventList) : null),
        }),
    });
    await flushPromises();
    expect(listMock).toHaveBeenCalledTimes(1);
    const previous = FakeEventSource.last();
    showing.value = false;
    await flushPromises();
    expect(previous.closed).toBe(true);
    listMock.mockResolvedValue(ended);
    showing.value = true;
    await flushPromises();
    expect(listMock).toHaveBeenCalledTimes(2);
    expect(FakeEventSource.instances).toHaveLength(2);
    expect(wrapper.text()).toContain('v3');
  });
});

describe('设备事件授权与列表时序边界', () => {
  beforeEach(() => {
    typesMock.mockResolvedValue(types);
    listMock.mockResolvedValue(active);
    getMock.mockResolvedValue(detail);
  });

  it('已在 v3 失去访问后，首个重查返回的旧 v2 不能复活已移除的行', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    listMock.mockResolvedValueOnce(ended);
    getMock.mockRejectedValueOnce(failure('get', 'notFound'));
    const wrapper = mount(DeviceEventList);
    await flushPromises();
    await click(wrapper, open);
    vi.advanceTimersByTime(300);
    await flushPromises();
    expect(listMock).toHaveBeenCalledTimes(2);
    expect(wrapper.get('.event-table-card tbody').text()).not.toContain(
      '门口摄像机',
    );
    expect(wrapper.get('.drawer-stub').text()).toContain('事件不存在');
    expect(wrapper.get('.event-table-card').text()).toContain('更新待确认');
  });

  it('首屏离线后仅字典重试，不重复拉取列表或订阅', async () => {
    typesMock.mockRejectedValueOnce(failure('types', 'error'));
    const wrapper = mount(DeviceEventList);
    await flushPromises();
    expect(wrapper.text()).toContain('事件类型字典加载失败');
    await click(wrapper, retry);
    expect(typesMock).toHaveBeenCalledTimes(2);
    expect(listMock).toHaveBeenCalledOnce();
    expect(FakeEventSource.instances).toHaveLength(1);
    expect(wrapper.text()).not.toContain('事件类型字典加载失败');
  });

  it('连接健康探测未完成前不建连，403 后取消退避与旧连接回调', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const probe = Promise.withResolvers<DeviceEventApi.DeviceEventPageResp>();
    listMock.mockResolvedValueOnce(active).mockReturnValueOnce(probe.promise);
    const wrapper = mount(DeviceEventList);
    await flushPromises();
    for (const delay of [1000, 2000, 4000]) {
      FakeEventSource.last().emit('error');
      vi.advanceTimersByTime(delay);
    }
    const old = FakeEventSource.last();
    expect(FakeEventSource.instances).toHaveLength(3);
    probe.reject(failure('page', 'forbidden'));
    await flushPromises();
    old.emit('open');
    vi.advanceTimersByTime(60_000);
    expect(FakeEventSource.instances).toHaveLength(3);
    expect(wrapper.text()).not.toContain('门口摄像机');
    expect(wrapper.text()).toContain('请联系管理员核对站点和资源授权');
    access.accessCodes = [...access.accessCodes];
    await flushPromises();
    expect(FakeEventSource.instances).toHaveLength(4);
    expect(wrapper.get('.event-table-card tbody').text()).toContain('v2');
  });

  it('400 不自动重复查询，用户重新提交后才恢复', async () => {
    listMock
      .mockResolvedValueOnce(active)
      .mockRejectedValueOnce(failure('page', 'invalid'));
    const wrapper = mount(DeviceEventList);
    await flushPromises();
    await click(wrapper, refresh);
    expect(wrapper.text()).toContain('请求参数无效');
    FakeEventSource.last().emit('open');
    await flushPromises();
    expect(listMock).toHaveBeenCalledTimes(2);
    await wrapper.find('form').trigger('submit');
    await flushPromises();
    expect(listMock).toHaveBeenCalledTimes(3);
    expect(wrapper.text()).not.toContain('请求参数无效');
  });

  it('没有令牌时零请求，重新登录后先校验权限再读列表', async () => {
    access.accessToken = null;
    const wrapper = mount(DeviceEventList);
    await flushPromises();
    expect(wrapper.text()).toContain('登录会话已失效');
    expect(listMock).not.toHaveBeenCalled();
    expect(typesMock).not.toHaveBeenCalled();
    expect(FakeEventSource.instances).toHaveLength(0);
    changeSession();
    access.accessToken = 'tkn-page';
    await flushPromises();
    expect(listMock).not.toHaveBeenCalled();
    access.accessCodes = [...access.accessCodes];
    await flushPromises();
    expect(listMock).toHaveBeenCalledOnce();
    expect(FakeEventSource.instances).toHaveLength(1);
  });

  it('只有从隐藏恢复时才补读，重复可见通知不再重复发请求', async () => {
    const visibility = vi.spyOn(document, 'visibilityState', 'get');
    const emit = (state: DocumentVisibilityState) => {
      visibility.mockReturnValue(state);
      document.dispatchEvent(new Event('visibilitychange'));
    };
    try {
      const wrapper = mount(DeviceEventList);
      await flushPromises();
      await click(wrapper, open);
      emit('visible');
      emit('hidden');
      expect(listMock).toHaveBeenCalledOnce();
      expect(getMock).toHaveBeenCalledOnce();
      emit('visible');
      emit('visible');
      await flushPromises();
      expect(listMock).toHaveBeenCalledTimes(2);
      expect(getMock).toHaveBeenCalledTimes(2);
      expect(FakeEventSource.instances).toHaveLength(1);
      wrapper.unmount();
      emit('hidden');
      emit('visible');
      expect(listMock).toHaveBeenCalledTimes(2);
    } finally {
      visibility.mockRestore();
    }
  });

  it('抽屉在首连前已开始读取，合并在途请求后再做一次就绪补读', async () => {
    const older = Promise.withResolvers<DeviceEventApi.DeviceEventVO>();
    getMock
      .mockReturnValueOnce(older.promise)
      .mockRejectedValueOnce(failure('get', 'notFound'));
    const wrapper = mount(DeviceEventList);
    await flushPromises();
    await click(wrapper, open);
    FakeEventSource.last().emit('open');
    await flushPromises();
    expect(getMock).toHaveBeenCalledOnce();
    older.resolve(detail);
    await flushPromises();
    expect(getMock).toHaveBeenCalledTimes(2);
    expect(wrapper.get('.drawer-stub').text()).toContain('事件不存在');
    expect(wrapper.text()).not.toContain('门口摄像机');
  });

  it('字典请求参数错误有明确提示，仅手动重试该请求', async () => {
    typesMock.mockRejectedValueOnce(failure('types', 'invalid'));
    const wrapper = mount(DeviceEventList);
    await flushPromises();
    expect(wrapper.get('.event-filter-card').text()).toContain('请求参数无效');
    FakeEventSource.last().emit('open');
    await flushPromises();
    expect(typesMock).toHaveBeenCalledOnce();
    await click(wrapper, retry);
    expect(typesMock).toHaveBeenCalledTimes(2);
    expect(wrapper.text()).not.toContain('请求参数无效');
  });

  it('详情 403 清空已确认信息并使挂起的列表失效', async () => {
    const later = Promise.withResolvers<DeviceEventApi.DeviceEventPageResp>();
    listMock.mockResolvedValueOnce(active).mockReturnValueOnce(later.promise);
    getMock.mockRejectedValueOnce(failure('get', 'forbidden'));
    const wrapper = mount(DeviceEventList);
    await flushPromises();
    await click(wrapper, refresh);
    await click(wrapper, open);
    expect(listMock.mock.calls[1]?.[1].signal.aborted).toBe(true);
    expect(FakeEventSource.last().closed).toBe(true);
    later.resolve(ended);
    await flushPromises();
    expect(wrapper.find('.drawer-stub').exists()).toBe(false);
    expect(wrapper.text()).toContain('请联系管理员核对站点和资源授权');
    expect(wrapper.text()).not.toContain('门口摄像机');
  });

  it('详情 400 不因列表刷新而丢失提示，重连不重试，用户可手动恢复', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    getMock.mockRejectedValueOnce(failure('get', 'invalid'));
    const wrapper = mount(DeviceEventList);
    await flushPromises();
    await click(wrapper, open);
    FakeEventSource.last().emit('open');
    await flushPromises();
    FakeEventSource.last().emit('error');
    vi.advanceTimersByTime(1000);
    FakeEventSource.last().emit('open');
    await flushPromises();
    expect(getMock).toHaveBeenCalledOnce();
    expect(wrapper.get('.drawer-stub').text()).toContain('请求参数无效');
    await click(wrapper, retry);
    expect(getMock).toHaveBeenCalledTimes(2);
    expect(wrapper.get('.drawer-stub').text()).toContain('v3');
  });

  it('查询条件 400 后，连续断线仍能通过字典检查鉴权，不再提交错误条件', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    listMock
      .mockResolvedValueOnce(active)
      .mockRejectedValueOnce(failure('page', 'invalid'));
    typesMock
      .mockResolvedValueOnce(types)
      .mockRejectedValueOnce(failure('types', 'forbidden'));
    const wrapper = mount(DeviceEventList);
    await flushPromises();
    await click(wrapper, refresh);
    for (const delay of [1000, 2000, 4000]) {
      FakeEventSource.last().emit('error');
      vi.advanceTimersByTime(delay);
    }
    await flushPromises();
    expect(typesMock).toHaveBeenCalledTimes(2);
    expect(listMock).toHaveBeenCalledTimes(2);
    expect(FakeEventSource.instances).toHaveLength(3);
    expect(wrapper.text()).toContain('请联系管理员核对站点和资源授权');
  });

  it('服务器已不返回该行时释放旧数据，后来的低版本不能让缓存行重现', async () => {
    listMock.mockResolvedValueOnce(ended).mockResolvedValueOnce(empty);
    const wrapper = mount(DeviceEventList);
    await flushPromises();
    await click(wrapper, refresh);
    expect(wrapper.text()).toContain('当前筛选下暂无事件');
    await click(wrapper, refresh);
    expect(wrapper.text()).not.toContain('门口摄像机');
    expect(wrapper.get('.event-table-card').text()).toContain('更新待确认');
  });

  it('关闭抽屉不取消当前行仍依赖的同一请求', async () => {
    const late = Promise.withResolvers<DeviceEventApi.DeviceEventVO>();
    getMock.mockReturnValueOnce(late.promise);
    const wrapper = mount(DeviceEventList);
    await flushPromises();
    await click(wrapper, open);
    deliverUpdate();
    closeTestDrawer();
    await flushPromises();
    expect(getMock).toHaveBeenCalledOnce();
    expect(getMock.mock.calls[0]?.[1].signal.aborted).toBe(false);
    expect(wrapper.find('.drawer-stub').exists()).toBe(false);
    late.resolve(detail);
    await flushPromises();
    expect(wrapper.get('tbody').text()).toContain('v3');
    expect(wrapper.find('.drawer-stub').exists()).toBe(false);
  });

  it('关闭再打开只接受本次请求，旧抽屉的详情不可覆盖 404', async () => {
    const late = Promise.withResolvers<DeviceEventApi.DeviceEventVO>();
    getMock
      .mockReturnValueOnce(late.promise)
      .mockRejectedValueOnce(failure('get', 'notFound'));
    const wrapper = mount(DeviceEventList);
    await flushPromises();
    await click(wrapper, open);
    closeTestDrawer();
    await flushPromises();
    expect(getMock.mock.calls[0]?.[1].signal.aborted).toBe(true);
    await click(wrapper, open);
    late.resolve(detail);
    await flushPromises();
    expect(wrapper.get('.drawer-stub').text()).toContain('事件不存在');
    expect(wrapper.text()).not.toContain('门口摄像机');
  });

  it('当前页外的 v3 提示合并刷新，列表只返回 v2 时保留待确认提示和重试', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    listMock.mockResolvedValueOnce(empty);
    const wrapper = mount(DeviceEventList);
    await flushPromises();
    deliverUpdate();
    deliverUpdate();
    vi.advanceTimersByTime(300);
    await flushPromises();
    expect(listMock).toHaveBeenCalledTimes(2);
    expect(getMock).not.toHaveBeenCalled();
    expect(wrapper.get('tbody').text()).toContain('v2');
    expect(wrapper.get('tbody').text()).toContain('更新待确认');
    await click(wrapper, retry);
    expect(getMock).toHaveBeenCalledOnce();
    expect(wrapper.get('tbody').text()).toContain('v3');
  });

  it.each(['后台回读', '行内重试'])(
    '%s 的 404 在移除行和补位后只提示一次，用户操作或换代时清除',
    async (source) => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      listMock.mockResolvedValueOnce(active).mockResolvedValue(empty);
      if (source === '行内重试')
        getMock.mockRejectedValueOnce(failure('get', 'error'));
      getMock.mockRejectedValueOnce(failure('get', 'notFound'));
      const wrapper = mount(DeviceEventList);
      await flushPromises();
      deliverUpdate();
      await flushPromises();
      if (source === '行内重试') await click(wrapper, retry);
      deliverUpdate();
      vi.advanceTimersByTime(300);
      await flushPromises();
      expect(listMock).toHaveBeenCalledTimes(2);
      expect(getMock).toHaveBeenCalledTimes(source === '行内重试' ? 2 : 1);
      expect(wrapper.find('.drawer-stub').exists()).toBe(false);
      expect(wrapper.text()).toContain('当前筛选下暂无事件');
      expect(wrapper.text()).not.toContain('门口摄像机');
      expect(wrapper.text().match(/事件不存在/g)).toHaveLength(1);
      expect(wrapper.get('.event-table-card [role="alert"]').text()).toContain(
        '事件不存在',
      );
      if (source === '行内重试') {
        await click(wrapper, refresh);
      } else {
        changeSession();
        access.accessCodes = [...access.accessCodes];
        await flushPromises();
      }
      expect(wrapper.text()).not.toContain('事件不存在');
      expect(wrapper.text()).toContain('当前筛选下暂无事件');
    },
  );

  it('列表与抽屉共享回读收到 404 时只由抽屉提示，不向列表重复播报', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const missing = Promise.withResolvers<DeviceEventApi.DeviceEventVO>();
    listMock.mockResolvedValueOnce(active).mockResolvedValue(empty);
    getMock.mockReturnValueOnce(missing.promise);
    const wrapper = mount(DeviceEventList);
    await flushPromises();
    await click(wrapper, open);
    deliverUpdate();
    missing.reject(failure('get', 'notFound'));
    await flushPromises();
    vi.advanceTimersByTime(300);
    await flushPromises();
    expect(getMock).toHaveBeenCalledOnce();
    expect(wrapper.get('.drawer-stub').text()).toContain('事件不存在');
    expect(wrapper.text().match(/事件不存在/g)).toHaveLength(1);
    closeTestDrawer();
    await flushPromises();
    expect(wrapper.text()).not.toContain('事件不存在');
  });

  it('抽屉详情从 500 恢复至 v3，关闭后焦点回到重绘后的同一行详情', async () => {
    listMock.mockResolvedValueOnce(active).mockResolvedValue(ended);
    getMock.mockRejectedValueOnce(failure('get', 'error'));
    const wrapper = mount(DeviceEventList, { attachTo: document.body });
    await flushPromises();
    await click(wrapper, open);
    expect(wrapper.get('.drawer-stub').text()).toContain('更新待确认');
    FakeEventSource.last().emit('open');
    await flushPromises();
    expect(wrapper.get('.drawer-stub').text()).toContain('v3');
    expect(wrapper.get('.drawer-stub').text()).not.toContain('更新待确认');
    closeTestDrawer();
    await flushPromises();
    const trigger = wrapper.get('tbody button');
    expect(trigger.text()).toMatch(open);
    expect(document.activeElement === trigger.element).toBe(true);
  });

  it('切换筛选后，旧列表与旧详情即使忽略取消也不能回填', async () => {
    const latePage =
      Promise.withResolvers<DeviceEventApi.DeviceEventPageResp>();
    const lateDetail = Promise.withResolvers<DeviceEventApi.DeviceEventVO>();
    listMock
      .mockResolvedValueOnce(active)
      .mockReturnValueOnce(latePage.promise)
      .mockResolvedValueOnce(empty);
    getMock.mockReturnValueOnce(lateDetail.promise);
    const wrapper = mount(DeviceEventList);
    await flushPromises();
    deliverUpdate();
    await click(wrapper, refresh);
    await wrapper
      .get('input[placeholder="输入设备编号"]')
      .setValue('34020000001320000099');
    await wrapper.find('form').trigger('submit');
    await flushPromises();
    expect(listMock.mock.calls[1]?.[1].signal.aborted).toBe(true);
    expect(getMock.mock.calls[0]?.[1].signal.aborted).toBe(true);
    latePage.resolve(active);
    lateDetail.resolve(detail);
    await flushPromises();
    expect(wrapper.text()).toContain('当前筛选下暂无事件');
    expect(wrapper.text()).not.toContain('门口摄像机');
  });
});

describe('事件页焦点与在途回读', () => {
  beforeEach(() => {
    typesMock.mockResolvedValue(types);
    listMock.mockResolvedValue(active);
    getMock.mockRejectedValueOnce(failure('get', 'error'));
  });

  async function beginRowRetry() {
    const held = Promise.withResolvers<DeviceEventApi.DeviceEventVO>();
    getMock.mockReturnValueOnce(held.promise);
    const wrapper = mount(DeviceEventList, { attachTo: document.body });
    await flushPromises();
    deliverUpdate();
    await flushPromises();
    const button = wrapper.get<HTMLButtonElement>('tbody [role=status] button');
    button.element.focus();
    await button.trigger('click');
    expect(getMock).toHaveBeenCalledTimes(2);
    expect(document.activeElement === button.element).toBe(true);
    return { held, wrapper };
  }

  it('行内重试确认 v3 后聚焦同一行详情', async () => {
    const { held, wrapper } = await beginRowRetry();
    held.resolve(detail);
    await flushPromises();
    expect(wrapper.find('tbody [role=status]').exists()).toBe(false);
    expect(wrapper.get('tbody').text()).toContain('v3');
    expect(
      document.activeElement === wrapper.get('[data-event-detail]').element,
    ).toBe(true);
  });

  it('行内重试返回 404 后聚焦刷新', async () => {
    const { held, wrapper } = await beginRowRetry();
    held.reject(failure('get', 'notFound'));
    await flushPromises();
    expect(wrapper.find('tbody [role=status]').exists()).toBe(false);
    expect(wrapper.text()).toContain('事件不存在');
    expect(
      document.activeElement ===
        wrapper.get('.event-status-strip button').element,
    ).toBe(true);
  });

  it('行内重试在途时用户移焦，回读完成不抢焦点', async () => {
    const { held, wrapper } = await beginRowRetry();
    const input = wrapper.get<HTMLInputElement>('.filter-grid input');
    input.element.focus();
    held.resolve(detail);
    await flushPromises();
    expect(wrapper.find('tbody [role=status]').exists()).toBe(false);
    expect(wrapper.get('tbody').text()).toContain('v3');
    expect(document.activeElement === input.element).toBe(true);
  });

  it('同令牌换代时取消行内重试，不把焦点带到新会话', async () => {
    const { held, wrapper } = await beginRowRetry();
    changeSession();
    access.accessCodes = [...access.accessCodes];
    await flushPromises();
    expect(getMock.mock.calls[1]?.[1].signal.aborted).toBe(true);
    expect(wrapper.get('tbody').text()).toContain('v2');
    expect(document.activeElement === document.body).toBe(true);
    const input = wrapper.get<HTMLInputElement>('.filter-grid input');
    input.element.focus();
    held.resolve(detail);
    await flushPromises();
    expect(wrapper.find('tbody [role=status]').exists()).toBe(false);
    expect(wrapper.get('tbody').text()).toContain('v2');
    expect(document.activeElement === input.element).toBe(true);
  });

  it('行内重试收到 403 后不再展示重试和刷新', async () => {
    const { held, wrapper } = await beginRowRetry();
    held.reject(failure('get', 'forbidden'));
    await flushPromises();
    expect(wrapper.find('tbody [role=status]').exists()).toBe(false);
    expect(wrapper.text()).toContain('请联系管理员核对站点和资源授权');
    expect(wrapper.find('.event-status-strip').exists()).toBe(false);
    expect(FakeEventSource.last().closed).toBe(true);
  });

  it('缓存停用时解除抽屉隔离，恢复权限后晚到详情不改变焦点', async () => {
    const held = Promise.withResolvers<DeviceEventApi.DeviceEventVO>();
    getMock.mockReset().mockReturnValueOnce(held.promise);
    const showing = ref(true);
    const wrapper = mount(
      {
        setup: () => () =>
          h(KeepAlive, null, {
            default: () => (showing.value ? h(DeviceEventList) : null),
          }),
      },
      { attachTo: document.body },
    );
    await flushPromises();
    const trigger = wrapper.get<HTMLButtonElement>('[data-event-detail]');
    trigger.element.focus();
    await trigger.trigger('click');
    expect(
      wrapper.get('.device-event-page').element.hasAttribute('inert'),
    ).toBe(true);
    showing.value = false;
    await flushPromises();
    expect(getMock.mock.calls[0]?.[1].signal.aborted).toBe(true);
    showing.value = true;
    await flushPromises();
    expect(
      wrapper.get('.device-event-page').element.hasAttribute('inert'),
    ).toBe(false);
    const input = wrapper.get<HTMLInputElement>('.filter-grid input');
    input.element.focus();
    held.resolve(detail);
    await flushPromises();
    expect(document.activeElement === input.element).toBe(true);
    expect(wrapper.find('.drawer-stub').exists()).toBe(false);
    expect(wrapper.get('tbody').text()).toContain('v2');
  });
});
