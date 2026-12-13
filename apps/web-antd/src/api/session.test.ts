import { expect, it, vi } from 'vitest';

import { changeSession, currentSession, refreshOnce } from './session';

it.each(['resolve', 'reject'] as const)(
  'isolates pending refreshes across re-login (%s)',
  async (outcome) => {
    const old = Promise.withResolvers<string>();
    const next = Promise.withResolvers<string>();
    const start = vi.fn(() => old.promise);
    const previous = currentSession();
    const pending = refreshOnce(start);
    expect(refreshOnce(start)).toBe(pending);
    expect(start).toHaveBeenCalledOnce();
    changeSession();
    expect(currentSession()).not.toBe(previous);
    const active = refreshOnce(() => next.promise);
    old[outcome]('obsolete');
    await pending.catch(() => {});
    expect(refreshOnce(start)).toBe(active);
    next.resolve('active');
    await expect(active).resolves.toBe('active');
    await expect(refreshOnce(async () => 'updated')).resolves.toBe('updated');
    expect(start).toHaveBeenCalledOnce();
  },
);
