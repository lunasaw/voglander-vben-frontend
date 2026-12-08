import { describe, expect, it, vi } from 'vitest';

import { createEventFeed, decodeEventWindow, readReplay, VisionEventFailure } from './event-feed';

const event = (cursor: string, eventId = 'event_' + cursor) => ({
  cursor, eventId, executionId: 'exec_1', detectionType: 'DEMO_OBJECT', acceptedAtMs: 123_456,
});
const windowOf = (...rows: ReturnType<typeof event>[]) => ({
  events: rows, nextCursor: rows.at(-1)?.cursor ?? '0', hasMore: false,
});

describe('Python plugin event feed', () => {
  it('never trusts an unseen or imprecise server cursor', () => {
    const exact = '9007199254740993';
    expect(decodeEventWindow(windowOf(event(exact)), '0').nextCursor).toBe(exact);
    expect(() => decodeEventWindow({ ...windowOf(event('2')), nextCursor:'3' },'0')).toThrow();
    expect(() => decodeEventWindow(windowOf(event('4'),event('3')), '0')).toThrow();
  });

  it('accepts complete SSE frames only and rejects mismatched cursors', async () => {
    const encoder = new TextEncoder();
    const first = event('9007199254740993');
    const second = event('9007199254740994');
    const frame = (row: typeof first, id = row.cursor) =>
      `id: ${id}\r\nevent: vision-detected\r\ndata: ${JSON.stringify(row)}\r\n\r\n`;
    function bytes(parts: string[]) {
      return new ReadableStream<Uint8Array>({start(controller) {
        for (const part of parts) controller.enqueue(encoder.encode(part));
        controller.close();
      }});
    }
    const latest = vi.fn();
    const complete = frame(first);
    await readReplay(bytes(['retry: 2000\n\n', complete.slice(0,11),complete.slice(11),frame(second).slice(0,-2)]),latest,new AbortController().signal);
    expect(latest.mock.calls).toEqual([[first]]);
    await expect(readReplay(bytes([frame(second,'10')]),latest,new AbortController().signal)).rejects.toThrow();
  });

  it('resumes after the last accepted event, ignores replays, and clears state when authorization is revoked', async () => {
    const states: ReturnType<typeof event>[][] = [];
    const resume = vi.fn()
      .mockImplementationOnce(async (_cursor, emit) => {
        emit(event('7')); emit(event('8')); emit(event('8')); emit(event('9','event_8'));
      })
      .mockRejectedValueOnce(new VisionEventFailure(403));
    const feed = createEventFeed({
      page: async () => windowOf(event('7')),
      replay: resume,
      delay: async () => undefined,
    }, (state) => states.push([...state.events]));
    await feed.run();
    expect(resume.mock.calls.map((c) => c[0])).toEqual(['7', '8']);
    expect(states.some((rows) => rows.map((row) => row.cursor).join() === '8,7')).toBe(true);
    expect(states.at(-1)).toEqual([]);
  });

  it('retains accepted rows during a network retry and aborts stale delivery on task changes', async () => {
    let stale: ((item: ReturnType<typeof event>) => void) | undefined;
    let attempted = 0;
    const snapshots: [string,string[]][] = [];
    const feed = createEventFeed({
      page: async () => windowOf(event('1')),
      replay: async (_, emit) => {
        stale = emit;
        attempted++;
        throw new Error('network disconnected');
      },
      delay: async (_duration, signal) => { if (attempted > 1) throw new Error('stopped'); expect(signal.aborted).toBe(false); },
    }, (state) => snapshots.push([state.phase,state.events.map((row) => row.cursor)]));
    await feed.run();
    feed.stop();
    stale?.(event('10'));
    expect(snapshots.some(([phase,cursors]) => phase === 'retrying' && cursors.join() === '1')).toBe(true);
    expect(snapshots.flatMap(([,rows]) => rows)).not.toContain('10');
  });
});
