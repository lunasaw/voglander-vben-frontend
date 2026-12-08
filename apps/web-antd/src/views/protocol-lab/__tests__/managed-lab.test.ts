import { describe, expect, it } from 'vitest';

import { mergeManagedTimeline } from '../managed-lab';

const received = (seq: number) => ({
  at: 1700000000000,
  direction: 'PLATFORM_TO_DEVICE' as const,
  fields: { command: 'LEFT' },
  seq,
  topic: 'clientcmd.ptz',
});

describe('managed GB28181 lab boundaries', () => {
  it('deduplicates and bounds the private SIP timeline', () => {
    expect(mergeManagedTimeline([received(1)], [received(1), received(2)], false).map((row) => row.seq))
      .toEqual([1, 2]);
    expect(mergeManagedTimeline([received(1)], [received(2)], true).map((row) => row.seq))
      .toEqual([2]);
    expect(mergeManagedTimeline([], Array.from({ length: 300 }, (_, i) => received(i + 1)), false))
      .toHaveLength(200);
  });

  it('rejects rows without protocol direction and time', () => {
    expect(mergeManagedTimeline([], [
      { ...received(1), at: 0 },
      { ...received(2), direction: 'INVALID' } as never,
      received(3),
    ], false).map((row) => row.seq)).toEqual([3]);
  });
});
