import type { Point } from '#/views/device/map/amap';

import { describe, expect, it, vi } from 'vitest';

import { createWalkingPlanner, walkSegments } from './event-walking-route';

describe('event-based route planning', () => {
  it('uses adjacent observed events, not loss events, and does not jump across unknown locations', () => {
    const observed = [
      { id: 1, kind: 'locked', at: 10 },
      { id: 2, kind: 'lost', at: 20 },
      { id: 3, kind: 'reacquired', at: 30 },
      { id: 4, kind: 'reacquired', at: 40 },
      { id: 5, kind: 'reacquired', at: 50 },
    ];
    expect(walkSegments(observed, new Map([[1, [116, 40]], [3, [116.1, 40]], [5, [116.3, 40]]])))
      .toEqual([{ key: '1:3', start: [116, 40], end: [116.1, 40] }]);
  });

  it('does not route confirm-only duplicates of the same hit or same-location points', () => {
    expect(walkSegments([{ id: 1, kind: 'locked', at: 5 }, { id: 1, kind: 'reacquired', at: 5 },
      { id: 2, kind: 'reacquired', at: 10 }], new Map([[1, [116, 40]], [2, [116, 40]]])))
      .toEqual([]);
  });

  it('uses the real non-straight route returned by the walking provider and deduplicates shared step endpoints', async () => {
    const p = (lng: number, lat: number) => ({ getLng: () => lng, getLat: () => lat });
    const search = vi.fn((_from: Point, _to: Point, done: (status: string, result: { routes: Array<{ steps: Array<{ path: ReturnType<typeof p>[] }> }> }) => void) => done('complete', { routes: [{ steps: [
      { path: [p(116, 40), p(116, 40.1)] },
      { path: [p(116, 40.1), p(116.1, 40)] },
    ] }] }));
    const walk = createWalkingPlanner({ plugin: (_, ready) => ready(), Walking: class { search = search; } });
    const promise = walk([116, 40], [116.1, 40]);
    expect(walk([116, 40], [116.1, 40])).toBe(promise);
    expect(await promise).toEqual([[116, 40], [116, 40.1], [116.1, 40]]);
    expect(search).toHaveBeenCalledOnce();
  });

  it('returns unavailable instead of making up a straight line', async () => {
    const walk = createWalkingPlanner({ plugin: (_, ready) => ready(),
      Walking: class { search = (_: unknown, __: unknown, done: (status: string) => void) => done('no_data'); } });
    expect(await walk([116, 40], [116.1, 40])).toBeNull();
  });
});

it('retries a transient provider error and keeps a successful route in cache', async () => {
  const p=(lng:number,lat:number)=>({getLng:()=>lng,getLat:()=>lat});
  let calls=0;
  const walk=createWalkingPlanner({plugin:(_, ready)=>ready(),Walking:class {
    search(_start:Point,_end:Point,done:(status:string,data?:{routes:{steps:{path:ReturnType<typeof p>[]}[]}[]})=>void) {
      if(++calls===1) return done('error');
      done('complete',{routes:[{steps:[{path:[p(116,40),p(116.1,40.1)]}]}]});
    }
  }},1000);
  expect(await walk([116,40],[116.1,40.1])).toEqual([[116,40],[116.1,40.1]]);
  await walk([116,40],[116.1,40.1]);
  expect(calls).toBe(2);
});

it('does not cache a failed plan forever or request all segments sequentially', async () => {
  const calls:{complete:()=>void; start:Point}[]=[];
  const walk=createWalkingPlanner({plugin:(_, ready)=>ready(), Walking:class {
    search(from:Point,_:Point,done:(status:string)=>void) {
      calls.push({start:from,complete:()=>done('no_data')});
    }
  }},1000);
  const first=walk([116,40],[116.1,40]);
  const second=walk([116.1,40],[116.2,40]);
  await vi.waitFor(()=>expect(calls).toHaveLength(2));
  calls[0]!.complete();calls[1]!.complete();
  expect(await first).toBeNull();expect(await second).toBeNull();
  const repeat=walk([116,40],[116.1,40]);
  await vi.waitFor(()=>expect(calls).toHaveLength(3));
  calls[2]!.complete();
  expect(await repeat).toBeNull();
});
