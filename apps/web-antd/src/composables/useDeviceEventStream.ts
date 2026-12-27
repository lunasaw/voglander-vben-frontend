import { onMounted, onUnmounted, ref } from 'vue';

import { useAppConfig } from '@vben/hooks';
import { useAccessStore } from '@vben/stores';

import { DEVICE_EVENT_MAX_ID_LENGTH } from '#/api/device-event';
import { currentSession } from '#/api/session';
import { parseRevision } from '#/views/device-event/data';

export const DEVICE_EVENT_SSE_PATH = '/api/v1/stream/events';
export const DEVICE_EVENT_SSE_TOPICS = [
  'event.created',
  'event.updated',
] as const;
export const DEVICE_EVENT_SSE_TOPICS_PARAM = DEVICE_EVENT_SSE_TOPICS.join(',');

const DEFAULT_BACKOFF_MS = [1000, 2000, 4000, 8000, 16_000, 30_000];
const MAX_SEEN_KEYS = 5000;
const EXACT_DATA_KEYS = new Set(['eventId', 'eventType', 'revision']);

export type DeviceEventStreamStatus =
  | 'closed'
  | 'connecting'
  | 'error'
  | 'idle'
  | 'open'
  | 'reconnecting';

export type DeviceEventSseTopic = (typeof DEVICE_EVENT_SSE_TOPICS)[number];

export interface DeviceEventSseNoticeFrame {
  eventId: string;
  eventType: 'motion.detected';
  lastEventId: string;
  revision: string;
  revisionBigInt: bigint;
  type: DeviceEventSseTopic;
}

export interface DeviceEventSsePingFrame {
  type: 'ping';
}

export type ParsedDeviceEventSseFrame =
  | {
      code:
        | 'INVALID_DATA_JSON'
        | 'INVALID_DATA_SHAPE'
        | 'INVALID_EVENT_ID'
        | 'INVALID_PING_DATA'
        | 'INVALID_REVISION'
        | 'MISMATCHED_ID_DATA'
        | 'UNKNOWN_EVENT';
      ok: false;
    }
  | {
      frame: DeviceEventSseNoticeFrame | DeviceEventSsePingFrame;
      ok: true;
    };

export interface DeviceEventSseDeliveryMeta {
  gap: boolean;
  previousRevision?: bigint;
}

export interface UseDeviceEventStreamOptions {
  /** 是否在挂载时自动建连，默认 false（待首屏 HTTP 权限确认后调用 connect）。 */
  autoConnect?: boolean;
  /** 指数退避序列（毫秒）。 */
  backoffMs?: readonly number[];
  /** 建连与重连前的权限/页面就绪门控。 */
  canSubscribe?: () => boolean;
  /** 连续断线达到该阈值时触发健康探测（由 HTTP 401/403 驱动熔断）。 */
  healthProbeThreshold?: number;
  /** 收到合法、未重复且高于已确认版本的事件提示帧。 */
  onEvent?: (
    frame: DeviceEventSseNoticeFrame,
    meta: DeviceEventSseDeliveryMeta,
  ) => void;
  /** 连续断线达到阈值时回调，调用方可发轻量 HTTP 回读检测 401/403。 */
  onHealthProbe?: (() => Promise<unknown>) | (() => void);
  /** 每个连接第一次成功打开时回读，包括初次连接前的空窗。 */
  onReady?: () => void;
  /** 断线后重新打开连接时回调（必须经 HTTP 回读列表/详情，不依赖服务端补发）。 */
  onReconnect?: () => void;
}

function parseSseEventId(
  rawId: string | undefined,
): null | { eventId: string; revision: string; revisionBigInt: bigint } {
  if (typeof rawId !== 'string') return null;
  const parts = rawId.split(':');
  if (parts.length !== 2) return null;
  const [eventId, revision] = parts;
  if (
    !eventId ||
    eventId.trim() !== eventId ||
    eventId.length > DEVICE_EVENT_MAX_ID_LENGTH
  ) {
    return null;
  }
  const revisionBigInt = parseRevision(revision);
  if (revisionBigInt === null || !revision) return null;
  return { eventId, revision, revisionBigInt };
}

/**
 * 严格解析 V1 原生 SSE 事件帧：
 * - ping 固定携带空 data: 行（rawData === ''）；
 * - event.created / event.updated 必须具备单冒号 <eventId>:<revision> id、
 *   单行三字段 JSON data（eventId/eventType/revision），且 id 与 data 交叉一致。
 */
export function parseDeviceEventSseFrame(
  eventName: string,
  lastEventId: string | undefined,
  rawData: string | undefined,
): ParsedDeviceEventSseFrame {
  if (eventName === 'ping') {
    if (rawData === undefined || rawData === '') {
      return { frame: { type: 'ping' }, ok: true };
    }
    return { code: 'INVALID_PING_DATA', ok: false };
  }

  if (eventName !== 'event.created' && eventName !== 'event.updated') {
    return { code: 'UNKNOWN_EVENT', ok: false };
  }

  const parsedId = parseSseEventId(lastEventId);
  if (!parsedId) {
    return { code: 'INVALID_EVENT_ID', ok: false };
  }

  if (typeof rawData !== 'string' || /[\r\n]/.test(rawData)) {
    return { code: 'INVALID_DATA_JSON', ok: false };
  }

  let payload: unknown;
  try {
    payload = JSON.parse(rawData);
  } catch {
    return { code: 'INVALID_DATA_JSON', ok: false };
  }

  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { code: 'INVALID_DATA_SHAPE', ok: false };
  }

  const record = payload as Record<string, unknown>;
  const keys = Object.keys(record);
  if (
    keys.length !== EXACT_DATA_KEYS.size ||
    !keys.every((k) => EXACT_DATA_KEYS.has(k))
  ) {
    return { code: 'INVALID_DATA_SHAPE', ok: false };
  }

  if (
    record.eventType !== 'motion.detected' ||
    typeof record.eventId !== 'string' ||
    typeof record.revision !== 'string'
  ) {
    return { code: 'INVALID_DATA_SHAPE', ok: false };
  }

  const dataRevision = parseRevision(record.revision);
  if (dataRevision === null) {
    return { code: 'INVALID_REVISION', ok: false };
  }

  if (
    record.eventId !== parsedId.eventId ||
    record.revision !== parsedId.revision
  ) {
    return { code: 'MISMATCHED_ID_DATA', ok: false };
  }

  return {
    frame: {
      eventId: parsedId.eventId,
      eventType: 'motion.detected',
      lastEventId: `${parsedId.eventId}:${parsedId.revision}`,
      revision: parsedId.revision,
      revisionBigInt: parsedId.revisionBigInt,
      type: eventName,
    },
    ok: true,
  };
}

/**
 * 设备感知事件 V1.0 专用 SSE 适配器。
 *
 * - 精确订阅 `topics=event.created,event.updated`，绝不复用 useSseEvents 的前缀压缩；
 * - 保留现网 EventSource + `?token=` 契约并与离线回归器 runtime.mjs 兼容；
 * - 维护 connectionGeneration、sessionGeneration、BigInt revision 去重/缺口检测与 401/403 联动熔断。
 */
export function useDeviceEventStream(
  options: UseDeviceEventStreamOptions = {},
) {
  const status = ref<DeviceEventStreamStatus>('idle');
  const lastEventId = ref<null | string>(null);
  const lastPingAt = ref<null | number>(null);
  const lastDiagnosticCode = ref<null | string>(null);

  const backoffSequence =
    options.backoffMs && options.backoffMs.length > 0
      ? options.backoffMs
      : DEFAULT_BACKOFF_MS;
  const probeThreshold = Math.max(1, options.healthProbeThreshold ?? 3);

  const { apiURL } = useAppConfig(import.meta.env, import.meta.env.PROD);

  const seenKeys = new Set<string>();
  const confirmedRevisions = new Map<string, bigint>();

  let es: EventSource | null = null;
  let reconnectTimer: null | ReturnType<typeof setTimeout> = null;
  let connectionGeneration = 0;
  let manuallyClosed = false;
  let circuitTripped = false;
  let unmounted = false;
  let hasOpenedOnce = false;
  let reconnectAttempts = 0;
  let consecutiveErrors = 0;

  function clearReconnectTimer() {
    if (reconnectTimer !== null) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
  }

  function closeSocketOnly() {
    es?.close();
    es = null;
  }

  function isStale(generation: number, session: number): boolean {
    if (!es || unmounted || generation !== connectionGeneration) {
      return true;
    }
    if (session !== currentSession()) {
      closeSocketOnly();
      clearReconnectTimer();
      status.value = 'closed';
      return true;
    }
    return false;
  }

  function handleMessage(
    generation: number,
    session: number,
    eventName: DeviceEventSseTopic,
    event: Event,
  ) {
    if (isStale(generation, session)) return;

    const msg = event as MessageEvent<string>;
    const parsed = parseDeviceEventSseFrame(
      eventName,
      msg.lastEventId,
      msg.data,
    );
    if (!parsed.ok) {
      lastDiagnosticCode.value = parsed.code;
      return;
    }
    if (parsed.frame.type === 'ping') return;

    const frame = parsed.frame;
    lastEventId.value = frame.lastEventId;

    if (seenKeys.has(frame.lastEventId)) {
      return;
    }
    seenKeys.add(frame.lastEventId);
    if (seenKeys.size > MAX_SEEN_KEYS) {
      seenKeys.clear();
      seenKeys.add(frame.lastEventId);
    }

    const previousRevision = confirmedRevisions.get(frame.eventId);
    if (
      previousRevision !== undefined &&
      frame.revisionBigInt <= previousRevision
    ) {
      return;
    }

    const gap =
      previousRevision !== undefined &&
      frame.revisionBigInt > previousRevision + 1n;

    options.onEvent?.(frame, { gap, previousRevision });
  }

  // A successful list read is also the recovery path after an initial error.
  // Never replace an active connection or bypass its pending backoff.
  function ensureConnected() {
    if (!es && reconnectTimer === null && !circuitTripped) connect();
  }

  function connect() {
    if (unmounted) return;

    const accessStore = useAccessStore();
    const token = accessStore.accessToken?.trim();
    if (!token || (options.canSubscribe && !options.canSubscribe())) {
      closeSocketOnly();
      clearReconnectTimer();
      status.value = 'closed';
      return;
    }

    manuallyClosed = false;
    circuitTripped = false;
    clearReconnectTimer();
    closeSocketOnly();

    const generation = ++connectionGeneration;
    const session = currentSession();

    const url = `${apiURL}${DEVICE_EVENT_SSE_PATH}?topics=${encodeURIComponent(
      DEVICE_EVENT_SSE_TOPICS_PARAM,
    )}&token=${encodeURIComponent(token)}`;

    status.value = hasOpenedOnce ? 'reconnecting' : 'connecting';
    const socket = new EventSource(url);
    es = socket;
    let ready = false;

    socket.addEventListener('open', () => {
      if (ready || isStale(generation, session)) return;
      ready = true;
      const isReconnect = hasOpenedOnce;
      hasOpenedOnce = true;
      reconnectAttempts = 0;
      consecutiveErrors = 0;
      lastDiagnosticCode.value = null;
      status.value = 'open';
      options.onReady?.();
      if (isReconnect) {
        options.onReconnect?.();
      }
    });

    for (const topic of DEVICE_EVENT_SSE_TOPICS) {
      socket.addEventListener(topic, (event) =>
        handleMessage(generation, session, topic, event),
      );
    }

    socket.addEventListener('ping', (event) => {
      if (isStale(generation, session)) return;
      const msg = event as MessageEvent<string>;
      const parsed = parseDeviceEventSseFrame(
        'ping',
        msg.lastEventId,
        msg.data,
      );
      if (!parsed.ok) {
        lastDiagnosticCode.value = parsed.code;
        return;
      }
      lastPingAt.value = Date.now();
    });

    socket.addEventListener('error', () => {
      if (isStale(generation, session)) return;
      closeSocketOnly();
      clearReconnectTimer();

      if (manuallyClosed || circuitTripped) {
        status.value = 'closed';
        return;
      }

      const currentToken = useAccessStore().accessToken?.trim();
      if (!currentToken || (options.canSubscribe && !options.canSubscribe())) {
        status.value = 'closed';
        return;
      }

      consecutiveErrors += 1;
      const probe =
        consecutiveErrors % probeThreshold === 0
          ? options.onHealthProbe?.()?.catch(() => undefined)
          : undefined;
      if (manuallyClosed || circuitTripped || unmounted) return;

      const delay =
        backoffSequence[
          Math.min(reconnectAttempts, backoffSequence.length - 1)
        ] ?? 30_000;
      reconnectAttempts += 1;
      status.value = 'reconnecting';
      reconnectTimer = setTimeout(async () => {
        // Keep the timer reserved until the HTTP authorization check finishes.
        if (probe) await probe;
        if (
          unmounted ||
          manuallyClosed ||
          circuitTripped ||
          generation !== connectionGeneration ||
          session !== currentSession()
        ) {
          return;
        }
        connect();
      }, delay);
    });
  }

  function close() {
    manuallyClosed = true;
    connectionGeneration += 1;
    clearReconnectTimer();
    closeSocketOnly();
    if (!unmounted) {
      status.value = 'closed';
    }
  }

  /** 记录 HTTP 列表/详情回读已确认的 revision，用于丢弃低版本帧与检出 gap。 */
  function recordConfirmedRevision(eventId: string, revision: string) {
    const rev = parseRevision(revision);
    if (rev === null) return;
    const prev = confirmedRevisions.get(eventId);
    if (prev === undefined || rev > prev) {
      confirmedRevisions.set(eventId, rev);
    }
  }

  function seedConfirmedRevisions(
    events: readonly { eventId: string; revision: string }[],
  ) {
    for (const item of events) {
      recordConfirmedRevision(item.eventId, item.revision);
    }
  }

  function resetState() {
    circuitTripped = false;
    seenKeys.clear();
    confirmedRevisions.clear();
    hasOpenedOnce = false;
    reconnectAttempts = 0;
    consecutiveErrors = 0;
    if (!unmounted) {
      lastEventId.value = null;
      lastPingAt.value = null;
      lastDiagnosticCode.value = null;
    }
  }

  /**
   * HTTP 401/403 联动熔断：立即断开 SSE、阻止后续退避重连并清理状态。
   */
  function tripAuthCircuitBreaker(reason: 'forbidden' | 'unauthorized') {
    close();
    resetState();
    circuitTripped = true;
    if (!unmounted) {
      lastDiagnosticCode.value =
        reason === 'unauthorized' ? 'AUTH_UNAUTHORIZED' : 'AUTH_FORBIDDEN';
    }
  }

  onMounted(() => {
    if (options.autoConnect) {
      connect();
    }
  });

  onUnmounted(() => {
    unmounted = true;
    connectionGeneration += 1;
    clearReconnectTimer();
    closeSocketOnly();
  });

  return {
    close,
    connect,
    ensureConnected,
    getConfirmedRevision: (id: string) => confirmedRevisions.get(id),
    lastDiagnosticCode,
    lastEventId,
    lastPingAt,
    recordConfirmedRevision,
    resetState,
    seedConfirmedRevisions,
    status,
    tripAuthCircuitBreaker,
  };
}
