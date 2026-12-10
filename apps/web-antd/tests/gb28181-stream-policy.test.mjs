import assert from 'node:assert/strict';
import deviceReplaySource from '../src/views/device/channel/modules/channel-stream.vue?raw';
import { test } from 'vitest';

import { createLiveRecovery, createLiveStallMonitor, diagnosePlayback } from '../src/views/device/channel/modules/live-recovery.ts';
import { managedFailure, retryDelay } from '../src/views/media/media-player/composables/managed-playback.ts';
import { recordingGapAt, recordingGapBetween, isTimelineUnavailable } from '../src/components/recording-timeline.ts';

import { playbackSeekRange, recordInterval, recordingDuration } from '../src/views/device/channel/modules/stream-policy.ts';

test('validates a bounded wall-clock recording interval', () => {
  assert.deepEqual(recordInterval('2026-12-03T09:00', '2026-12-03T10:00'), {
    startTime: '2026-12-03T09:00:00', endTime: '2026-12-03T10:00:00',
  });
  assert.throws(() => recordInterval('2026-02-30T00:00', '2026-03-01T00:00'));
  assert.throws(() => recordInterval('2026-12-03T10:00', '2026-12-03T09:00'));
  assert.throws(() => recordInterval('2026-12-01T10:00', '2026-12-03T10:00'));
});
test('accepts exact second-level device archive query windows without browser timezone conversion', () => {
  for (const [a, b, expectedStart, expectedEnd] of [
    ['08:53', '08:54:00', '08:53:00', '08:54:00'],
    ['08:53:24', '08:53:40', '08:53:24', '08:53:40'],
    ['08:53:40', '08:53:44', '08:53:40', '08:53:44'],
  ]) {
    const wall = time => '2026-12-10T' + time;
    assert.deepEqual(recordInterval(wall(a), wall(b)), {
      startTime: wall(expectedStart), endTime: wall(expectedEnd),
    });
  }
  const format = value => '2026-12-10T' + value;
  assert.throws(() => recordInterval(format('08:53:60'), format('08:54:01')), /有效/);
  assert.throws(() => recordInterval(format('08:53:24.001'), format('08:54:01')), /有效/);
  assert.throws(() => recordInterval(format('08:53:24'), format('08:53:24')), /晚于/);
});

test('allows seconds on both native GB device archive query inputs', () => {
  for (const field of ['start', 'end']) {
    const input = deviceReplaySource.match(new RegExp('<input[^>]*v-model="' + field + '"[^>]*>'))?.[0];
    assert.match(input ?? '', /type="datetime-local"/);
    assert.match(input ?? '', /step="1"/);
  }
});
test('keeps device offline, SIP success with no RTP, and browser frame/connection failures separate', () => {
  assert.match(diagnosePlayback('session', { code: 710015 }).text, /离线/);
  assert.match(diagnosePlayback('session', { code: 700008 }).text, /已应答.*没有收到 RTP/);
  assert.match(diagnosePlayback('session', { code: 700001, msg: '等待 RTP 媒体超时（15 秒）' }).text, /已应答/);
  assert.doesNotMatch(diagnosePlayback('session', { code: 700001 }).text, /已应答/);
  assert.match(diagnosePlayback('session', { code: 700002 }).text, /媒体节点不可用/);
  assert.match(diagnosePlayback('frame').text, /首帧/);
  assert.match(diagnosePlayback('rtc').text, /WebRTC.*中断/);
  assert.equal(diagnosePlayback('sdp', { response: { status: 403 } }).retry, false);
  assert.doesNotMatch(diagnosePlayback('sdp', { msg: 'rtsp://user:secret@camera' }).text, /secret/);
});

test('retries only three times through flapping and resets after stable playback', () => {
  let now = 0;
  const recovery = createLiveRecovery(() => now);
  assert.deepEqual(recovery.next(), { attempt: 1, delay: 1000, maxAttempts: 3 });
  recovery.playing();
  now = 1500;
  assert.equal(recovery.next().delay, 3000);
  assert.equal(recovery.next().delay, 8000);
  assert.equal(recovery.next(), undefined);
  recovery.reset();
  assert.equal(recovery.next().attempt, 1);
  recovery.playing();
  now += 60_000;
  assert.equal(recovery.next().attempt, 1);
});

test('detects a stalled video clock but does not retry a paused/background video', () => {
  let now = 0;
  const monitor = createLiveStallMonitor(() => now);
  assert.equal(monitor(1, true), false);
  now = 7000;
  assert.equal(monitor(2, true), false);
  now = 14999;
  assert.equal(monitor(2, true), false);
  now = 15000;
  assert.equal(monitor(2, true), true);
  now = 30000;
  assert.equal(monitor(2, false), false);
  assert.equal(monitor(2, true), false);
});

test('recognizes explicit gaps only in complete timelines and restricts compatibility fallback', () => {
  const point = (seconds) => new Date(seconds * 1000).toISOString();
  const before = { key: 'a', startedAt: point(0), closedAt: point(10), bytes: 1 };
  const after = { key: 'b', startedAt: point(20), closedAt: point(30), bytes: 1 };
  const gap = { from: point(10), to: point(20) };
  const data = { complete: true, gaps: [gap], segments: [after, before] };
  assert.deepEqual(recordingGapAt(data, 10000), gap);
  assert.equal(recordingGapAt(data, 20000), undefined);
  assert.equal(recordingGapAt({ ...data, complete: false }, 15000), false);
  assert.equal(recordingGapBetween(data, before, after), true);
  assert.equal(recordingGapBetween(data, after, before), false);
  assert.equal(isTimelineUnavailable({ code: 404 }), true);
  assert.equal(isTimelineUnavailable({ response: { status: 405 } }), true);
  assert.equal(isTimelineUnavailable({ code: 403 }), false);
});

test('managed previews distinguish capacity, transport and non-retryable media/auth errors', () => {
  const error = (code) => managedFailure({ code, message: 'rtsp://do-not-show:secret@camera' });
  assert.match(error(503).message, /容量/);
  assert.match(error(504).message, /超时/);
  assert.match(error(404).message, /暂未找到/);
  assert.equal(error(401).retry, false);
  assert.equal(error(415).retry, false);
  assert.doesNotMatch(error(502).message, /secret/);
  assert.equal(retryDelay(1000, 2), 2000);
  assert.equal(retryDelay(8000, 2), 8000);
  assert.equal(retryDelay(1000, 60), 30_000);
});

test('archive scrub requests a fresh bounded device-wall-clock window', () => {
  const start = '2026-03-08T01:59:57';
  const end = '2026-03-08T02:00:03';
  assert.equal(recordingDuration(start, end), 6);
  assert.deepEqual(playbackSeekRange(start, end, 4), {
    startTime: '2026-03-08T02:00:01', endTime: end,
  });
  assert.throws(() => playbackSeekRange(start, end, -1));
  assert.throws(() => playbackSeekRange(start, end, 6));
  assert.throws(() => playbackSeekRange(start, end, 2.5));
  assert.equal(recordingDuration('2026-02-30T02:00:00', end), 0);
});
