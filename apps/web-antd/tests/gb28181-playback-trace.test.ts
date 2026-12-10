import { afterEach, expect, it, vi } from 'vitest';

import { createPlaybackTrace } from '../src/views/device/channel/modules/playback-trace';

afterEach(() => vi.unstubAllGlobals());

it('creates a recording trace only when explicitly enabled', () => {
  vi.stubGlobal('performance', { getEntriesByName: () => [] });
  expect(createPlaybackTrace(new AbortController().signal)).toBeUndefined();
});

it('times each milestone from one start and cancels pending frame observations on stop', () => {
  let now = 11;
  const measure = vi.fn();
  vi.stubGlobal('performance', { getEntriesByName: () => [{}], now: () => now, measure });
  const controller = new AbortController();
  const trace = createPlaybackTrace(controller.signal)!;
  const callbacks: Array<() => void> = [];
  const cancel = vi.fn();
  const video = {
    requestVideoFrameCallback(fn: () => void) { callbacks.push(fn); return callbacks.length; },
    cancelVideoFrameCallback: cancel,
  } as unknown as HTMLVideoElement;

  for (const name of ['request-start', 'session-ready', 'sdp-answer', 'ice-connected'] as const) {
    now += 3;
    trace.mark(name);
    trace.mark(name);
    expect(measure).toHaveBeenLastCalledWith(`record-playback/${name}`, { start: 11, end: now });
  }
  trace.watchFrame(video);
  expect(measure).toHaveBeenCalledTimes(4);
  now += 7;
  callbacks[0]!();
  expect(measure).toHaveBeenLastCalledWith('record-playback/first-presented-frame', { start: 11, end: 30 });
  trace.watchFrame(video);
  controller.abort();
  expect(cancel).toHaveBeenCalledWith(2);
  callbacks[1]!();
  expect(measure).toHaveBeenCalledTimes(5);
});
