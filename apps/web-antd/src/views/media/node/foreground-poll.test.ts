import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createForegroundPoll } from './foreground-poll';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('node detail active poll', () => {
  it('pauses immediately, ignores stale work and restarts exactly once', async () => {
    const pending: Array<() => void> = [];
    const task = vi.fn(
      (_signal: AbortSignal) =>
        new Promise<void>((resolve) => pending.push(resolve)),
    );
    const poll = createForegroundPoll(task, 10000);
    poll.setActive(true);
    poll.setActive(true);
    await vi.advanceTimersByTimeAsync(30000);
    expect(task).toHaveBeenCalledTimes(1);
    const stale = task.mock.calls[0]![0];
    poll.setActive(false);
    expect(stale.aborted).toBe(true);
    await vi.advanceTimersByTimeAsync(30000);
    expect(task).toHaveBeenCalledTimes(1);
    poll.setActive(true);
    expect(task).toHaveBeenCalledTimes(2);
    pending.shift()!(); // stale result cannot schedule any new work
    await vi.advanceTimersByTimeAsync(15000);
    expect(task).toHaveBeenCalledTimes(2);
    pending.shift()!();
    await vi.advanceTimersByTimeAsync(10000);
    expect(task).toHaveBeenCalledTimes(3);
    poll.setActive(false);
    expect(task.mock.calls[2]![0].aborted).toBe(true);
  });
});
