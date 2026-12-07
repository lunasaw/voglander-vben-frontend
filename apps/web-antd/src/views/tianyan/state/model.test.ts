import type { Observation } from '../api/types';

import { describe, expect, it } from 'vitest';

import {
  activeRouteLegs,
  canFollowNeighbor,
  compactObservations,
  revisionStore,
} from './model';

function observation(
  id: string,
  cameraId: string,
  kind: Observation['kind'],
  seconds = 0,
): Observation {
  return {
    cameraId,
    kind,
    observationId: id,
    observedAt: new Date(seconds * 1000).toISOString(),
    receivedAt: new Date(seconds * 1000).toISOString(),
    revision: 1,
    taskId: 'task-1',
  };
}

describe('天眼 F1/F2 state', () => {
  it('ignores stale replays, retains tombstones, and rejects stale corrections', () => {
    const store = revisionStore<{ revision: number }>();
    expect(store.upsert('a', { revision: 3 })).toBe(true);
    expect(store.remove('a', 4)).toBe(true);
    expect(store.upsert('a', { revision: 3 })).toBe(false);
    expect(store.values()).toEqual([]);
    expect(store.upsert('a', { revision: 5 })).toBe(true);
  });
  it('groups repeated misses by camera without conflating offline/errors', () => {
    expect(
      compactObservations([
        observation('d', 'B', 'ERROR', 4),
        observation('c', 'A', 'NO_MATCH', 3),
        observation('a', 'A', 'NO_MATCH', 1),
        observation('b', 'A', 'NO_MATCH', 2),
      ]).map((x) => [x.id, x.last.kind, x.count]),
    ).toEqual([
      ['a', 'NO_MATCH', 3],
      ['d', 'ERROR', 1],
    ]);
  });
  it('no gaps become locations, and returning to a camera is directional', () => {
    const point = { crs: 'GCJ02' as const, latitude: 31, longitude: 121 };
    const entries = ['A', 'B', 'C', 'A'].map((c, i) => ({
      ...observation(String(i), c, 'HIT', i * 10),
      position: { ...point, longitude: c.charCodeAt(0) },
    }));
    entries.splice(2, 0, {
      ...observation('gap', 'B', 'NO_MATCH', 11),
      position: point,
    });
    expect(activeRouteLegs(entries).map((x) => x.key)).toEqual([
      '0:1',
      '1:2',
      '2:3',
    ]);
  });
  it('honors threshold, scope, replay and both forms of pause', () => {
    const eligible = {
      candidateRegion: 'B',
      block: false,
      city: true,
      connected: true,
      isNew: true,
      neighbors: new Set(['B']),
      now: 60_000,
      quietSince: 0,
    };
    expect(canFollowNeighbor(eligible)).toBe(true);
    expect(canFollowNeighbor({ ...eligible, now: 59_999 })).toBe(false);
    expect(canFollowNeighbor({ ...eligible, block: true })).toBe(false);
    expect(canFollowNeighbor({ ...eligible, isNew: false })).toBe(false);
    expect(canFollowNeighbor({ ...eligible, candidateRegion: 'C' })).toBe(
      false,
    );
  });
});
