import { createFeedDecoder } from '#/views/tianyan/api/sse';

export interface VisionPluginEvent {
  acceptedAtMs: number;
  cursor: string;
  detectionType: string;
  eventId: string;
  executionId: string;
}

export interface VisionEventState {
  events: VisionPluginEvent[];
  phase: 'loading' | 'live' | 'retrying' | 'denied' | 'disabled' | 'invalid';
}

interface Transport {
  delay?: (ms: number, signal: AbortSignal) => Promise<void>;
  page: (cursor: string, signal: AbortSignal) => Promise<unknown>;
  replay: (
    cursor: string,
    onEvent: (item: VisionPluginEvent) => void,
    signal: AbortSignal,
  ) => Promise<void>;
}

const maxCursor = '9223372036854775807';
const seenLimit = 100;
const compare = (a: string, b: string) => a.length - b.length || (a < b ? -1 : a > b ? 1 : 0);
export const validTaskId = (value: string) => /^[A-Za-z0-9_-]{1,128}$/.test(value);

export class VisionEventFailure extends Error {
  constructor(readonly status: number) {
    super(`Vision event request failed (${status})`);
  }
}

class InvalidEvent extends Error {}

function validCursor(value: unknown): value is string {
  return typeof value === 'string' && /^(0|[1-9][0-9]{0,18})$/.test(value) &&
    compare(value,maxCursor) <= 0;
}

function decodeEvent(value: unknown): VisionPluginEvent {
  if (!value || typeof value !== 'object') throw new InvalidEvent();
  const { acceptedAtMs, cursor, detectionType, eventId, executionId } = value as Partial<VisionPluginEvent>;
  if (!validCursor(cursor) || cursor === '0' ||
      typeof detectionType !== 'string' || !detectionType.trim() || detectionType.length > 128 ||
      typeof eventId !== 'string' || !validTaskId(eventId) ||
      typeof executionId !== 'string' || !validTaskId(executionId) ||
      typeof acceptedAtMs !== 'number' || !Number.isSafeInteger(acceptedAtMs) ||
      acceptedAtMs <= 0 || acceptedAtMs > 8_640_000_000_000_000) {
    throw new InvalidEvent();
  }
  return { acceptedAtMs, cursor, detectionType, eventId, executionId };
}

export function decodeEventWindow(value: unknown, after: string) {
  if (!value || typeof value !== 'object') throw new InvalidEvent();
  const {events,hasMore,nextCursor} = value as {events?: unknown;hasMore?: unknown;nextCursor?: unknown};
  if (!Array.isArray(events) || events.length > seenLimit || typeof hasMore !== 'boolean') throw new InvalidEvent();

  let last = after;
  const valid = events.map((raw) => {
    const item = decodeEvent(raw);
    if (compare(item.cursor,last) <= 0) throw new InvalidEvent();
    last = item.cursor;
    return item;
  });
  if (nextCursor !== last || (hasMore && valid.length === 0)) throw new InvalidEvent();
  return { events: valid, hasMore, nextCursor: last };
}

export async function readReplay(
  stream: ReadableStream<Uint8Array>,
  onEvent: (item: VisionPluginEvent) => void,
  signal: AbortSignal,
) {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  const push = createFeedDecoder((kind, id, data) => {
    if (kind !== 'vision-detected') return;
    let value: unknown;
    try { value = JSON.parse(data); } catch { throw new InvalidEvent(); }
    const item = decodeEvent(value);
    if (item.cursor !== id) throw new InvalidEvent();
    if (!signal.aborted) onEvent(item);
  });
  const abort = () => void reader.cancel().catch(() => undefined);
  signal.addEventListener('abort', abort, { once: true });
  try {
    while (!signal.aborted) {
      const { done, value } = await reader.read();
      if (done) break;
      try { push(decoder.decode(value, { stream:true })); }
      catch { throw new InvalidEvent(); }
    }
  } finally {
    signal.removeEventListener('abort', abort);
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

function pause(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    if (signal.aborted) { resolve(); return; }
    const complete = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort',complete);
      resolve();
    };
    const timer = setTimeout(complete,ms);
    signal.addEventListener('abort',complete,{once:true});
  });
}

export function createEventFeed(transport: Transport, onState: (state: VisionEventState) => void) {
  const controller = new AbortController();
  const {signal} = controller;
  const delay = transport.delay ?? pause;
  let started = false;
  let rows: VisionPluginEvent[] = [];
  let cursor = '0';
  let startedReplay = false;
  let retries = 0;

  function publish(phase: VisionEventState['phase']) {
    if (!signal.aborted) onState({phase,events:[...rows]});
  }
  function accept(item: VisionPluginEvent) {
    if (signal.aborted || compare(item.cursor,cursor) <= 0 ||
        rows.some((row) => row.eventId === item.eventId)) return;
    rows = [item, ...rows].slice(0,seenLimit);
    cursor = item.cursor;
    publish('live');
  }
  function terminal(reason: unknown): VisionEventState['phase'] | undefined {
    if (reason instanceof InvalidEvent) return 'invalid';
    if (!(reason instanceof VisionEventFailure)) return;
    if (reason.status === 404) return 'disabled';
    if (reason.status === 401 || reason.status === 403) return 'denied';
    if (reason.status >= 400 && reason.status < 500 && reason.status !== 429) return 'invalid';
  }

  async function run() {
    if (started || signal.aborted) return;
    started = true;
    publish('loading');
    while (!signal.aborted) {
      try {
        if (!startedReplay) {
          const page = decodeEventWindow(await transport.page(cursor,signal),cursor);
          if (signal.aborted) break;
          for (const item of page.events) accept(item);
          startedReplay = true;
          publish('live');
        }
        await transport.replay(cursor,accept,signal);
        retries = 0;
        publish('live');
      } catch (reason) {
        if (signal.aborted) break;
        const done = terminal(reason);
        if (done) {
          rows = [];
          cursor = '0';
          publish(done);
          break;
        }
        retries++;
        publish('retrying');
      }
      if (!signal.aborted) {
        try { await delay(Math.min(30_000, 2_000 * 2 ** Math.min(retries,4)),signal); }
        catch { break; }
      }
    }
  }

  return {run,stop:() => {
    rows = [];
    cursor = '0';
    controller.abort();
  }};
}
