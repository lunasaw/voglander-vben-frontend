import { describe, expect, it } from 'vitest';

import { missionSignal, progressPercent } from './mission-state';

const base = { archive: false, batch: ['HIT'], lost: false, noInput: false, running: true, synthetic: true };
describe('mission status', () => {
  it('separates ongoing lock from completed detection', () => {
    expect(missionSignal(base).text).toBe('目标已锁定');
    expect(missionSignal({ ...base, phase: 'REACQUIRED' }).text).toBe('重新命中');
    expect(missionSignal({ ...base, running: false }).text).toBe('本轮已有命中');
    expect(missionSignal({ ...base, archive: true }).text).toBe('本轮已有命中');
  });
  it('does not confuse missing evidence or generic detection with a lock', () => {
    expect(missionSignal({ ...base, batch: ['OFFLINE'] }).tone).toBe('attention');
    expect(missionSignal({ ...base, synthetic: false }).text).toBe('本轮已有命中');
  });
  it('does not present an old hit as a current lock during a confirmed loss', () => {
    expect(missionSignal({ ...base, lost: true }).tone).toBe('lost');
    expect(missionSignal({ ...base, lost: true, running: false }).tone).toBe('idle');
  });
  it('clamps partially reported progress', () => {
    expect([progressPercent(4, 5), progressPercent(8, 5), progressPercent(2, 0)]).toEqual([80, 100, 0]);
  });
});
