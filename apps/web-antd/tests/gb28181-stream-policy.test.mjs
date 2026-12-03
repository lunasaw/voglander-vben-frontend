import assert from 'node:assert/strict';
import { test } from 'vitest';

import { playerError, recordInterval } from '../src/views/device/channel/modules/stream-policy.ts';

test('validates a bounded wall-clock recording interval', () => {
  assert.deepEqual(recordInterval('2026-12-03T09:00', '2026-12-03T10:00'), {
    startTime: '2026-12-03T09:00:00', endTime: '2026-12-03T10:00:00',
  });
  assert.throws(() => recordInterval('2026-02-30T00:00', '2026-03-01T00:00'));
  assert.throws(() => recordInterval('2026-12-03T10:00', '2026-12-03T09:00'));
  assert.throws(() => recordInterval('2026-12-01T10:00', '2026-12-03T10:00'));
});
test('separates SIP/media startup errors from browser first-frame failures', () => {
  assert.match(playerError('session', new Error('未收到RTP')), /未收到RTP/);
  assert.match(playerError('frame', new Error('timeout')), /首帧/);
});
