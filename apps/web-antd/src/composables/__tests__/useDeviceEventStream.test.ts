import { mount } from '@vue/test-utils';
import { defineComponent, h } from 'vue';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { changeSession } from '#/api/session';

import {
  DEVICE_EVENT_SSE_TOPICS_PARAM,
  parseDeviceEventSseFrame,
  useDeviceEventStream,
} from '../useDeviceEventStream';

vi.mock('@vben/hooks', () => ({
  useAppConfig: () => ({ apiURL: '/api' }),
}));

let mockAccessToken: null | string = 'tkn-v1';

vi.mock('@vben/stores', () => ({
  useAccessStore: () => ({
    get accessToken() {
      return mockAccessToken;
    },
  }),
}));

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

function mountStream(options?: Parameters<typeof useDeviceEventStream>[0]) {
  let api!: ReturnType<typeof useDeviceEventStream>;
  const wrapper = mount(
    defineComponent({
      setup() {
        api = useDeviceEventStream(options);
        return () => h('div');
      },
    }),
  );
  return { api, wrapper };
}

beforeEach(() => {
  FakeEventSource.reset();
  mockAccessToken = 'tkn-v1';
  vi.stubGlobal('EventSource', FakeEventSource);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('parseDeviceEventSseFrame —— 严格原生帧解析与交叉一致校验', () => {
  it('解析合法的 event.created、event.updated 与带空 data: 的 ping', () => {
    const created = parseDeviceEventSseFrame(
      'event.created',
      'evt-1:1',
      '{"eventId":"evt-1","eventType":"motion.detected","revision":"1"}',
    );
    expect(created).toEqual({
      frame: {
        eventId: 'evt-1',
        eventType: 'motion.detected',
        lastEventId: 'evt-1:1',
        revision: '1',
        revisionBigInt: 1n,
        type: 'event.created',
      },
      ok: true,
    });

    const updated = parseDeviceEventSseFrame(
      'event.updated',
      'evt-1:9007199254740993',
      '{"eventId":"evt-1","eventType":"motion.detected","revision":"9007199254740993"}',
    );
    expect(updated).toEqual({
      frame: {
        eventId: 'evt-1',
        eventType: 'motion.detected',
        lastEventId: 'evt-1:9007199254740993',
        revision: '9007199254740993',
        revisionBigInt: 9_007_199_254_740_993n,
        type: 'event.updated',
      },
      ok: true,
    });

    const ping = parseDeviceEventSseFrame('ping', '', '');
    expect(ping).toEqual({ frame: { type: 'ping' }, ok: true });
  });

  it('拒绝非法 ping、未知 event、缺失/多冒号 id、坏 JSON、多行/多余字段及 id 与 data 不一致', () => {
    const invalidFrames: Array<
      [string, string | undefined, string | undefined]
    > = [
      ['ping', '', '{"unexpected":1}'],
      [
        'alarm.new',
        'evt-1:1',
        '{"eventId":"evt-1","eventType":"motion.detected","revision":"1"}',
      ],
      [
        'event.created',
        '',
        '{"eventId":"evt-1","eventType":"motion.detected","revision":"1"}',
      ],
      [
        'event.created',
        'evt-1:1:extra',
        '{"eventId":"evt-1","eventType":"motion.detected","revision":"1"}',
      ],
      [
        'event.created',
        'evt-1:0',
        '{"eventId":"evt-1","eventType":"motion.detected","revision":"0"}',
      ],
      [
        'event.created',
        'evt-1:01',
        '{"eventId":"evt-1","eventType":"motion.detected","revision":"01"}',
      ],
      ['event.created', 'evt-1:1', 'not-json'],
      [
        'event.created',
        'evt-1:1',
        '{"eventId":"evt-1",\n"eventType":"motion.detected","revision":"1"}',
      ],
      [
        'event.created',
        'evt-1:1',
        '{"eventId":"evt-2","eventType":"motion.detected","revision":"1"}',
      ],
      [
        'event.created',
        'evt-1:2',
        '{"eventId":"evt-1","eventType":"motion.detected","revision":"1"}',
      ],
      [
        'event.created',
        'evt-1:1',
        '{"eventId":"evt-1","eventType":"other.type","revision":"1"}',
      ],
      [
        'event.created',
        'evt-1:1',
        '{"eventId":"evt-1","eventType":"motion.detected","revision":"1","status":"ENDED"}',
      ],
    ];
    for (const [name, id, data] of invalidFrames) {
      const parsed = parseDeviceEventSseFrame(name, id, data);
      expect(parsed.ok).toBe(false);
    }
  });
});

describe('useDeviceEventStream —— 精确主题、代次隔离、去重与熔断', () => {
  it('精确发送 topics=event.created,event.updated 与 token，绝不压缩为 topics=event', () => {
    const { api } = mountStream({ autoConnect: false });
    api.connect();

    expect(FakeEventSource.instances).toHaveLength(1);
    const es = FakeEventSource.last();
    const url = new URL(es.url, 'http://localhost');
    expect(url.pathname).toBe('/api/api/v1/stream/events');
    expect(url.searchParams.get('topics')).toBe(DEVICE_EVENT_SSE_TOPICS_PARAM);
    expect(url.searchParams.get('topics')).toBe('event.created,event.updated');
    expect(url.searchParams.get('token')).toBe('tkn-v1');
    expect([...url.searchParams.keys()].toSorted()).toEqual([
      'token',
      'topics',
    ]);
  });

  it('无 token 或无权限（canSubscribe=false）时不建连', () => {
    const { api } = mountStream({
      autoConnect: false,
      canSubscribe: () => false,
    });
    api.connect();
    expect(FakeEventSource.instances).toHaveLength(0);

    mockAccessToken = null;
    const { api: noTokenApi } = mountStream({ autoConnect: false });
    noTokenApi.connect();
    expect(FakeEventSource.instances).toHaveLength(0);
  });

  it('去重、BigInt 版本比较、revision gap 检出与多 eventId 乱序隔离', () => {
    const received: Array<{ eventId: string; gap: boolean; revision: string }> =
      [];
    const { api } = mountStream({
      autoConnect: false,
      onEvent(frame, meta) {
        received.push({
          eventId: frame.eventId,
          gap: meta.gap,
          revision: frame.revision,
        });
      },
    });
    api.seedConfirmedRevisions([
      { eventId: 'evt-a', revision: '2' },
      { eventId: 'evt-b', revision: '1' },
    ]);
    api.connect();
    const es = FakeEventSource.last();
    es.emit('open');

    // 低版本/等版本丢弃
    es.emit('event.updated', {
      data: '{"eventId":"evt-a","eventType":"motion.detected","revision":"2"}',
      lastEventId: 'evt-a:2',
    });
    // BigInt "10" > "2" 且存在 gap（2 -> 10）
    es.emit('event.updated', {
      data: '{"eventId":"evt-a","eventType":"motion.detected","revision":"10"}',
      lastEventId: 'evt-a:10',
    });
    // 相同 key 重复帧只消费一次
    es.emit('event.updated', {
      data: '{"eventId":"evt-a","eventType":"motion.detected","revision":"10"}',
      lastEventId: 'evt-a:10',
    });
    // 另一个 eventId（evt-b）独立维护版本（1 -> 2 无 gap）
    es.emit('event.updated', {
      data: '{"eventId":"evt-b","eventType":"motion.detected","revision":"2"}',
      lastEventId: 'evt-b:2',
    });
    // ping 仅更新心跳，不触发 onEvent
    es.emit('ping', { data: '' });

    expect(received).toEqual([
      { eventId: 'evt-a', gap: true, revision: '10' },
      { eventId: 'evt-b', gap: false, revision: '2' },
    ]);
    expect(api.lastEventId.value).toBe('evt-b:2');
    expect(api.lastPingAt.value).toBeTypeOf('number');
  });

  it('连接代次与会话变更隔离旧 EventSource 回调，且卸载时彻底释放', () => {
    const onEvent = vi.fn();
    const { api, wrapper } = mountStream({ autoConnect: false, onEvent });
    api.connect();
    const first = FakeEventSource.last();
    first.emit('open');

    // 重新建连后，旧连接的迟到帧必须忽略
    api.connect();
    const second = FakeEventSource.last();
    expect(first.closed).toBe(true);
    first.emit('event.created', {
      data: '{"eventId":"evt-old","eventType":"motion.detected","revision":"1"}',
      lastEventId: 'evt-old:1',
    });
    expect(onEvent).not.toHaveBeenCalled();

    // 会话切换后，旧会话的 EventSource 回调忽略并自动关闭
    changeSession();
    second.emit('event.created', {
      data: '{"eventId":"evt-stale-session","eventType":"motion.detected","revision":"1"}',
      lastEventId: 'evt-stale-session:1',
    });
    expect(onEvent).not.toHaveBeenCalled();
    expect(second.closed).toBe(true);

    // 卸载清理
    api.connect();
    const third = FakeEventSource.last();
    wrapper.unmount();
    expect(third.closed).toBe(true);
  });

  it('断连指数退避、重连触发 onReconnect、连续失败触发健康探测及 401/403 熔断', () => {
    vi.useFakeTimers();
    const onReconnect = vi.fn();
    const onHealthProbe = vi.fn();
    const { api } = mountStream({
      autoConnect: false,
      healthProbeThreshold: 2,
      onHealthProbe,
      onReconnect,
    });

    api.connect();
    FakeEventSource.last().emit('open');
    expect(onReconnect).not.toHaveBeenCalled();

    // 第 1 次断线：1s 后重连
    FakeEventSource.last().emit('error');
    expect(api.status.value).toBe('reconnecting');
    vi.advanceTimersByTime(999);
    expect(FakeEventSource.instances).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(FakeEventSource.instances).toHaveLength(2);

    // 重连成功 -> 触发 onReconnect 并重置退避
    FakeEventSource.last().emit('open');
    expect(onReconnect).toHaveBeenCalledTimes(1);

    // 连续 2 次断线 -> 触发健康探测，随后 401/403 熔断停止后续重连
    FakeEventSource.last().emit('error');
    vi.advanceTimersByTime(1000);
    FakeEventSource.last().emit('error');
    expect(onHealthProbe).toHaveBeenCalledTimes(1);

    api.tripAuthCircuitBreaker('forbidden');
    expect(api.status.value).toBe('closed');
    const countAfterTrip = FakeEventSource.instances.length;
    vi.advanceTimersByTime(60_000);
    expect(FakeEventSource.instances).toHaveLength(countAfterTrip);
  });
});

it('每次打开仅通知一次，旧连接在退避中发来的 open 和 error 均无效', () => {
  vi.useFakeTimers();
  const onReady = vi.fn();
  const { api, wrapper } = mountStream({ onReady });
  api.connect();
  const first = FakeEventSource.last();
  first.emit('open');
  first.emit('open');
  expect(onReady).toHaveBeenCalledOnce();
  first.emit('error');
  first.emit('open');
  first.emit('error');
  expect(api.status.value).toBe('reconnecting');
  expect(onReady).toHaveBeenCalledOnce();
  vi.advanceTimersByTime(1000);
  expect(FakeEventSource.instances).toHaveLength(2);
  FakeEventSource.last().emit('open');
  expect(onReady).toHaveBeenCalledTimes(2);
  wrapper.unmount();
});

it('退避 1/2/4/8/16/30 秒封顶，连续失败定期探测权限', () => {
  vi.useFakeTimers();
  const onHealthProbe = vi.fn();
  const { api, wrapper } = mountStream({ onHealthProbe });
  api.connect();
  for (const seconds of [1, 2, 4, 8, 16, 30, 30]) {
    const count = FakeEventSource.instances.length;
    FakeEventSource.last().emit('error');
    vi.advanceTimersByTime(seconds * 1000 - 1);
    expect(FakeEventSource.instances).toHaveLength(count);
    vi.advanceTimersByTime(1);
    expect(FakeEventSource.instances).toHaveLength(count + 1);
  }
  expect(onHealthProbe).toHaveBeenCalledTimes(2);
  wrapper.unmount();
});
