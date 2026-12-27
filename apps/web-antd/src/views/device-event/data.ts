import type { DeviceEventApi } from '#/api/device-event';

import {
  DEVICE_EVENT_MAX_TIME_MS,
  DEVICE_EVENT_MIN_TIME_MS,
} from '#/api/device-event';

const POSITIVE_DECIMAL_RE = /^[1-9]\d*$/;

export interface EventStatusMeta {
  color: string;
  label: string;
}

const STATUS_META: Record<DeviceEventApi.EventStatus, EventStatusMeta> = {
  ACTIVE: { color: 'processing', label: '进行中' },
  ENDED: { color: 'success', label: '已结束' },
  OCCURRED: { color: 'blue', label: '已发生' },
  UNKNOWN: { color: 'warning', label: '状态未知' },
};

const MODE_LABELS: Record<DeviceEventApi.EventMode, string> = {
  DURATION: '持续',
  INSTANT: '瞬时',
};

const TIME_SOURCE_LABELS: Record<DeviceEventApi.TimeSource, string> = {
  DEVICE: '设备时间',
  RECEIVED: '平台接收时间',
};

/** 校验并解析契约十进制正整数 revision 为 BigInt，非法值返回 null。 */
export function parseRevision(value: unknown): bigint | null {
  if (typeof value !== 'string' || !POSITIVE_DECIMAL_RE.test(value)) {
    return null;
  }
  return BigInt(value);
}

/** 使用 BigInt 比较两条合法十进制正整数 revision，禁止字典序比较。 */
export function compareRevision(a: string, b: string): -1 | 0 | 1 {
  const left = parseRevision(a);
  const right = parseRevision(b);
  if (left === null || right === null) {
    throw new TypeError(`Invalid revision comparison: "${a}" vs "${b}"`);
  }
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

/** 校验 eventMode 与 status 契约组合是否合法。 */
export function isValidModeStatus(
  mode: DeviceEventApi.EventMode,
  status: DeviceEventApi.EventStatus,
): boolean {
  if (mode === 'INSTANT') return status === 'OCCURRED';
  return status === 'ACTIVE' || status === 'ENDED' || status === 'UNKNOWN';
}

/**
 * 格式化契约 Unix 毫秒时间戳。
 * 保留 0 与合法负毫秒（1970 年前），仅 null / undefined / 非法值返回 "-"。
 */
export function formatEventTime(
  ms: null | number | undefined,
  locale?: string,
): string {
  if (
    typeof ms !== 'number' ||
    !Number.isFinite(ms) ||
    ms < DEVICE_EVENT_MIN_TIME_MS ||
    ms > DEVICE_EVENT_MAX_TIME_MS
  ) {
    return '-';
  }
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) {
    return '-';
  }
  return locale ? date.toLocaleString(locale) : date.toLocaleString();
}

/**
 * 仅格式化服务端已计算的 durationMs。
 * 不本地推导活动时长；null / undefined / 负数均显示 "-"。
 */
export function formatDurationMs(
  durationMs: null | number | undefined,
): string {
  if (
    typeof durationMs !== 'number' ||
    !Number.isSafeInteger(durationMs) ||
    durationMs < 0
  ) {
    return '-';
  }
  if (durationMs < 1000) {
    return `${durationMs}ms`;
  }
  const totalSeconds = Math.floor(durationMs / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const parts: string[] = [];
  if (hours > 0) parts.push(`${hours}h`);
  if (minutes > 0) parts.push(`${minutes}m`);
  if (seconds > 0 || parts.length === 0) parts.push(`${seconds}s`);
  return parts.join(' ');
}

export function getEventStatusMeta(
  status: DeviceEventApi.EventStatus,
): EventStatusMeta {
  return STATUS_META[status];
}

export function getEventModeLabel(mode: DeviceEventApi.EventMode): string {
  return MODE_LABELS[mode];
}

export function getTimeSourceLabel(
  timeSource: DeviceEventApi.TimeSource,
): string {
  return TIME_SOURCE_LABELS[timeSource];
}

/**
 * 按 eventId 去重并严格保持服务端返回的纳秒级排序顺序。
 * 同一 eventId 重复出现时保留更高 revision（放在首次出现的位置），不做客户端毫秒重排。
 */
export function dedupePageEvents(
  items: readonly DeviceEventApi.DeviceEventVO[],
): DeviceEventApi.DeviceEventVO[] {
  const indexById = new Map<string, number>();
  const result: DeviceEventApi.DeviceEventVO[] = [];

  for (const item of items) {
    const existingIndex = indexById.get(item.eventId);
    if (existingIndex === undefined) {
      indexById.set(item.eventId, result.length);
      result.push(item);
      continue;
    }
    const existing = result[existingIndex];
    if (!existing) {
      continue;
    }
    const nextRev = parseRevision(item.revision);
    const prevRev = parseRevision(existing.revision);
    if (nextRev !== null && (prevRev === null || nextRev > prevRev)) {
      result[existingIndex] = item;
    }
  }

  return result;
}

/**
 * 使用 HTTP 详情回读结果原地更新列表中的对应事件：
 * - 仅接受严格更高的 revision（BigInt 比较），拒绝旧版回退；
 * - 仅修改匹配的 eventId，不影响同来源并存的其他事件（E26）。
 */
export function applyDetailUpdate(
  rows: readonly DeviceEventApi.DeviceEventVO[],
  detail: DeviceEventApi.DeviceEventVO,
): DeviceEventApi.DeviceEventVO[] {
  const detailRev = parseRevision(detail.revision);
  if (detailRev === null) {
    return [...rows];
  }
  const index = rows.findIndex((row) => row.eventId === detail.eventId);
  if (index === -1) {
    return [...rows];
  }
  const current = rows[index];
  if (!current) {
    return [...rows];
  }
  const currentRev = parseRevision(current.revision);
  if (currentRev !== null && detailRev <= currentRev) {
    return [...rows];
  }
  const next = [...rows];
  next[index] = detail;
  return next;
}

/** 详情返回 404 时从本地列表中移除对应 eventId。 */
export function removeEventById(
  rows: readonly DeviceEventApi.DeviceEventVO[],
  eventId: string,
): DeviceEventApi.DeviceEventVO[] {
  if (!rows.some((row) => row.eventId === eventId)) {
    return [...rows];
  }
  return rows.filter((row) => row.eventId !== eventId);
}
