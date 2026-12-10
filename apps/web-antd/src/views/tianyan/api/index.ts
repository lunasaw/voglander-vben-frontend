import type { RegionLookup } from '#/api/region-catalog';

import type {
  Aggregates,
  Capabilities,
  EventQuery,
  EventRow,
  EvidenceKind,
  EvidenceOpen,
  FeedFrame,
  ObservationPage,
  Page,
  RecentEvidence,
  ReferenceRoute,
  Region,
  Task,
  TaskCreate,
} from './types';

import { useAppConfig } from '@vben/hooks';
import { useAccessStore } from '@vben/stores';

import { requestClient } from '#/api/request';

import { projectMediaUrl } from './media';
import { createFeedDecoder } from './sse';

const base = '/tianyan/v1';
const taskPath = (id: string) => `${base}/tasks/${encodeURIComponent(id)}`;
const silent = { suppressGlobalError: true };
const { apiURL } = useAppConfig(import.meta.env, import.meta.env.PROD);

export const evidenceMediaUrl = (path?: null | string) =>
  projectMediaUrl(path, location.origin, apiURL);

export const lookupTianyanRegions: RegionLookup = (params, signal) =>
  requestClient.get(`${base}/regions/lookup`, { ...silent, params, signal });

export const tianyan = {
  aggregates: (params: EventQuery, signal: AbortSignal) =>
    requestClient.get<Aggregates>(`${base}/event-aggregates`, {
      ...silent,
      params,
      signal,
    }),
  capabilities: (signal: AbortSignal) =>
    requestClient.get<Capabilities>(`${base}/capabilities`, {
      ...silent,
      signal,
    }),
  create: (data: TaskCreate, key: string) =>
    requestClient.post<{ revision: number; taskId: string }>(
      `${base}/tasks`,
      data,
      { ...silent, headers: { 'Idempotency-Key': key } },
    ),
  events: (
    params: EventQuery & { cursor?: string; limit?: number },
    signal: AbortSignal,
  ) =>
    requestClient.get<Page<EventRow>>(`${base}/events`, {
      ...silent,
      params,
      signal,
    }),
  evidence: (id: string, kind: EvidenceKind, signal: AbortSignal) =>
    requestClient.post<EvidenceOpen>(
      `${base}/evidence/${encodeURIComponent(id)}:open`,
      { kind },
      { ...silent, signal },
    ),
  mapConfig: (signal: AbortSignal) =>
    requestClient.get<{ webKey?: string }>(`${base}/map-config`, {
      ...silent,
      signal,
    }),
  neighbors: (code: string, version: string, signal: AbortSignal) =>
    requestClient.get<Page<Region>>(
      `${base}/regions/${encodeURIComponent(code)}/neighbors`,
      { ...silent, params: { version }, signal },
    ),
  observations: (
    taskId: string,
    before: string | undefined,
    signal: AbortSignal,
  ) =>
    requestClient.get<ObservationPage>(`${taskPath(taskId)}/observations`, {
      ...silent,
      params: { before, limit: 100 },
      signal,
    }),
  recent: (params: EventQuery & { limit: number }, signal: AbortSignal) =>
    requestClient.get<Page<RecentEvidence>>(`${base}/recent-evidence`, {
      ...silent,
      params,
      signal,
    }),
  regions: (
    params: {
      cursor?: string;
      limit: number;
      parentCode?: string;
      q?: string;
      version: string;
    },
    signal: AbortSignal,
  ) =>
    requestClient.get<Page<Region>>(`${base}/regions`, {
      ...silent,
      params,
      signal,
    }),
  route: (
    taskId: string,
    fromObservationId: string,
    toObservationId: string,
    signal: AbortSignal,
  ) =>
    requestClient.post<ReferenceRoute>(
      `${taskPath(taskId)}/reference-routes:resolve`,
      { fromObservationId, toObservationId },
      // The reference-route resolver has a 12-second upstream request budget.
      { ...silent, signal, timeout: 15_000 },
    ),
  stop: (taskId: string, key: string) =>
    requestClient.post<Task>(
      `${taskPath(taskId)}:stop`,
      {},
      { ...silent, headers: { 'Idempotency-Key': key } },
    ),
  task: (id: string, signal: AbortSignal) =>
    requestClient.get<Task>(taskPath(id), { ...silent, signal }),
  tasks: (signal: AbortSignal) =>
    requestClient.get<Page<Task>>(`${base}/tasks`, {
      ...silent,
      params: { limit: 100 },
      signal,
    }),
};

interface FeedOptions {
  after?: null | string;
  onFrame: (frame: FeedFrame, id: string) => void;
  signal: AbortSignal;
}

/** Create one in-memory identity per logical subscription, not per attempt. */
export function createFeedConnection(taskId?: string) {
  const consumer = createFeedConsumerId();
  return (opts: FeedOptions) => connectFeed({ ...opts, consumer, taskId });
}

function createFeedConsumerId() {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  // randomUUID needs a secure context; getRandomValues also supports HTTP preview.
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20),
  ].join('-');
}

/** Do not put the platform token or consumer identity in a URL. */
async function connectFeed(
  opts: FeedOptions & { consumer: string; taskId?: string },
) {
  const url = new URL(
    `${(apiURL || '').replace(/\/$/, '') + base}/feed`,
    window.location.origin,
  );
  if (opts.after) url.searchParams.set('after', opts.after);
  if (opts.taskId) url.searchParams.set('taskId', opts.taskId);
  const token = useAccessStore().accessToken;
  if (!token) throw new Error('AUTH_REQUIRED');
  const response = await fetch(url, {
    cache: 'no-store',
    headers: {
      Accept: 'text/event-stream',
      Authorization: `Bearer ${token}`,
      'X-Tianyan-Consumer': opts.consumer,
    },
    redirect: 'error',
    referrerPolicy: 'no-referrer',
    signal: opts.signal,
  });
  if (response.status === 401 || response.status === 403)
    throw new Error('AUTH_REQUIRED');
  if (
    !response.ok ||
    !response.body ||
    !response.headers.get('content-type')?.includes('text/event-stream')
  ) {
    throw new Error('FEED_UNAVAILABLE');
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const push = createFeedDecoder((event, id, data) => {
    let frame: FeedFrame;
    try {
      frame = JSON.parse(data) as FeedFrame;
    } catch {
      throw new Error('INVALID_FEED');
    }
    if (!frame || typeof frame !== 'object') throw new Error('INVALID_FEED');
    opts.onFrame({ ...frame, type: frame.type || event }, id);
  });
  try {
    while (!opts.signal.aborted) {
      const { done, value } = await reader.read();
      if (done) break;
      push(decoder.decode(value, { stream: true }));
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
