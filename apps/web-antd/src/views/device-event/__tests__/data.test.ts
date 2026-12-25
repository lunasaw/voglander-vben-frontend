import type { DeviceEventApi } from '#/api/device-event';

import { describe, expect, it } from 'vitest';

import {
  applyDetailUpdate,
  compareRevision,
  dedupePageEvents,
  formatDurationMs,
  formatEventTime,
  getEventModeLabel,
  getEventStatusMeta,
  getTimeSourceLabel,
  isValidModeStatus,
  parseRevision,
  removeEventById,
} from '../data';

function makeEvent(
  overrides: Partial<DeviceEventApi.DeviceEventVO> = {},
): DeviceEventApi.DeviceEventVO {
  return {
    channelId: '34020000001320000001',
    channelName: '主码流',
    description: null,
    deviceId: '34020000001320000011',
    deviceName: '门口摄像机',
    durationMs: null,
    endedTime: null,
    eventId: '6f5a0e2b49d246a0b6ebf5f8899b3a11',
    eventMode: 'DURATION',
    eventName: '移动侦测',
    eventType: 'motion.detected',
    lastObservedTime: 1_767_258_003_000,
    occurredTime: 1_767_258_003_000,
    originalType:
      'ONVIF/http://www.onvif.org/ver10/topics/RuleEngine/CellMotionDetector/Motion',
    protocol: 'ONVIF',
    receivedTime: 1_767_258_003_050,
    revision: '1',
    sourceKey:
      '3f497f295c1720f7ef33210db5bba8fd8ce1a124ac287a7c04f2c92051ffbb39',
    sourceLevel: null,
    sourceType: 'DEVICE',
    status: 'ACTIVE',
    timeSource: 'DEVICE',
    updatedTime: 1_767_258_003_050,
    ...overrides,
  };
}

describe('parseRevision & compareRevision —— BigInt 十进制正整数比较', () => {
  it('按整数比较而非字典序，并支持超出 MAX_SAFE_INTEGER 的 64 位版本', () => {
    expect(parseRevision('1')).toBe(1n);
    expect(parseRevision('9007199254740993')).toBe(9_007_199_254_740_993n);
    expect(compareRevision('2', '10')).toBe(-1);
    expect(compareRevision('10', '2')).toBe(1);
    expect(compareRevision('10', '10')).toBe(0);
    expect(compareRevision('9007199254740993', '9007199254740992')).toBe(1);
  });

  it('拒绝 0、前导零、负数、小数、空白及非字符串', () => {
    for (const bad of ['0', '01', '-1', '1.5', ' 1', '', '1e2', 1, null]) {
      expect(parseRevision(bad)).toBeNull();
    }
    expect(() => compareRevision('01', '2')).toThrow(
      /Invalid revision comparison/,
    );
  });
});

describe('formatEventTime & formatDurationMs —— 保留 0/负数且不本地推算时长', () => {
  it('保留 0 毫秒与负 Unix 毫秒为合法时间，仅 null/undefined/非法值返回 "-"', () => {
    expect(formatEventTime(0)).not.toBe('-');
    expect(formatEventTime(-86_400_000)).not.toBe('-');
    expect(formatEventTime(1_767_258_003_000)).not.toBe('-');
    expect(formatEventTime(null)).toBe('-');
    expect(formatEventTime(undefined)).toBe('-');
    expect(formatEventTime(Number.NaN)).toBe('-');
  });

  it('仅格式化服务端返回的非负整数 durationMs，null（含 ACTIVE/UNKNOWN/回拨 ENDED）返回 "-"', () => {
    expect(formatDurationMs(null)).toBe('-');
    expect(formatDurationMs(undefined)).toBe('-');
    expect(formatDurationMs(-1)).toBe('-');
    expect(formatDurationMs(0)).toBe('0ms');
    expect(formatDurationMs(750)).toBe('750ms');
    expect(formatDurationMs(6000)).toBe('6s');
    expect(formatDurationMs(65_000)).toBe('1m 5s');
    expect(formatDurationMs(3_661_000)).toBe('1h 1m 1s');
  });
});

describe('isValidModeStatus 与标签辅助', () => {
  it('严格校验 INSTANT/DURATION 与状态组合', () => {
    expect(isValidModeStatus('INSTANT', 'OCCURRED')).toBe(true);
    expect(isValidModeStatus('INSTANT', 'ACTIVE')).toBe(false);
    expect(isValidModeStatus('DURATION', 'ACTIVE')).toBe(true);
    expect(isValidModeStatus('DURATION', 'ENDED')).toBe(true);
    expect(isValidModeStatus('DURATION', 'UNKNOWN')).toBe(true);
    expect(isValidModeStatus('DURATION', 'OCCURRED')).toBe(false);
  });

  it('提供完整中文展示文案', () => {
    expect(getEventStatusMeta('OCCURRED').label).toBe('已发生');
    expect(getEventStatusMeta('ACTIVE').label).toBe('进行中');
    expect(getEventStatusMeta('ENDED').label).toBe('已结束');
    expect(getEventStatusMeta('UNKNOWN').label).toBe('状态未知');
    expect(getEventModeLabel('INSTANT')).toBe('瞬时');
    expect(getEventModeLabel('DURATION')).toBe('持续');
    expect(getTimeSourceLabel('DEVICE')).toBe('设备时间');
    expect(getTimeSourceLabel('RECEIVED')).toBe('平台接收时间');
  });
});

describe('dedupePageEvents & applyDetailUpdate —— 保持服务端纳秒顺序与 E26 隔离', () => {
  it('按 eventId 去重且完全保持服务端原始顺序（同毫秒不做客户端重排）', () => {
    // 模拟两条事件落在同一毫秒，但服务端按内部纳秒将 eventId='aaa' 排在 'zzz' 之前
    const newerNano = makeEvent({
      eventId: 'aaa00000000000000000000000000001',
      occurredTime: 1_767_258_003_000,
      revision: '1',
    });
    const olderNano = makeEvent({
      eventId: 'zzz00000000000000000000000000002',
      occurredTime: 1_767_258_003_000,
      revision: '1',
    });
    const newerNanoRev2 = makeEvent({
      eventId: 'aaa00000000000000000000000000001',
      occurredTime: 1_767_258_003_000,
      revision: '2',
      status: 'ENDED',
    });

    const result = dedupePageEvents([newerNano, olderNano, newerNanoRev2]);
    expect(result.map((item) => item.eventId)).toEqual([
      'aaa00000000000000000000000000001',
      'zzz00000000000000000000000000002',
    ]);
    expect(result[0]?.revision).toBe('2');
    expect(result[0]?.status).toBe('ENDED');
  });

  it('applyDetailUpdate 仅接受更高 revision，且 E26 场景下更新 A 不影响同源 B', () => {
    const eventA = makeEvent({
      eventId: 'event-a',
      revision: '2',
      status: 'UNKNOWN',
    });
    const eventB = makeEvent({
      eventId: 'event-b',
      revision: '1',
      status: 'ACTIVE',
    });

    // 旧版/同版 detail 忽略
    const staleA = makeEvent({
      eventId: 'event-a',
      revision: '2',
      status: 'ENDED',
    });
    expect(applyDetailUpdate([eventA, eventB], staleA)).toEqual([
      eventA,
      eventB,
    ]);

    // 更高版本（含回拨导致 endedTime=null、durationMs=null 的 ENDED）仅原地更新 A，保持 B 为 ACTIVE
    const endedA = makeEvent({
      durationMs: null,
      endedTime: null,
      eventId: 'event-a',
      revision: '3',
      status: 'ENDED',
    });
    const next = applyDetailUpdate([eventA, eventB], endedA);
    expect(next[0]?.status).toBe('ENDED');
    expect(next[0]?.revision).toBe('3');
    expect(next[0]?.endedTime).toBeNull();
    expect(next[0]?.durationMs).toBeNull();
    expect(next[1]).toEqual(eventB);
  });

  it('removeEventById 仅移除指定 404 事件', () => {
    const a = makeEvent({ eventId: 'a' });
    const b = makeEvent({ eventId: 'b' });
    expect(removeEventById([a, b], 'a')).toEqual([b]);
    expect(removeEventById([a, b], 'missing')).toEqual([a, b]);
  });
});
