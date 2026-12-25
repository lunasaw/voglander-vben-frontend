import type { RequestClientConfig } from '@vben/request';

import type { ApiRequestErrorMeta } from '#/api/request';

import {
  ApiRequestError,
  requestClient,
  toApiRequestErrorMeta,
} from '#/api/request';

export const DEVICE_EVENT_MIN_PAGE = 1;
export const DEVICE_EVENT_MAX_PAGE = 100_000;
export const DEVICE_EVENT_MIN_SIZE = 1;
export const DEVICE_EVENT_MAX_SIZE = 100;
export const DEVICE_EVENT_MAX_ID_LENGTH = 64;
export const DEVICE_EVENT_MIN_TIME_MS = -62_135_596_800_000;
export const DEVICE_EVENT_MAX_TIME_MS = 253_402_300_799_999;

const ALLOWED_PROTOCOLS = new Set<DeviceEventApi.Protocol>([
  'GB28181',
  'ONVIF',
]);
const ALLOWED_EVENT_TYPES = new Set<DeviceEventApi.EventType>([
  'motion.detected',
]);
const ALLOWED_EVENT_MODES = new Set<DeviceEventApi.EventMode>([
  'DURATION',
  'INSTANT',
]);
const ALLOWED_STATUSES = new Set<DeviceEventApi.EventStatus>([
  'ACTIVE',
  'ENDED',
  'OCCURRED',
  'UNKNOWN',
]);
const ALLOWED_PAGE_KEYS = new Set([
  'channelId',
  'deviceId',
  'eventMode',
  'eventType',
  'from',
  'page',
  'protocol',
  'size',
  'status',
  'to',
]);

/**
 * 设备感知事件 V1.0 只读 HTTP API（契约 device-event-v1.0）。
 *
 * 三个端点均走 Bearer-only 鉴权与 Device:Device:Query 权限：
 * - POST /api/v1/events/page
 * - GET  /api/v1/events/{eventId}
 * - GET  /api/v1/events/types
 */
export namespace DeviceEventApi {
  export type Protocol = 'GB28181' | 'ONVIF';
  export type EventType = 'motion.detected';
  export type EventMode = 'DURATION' | 'INSTANT';
  export type EventStatus = 'ACTIVE' | 'ENDED' | 'OCCURRED' | 'UNKNOWN';
  export type SourceType = 'DEVICE';
  export type TimeSource = 'DEVICE' | 'RECEIVED';

  /** 列表项与详情共享的 23 个契约线字段。 */
  export interface DeviceEventVO {
    channelId: null | string;
    channelName: null | string;
    description: null | string;
    deviceId: string;
    deviceName: null | string;
    durationMs: null | number;
    endedTime: null | number;
    eventId: string;
    eventMode: EventMode;
    eventName: string;
    eventType: EventType;
    lastObservedTime: null | number;
    occurredTime: null | number;
    originalType: string;
    protocol: Protocol;
    receivedTime: number;
    /** 正十进制整数字符串（^[1-9][0-9]*$），按 BigInt 比较。 */
    revision: string;
    sourceKey: null | string;
    sourceLevel: null | string;
    sourceType: SourceType;
    status: EventStatus;
    timeSource: TimeSource;
    updatedTime: number;
  }

  /** POST /api/v1/events/page 请求体（严禁携带资源授权字段或显式 null）。 */
  export interface DeviceEventPageReq {
    channelId?: string;
    deviceId?: string;
    eventMode?: EventMode;
    eventType?: EventType;
    from?: number;
    page?: number;
    protocol?: Protocol;
    size?: number;
    status?: EventStatus;
    to?: number;
  }

  export interface DeviceEventPageResp {
    items: DeviceEventVO[];
    page: number;
    size: number;
    total: number;
  }

  export interface DeviceEventTypeItem {
    eventName: string;
    eventType: EventType;
    modes: EventMode[];
  }

  export interface DeviceEventTypesResp {
    items: DeviceEventTypeItem[];
  }

  export interface RequestOptions {
    signal?: AbortSignal;
  }
}

export class DeviceEventValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DeviceEventValidationError';
  }
}

export type DeviceEventErrorKind =
  | 'abort'
  | 'forbidden'
  | 'invalid'
  | 'network'
  | 'notFound'
  | 'server'
  | 'timeout'
  | 'unauthorized'
  | 'unknown';

export interface DeviceEventErrorInfo {
  businessCode?: number;
  httpStatus?: number;
  kind: DeviceEventErrorKind;
  message: string;
  transport: ApiRequestErrorMeta['transport'];
}

function assertIntegerInRange(
  value: unknown,
  min: number,
  max: number,
  label: string,
): number {
  if (
    typeof value !== 'number' ||
    !Number.isSafeInteger(value) ||
    value < min ||
    value > max
  ) {
    throw new DeviceEventValidationError(
      `${label} 必须为 [${min}, ${max}] 内的整数`,
    );
  }
  return value;
}

function normalizeOptionalId(
  value: unknown,
  label: string,
): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string') {
    throw new DeviceEventValidationError(`${label} 必须为字符串`);
  }
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  if (trimmed.length > DEVICE_EVENT_MAX_ID_LENGTH) {
    throw new DeviceEventValidationError(
      `${label} 长度不能超过 ${DEVICE_EVENT_MAX_ID_LENGTH} 个字符`,
    );
  }
  return trimmed;
}

/**
 * 规范化并校验 POST /api/v1/events/page 请求体：
 * - 忽略 undefined；纯空白 deviceId/channelId 视作省略；
 * - 拒绝显式 null、未知字段、资源授权字段、超界整数与非法时间范围；
 * - 始终返回 JSON 对象（无条件时返回 {}）。
 */
export function buildDeviceEventPageBody(
  input?: DeviceEventApi.DeviceEventPageReq,
): DeviceEventApi.DeviceEventPageReq {
  if (input === undefined) return {};
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw new DeviceEventValidationError('请求体必须为 JSON 对象');
  }

  const raw = input as Record<string, unknown>;
  for (const key of Object.keys(raw)) {
    if (!ALLOWED_PAGE_KEYS.has(key)) {
      throw new DeviceEventValidationError(`不支持的筛选字段：${key}`);
    }
    if (raw[key] === null) {
      throw new DeviceEventValidationError(`字段 ${key} 不允许为 null`);
    }
  }

  const body: DeviceEventApi.DeviceEventPageReq = {};

  if (raw.page !== undefined) {
    body.page = assertIntegerInRange(
      raw.page,
      DEVICE_EVENT_MIN_PAGE,
      DEVICE_EVENT_MAX_PAGE,
      'page',
    );
  }
  if (raw.size !== undefined) {
    body.size = assertIntegerInRange(
      raw.size,
      DEVICE_EVENT_MIN_SIZE,
      DEVICE_EVENT_MAX_SIZE,
      'size',
    );
  }

  const deviceId = normalizeOptionalId(raw.deviceId, 'deviceId');
  const channelId = normalizeOptionalId(raw.channelId, 'channelId');
  if (channelId !== undefined && deviceId === undefined) {
    throw new DeviceEventValidationError('按通道筛选时必须同时指定设备 ID');
  }
  if (deviceId !== undefined) body.deviceId = deviceId;
  if (channelId !== undefined) body.channelId = channelId;

  if (raw.protocol !== undefined) {
    if (
      typeof raw.protocol !== 'string' ||
      !ALLOWED_PROTOCOLS.has(raw.protocol as DeviceEventApi.Protocol)
    ) {
      throw new DeviceEventValidationError('protocol 取值无效');
    }
    body.protocol = raw.protocol as DeviceEventApi.Protocol;
  }

  if (raw.eventType !== undefined) {
    if (
      typeof raw.eventType !== 'string' ||
      !ALLOWED_EVENT_TYPES.has(raw.eventType as DeviceEventApi.EventType)
    ) {
      throw new DeviceEventValidationError('eventType 取值无效');
    }
    body.eventType = raw.eventType as DeviceEventApi.EventType;
  }

  if (raw.eventMode !== undefined) {
    if (
      typeof raw.eventMode !== 'string' ||
      !ALLOWED_EVENT_MODES.has(raw.eventMode as DeviceEventApi.EventMode)
    ) {
      throw new DeviceEventValidationError('eventMode 取值无效');
    }
    body.eventMode = raw.eventMode as DeviceEventApi.EventMode;
  }

  if (raw.status !== undefined) {
    if (
      typeof raw.status !== 'string' ||
      !ALLOWED_STATUSES.has(raw.status as DeviceEventApi.EventStatus)
    ) {
      throw new DeviceEventValidationError('status 取值无效');
    }
    body.status = raw.status as DeviceEventApi.EventStatus;
  }

  if (raw.from !== undefined) {
    body.from = assertIntegerInRange(
      raw.from,
      DEVICE_EVENT_MIN_TIME_MS,
      DEVICE_EVENT_MAX_TIME_MS,
      'from',
    );
  }
  if (raw.to !== undefined) {
    body.to = assertIntegerInRange(
      raw.to,
      DEVICE_EVENT_MIN_TIME_MS,
      DEVICE_EVENT_MAX_TIME_MS,
      'to',
    );
  }
  if (
    body.from !== undefined &&
    body.to !== undefined &&
    body.from >= body.to
  ) {
    throw new DeviceEventValidationError('开始时间必须早于结束时间');
  }

  return body;
}

export class DeviceEventRequestError extends Error {
  readonly info: DeviceEventErrorInfo;

  constructor(info: DeviceEventErrorInfo) {
    super(info.message);
    this.name = 'DeviceEventRequestError';
    this.info = info;
  }
}

function extractNumericBusinessCode(error: unknown): number | undefined {
  const candidate = error as {
    response?: { data?: Record<string, unknown> };
  };
  const rawCode = candidate?.response?.data?.code;
  if (typeof rawCode === 'number' && Number.isSafeInteger(rawCode)) {
    return rawCode;
  }
  if (typeof rawCode === 'string' && /^\d+$/.test(rawCode.trim())) {
    return Number(rawCode.trim());
  }
  return undefined;
}

/** 统一分类设备感知事件 HTTP 与本地校验错误（兼容数值型 AjaxResult.code 与 msg）。 */
export function classifyDeviceEventError(error: unknown): DeviceEventErrorInfo {
  if (error instanceof DeviceEventRequestError) {
    return error.info;
  }
  if (error instanceof DeviceEventValidationError) {
    return {
      kind: 'invalid',
      message: error.message,
      transport: 'unknown',
    };
  }

  const meta =
    error instanceof ApiRequestError
      ? error.meta
      : toApiRequestErrorMeta(error);

  if (meta.transport === 'abort') {
    return { kind: 'abort', message: meta.message, transport: 'abort' };
  }
  if (meta.transport === 'timeout') {
    return { kind: 'timeout', message: meta.message, transport: 'timeout' };
  }
  if (meta.transport === 'network') {
    return { kind: 'network', message: meta.message, transport: 'network' };
  }

  const parsedCode =
    extractNumericBusinessCode(error) ??
    (meta.businessCode !== undefined && /^\d+$/.test(meta.businessCode)
      ? Number(meta.businessCode)
      : undefined);
  const httpStatus = meta.httpStatus;

  let kind: DeviceEventErrorKind = 'unknown';
  if (httpStatus === 400 || parsedCode === 600_001) {
    kind = 'invalid';
  } else if (httpStatus === 401 || parsedCode === 401) {
    kind = 'unauthorized';
  } else if (httpStatus === 403 || parsedCode === 403) {
    kind = 'forbidden';
  } else if (httpStatus === 404 || parsedCode === 404) {
    kind = 'notFound';
  } else if (
    (httpStatus !== undefined && httpStatus >= 500) ||
    parsedCode === 500
  ) {
    kind = 'server';
  }

  return {
    businessCode: parsedCode,
    httpStatus,
    kind,
    message: meta.message,
    transport: meta.transport,
  };
}

async function requestDeviceEvent<T>(
  url: string,
  config: RequestClientConfig,
): Promise<T> {
  try {
    const requestConfig: RequestClientConfig & { url: string } = {
      ...config,
      suppressGlobalError: true,
      url,
    };
    return (await requestClient.instance.request(requestConfig)) as T;
  } catch (error) {
    throw new DeviceEventRequestError(classifyDeviceEventError(error));
  }
}

/** 设备感知事件分页查询（POST /api/v1/events/page）。 */
export async function listDeviceEvents(
  req?: DeviceEventApi.DeviceEventPageReq,
  options?: DeviceEventApi.RequestOptions,
): Promise<DeviceEventApi.DeviceEventPageResp> {
  const data = buildDeviceEventPageBody(req);
  return requestDeviceEvent<DeviceEventApi.DeviceEventPageResp>(
    '/api/v1/events/page',
    {
      data,
      method: 'POST',
      signal: options?.signal,
    },
  );
}

/** 设备感知事件详情回读（GET /api/v1/events/{eventId}，禁止附带 query 参数）。 */
export async function getDeviceEvent(
  eventId: string,
  options?: DeviceEventApi.RequestOptions,
): Promise<DeviceEventApi.DeviceEventVO> {
  const normalized = normalizeOptionalId(eventId, 'eventId');
  if (!normalized) {
    throw new DeviceEventValidationError('eventId 不能为空');
  }
  return requestDeviceEvent<DeviceEventApi.DeviceEventVO>(
    `/api/v1/events/${encodeURIComponent(normalized)}`,
    {
      method: 'GET',
      signal: options?.signal,
    },
  );
}

/** 设备感知事件类型字典（GET /api/v1/events/types，禁止附带 query 参数）。 */
export async function getDeviceEventTypes(
  options?: DeviceEventApi.RequestOptions,
): Promise<DeviceEventApi.DeviceEventTypesResp> {
  return requestDeviceEvent<DeviceEventApi.DeviceEventTypesResp>(
    '/api/v1/events/types',
    {
      method: 'GET',
      signal: options?.signal,
    },
  );
}
