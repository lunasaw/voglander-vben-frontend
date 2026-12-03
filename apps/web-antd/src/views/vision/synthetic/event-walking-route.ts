import type { LngLat, Point } from '#/views/device/map/amap';

interface Observation { at: number; id: number; kind: string }
interface WalkingResult { routes?: Array<{ steps?: Array<{ path?: LngLat[] }> }> }
export interface WalkingSdk {
  Walking?: new (options: { hideMarkers: boolean }) => {
    search: (start: Point, end: Point, done: (status: string, result?: WalkingResult) => void) => void;
  };
  plugin: (name: string, callback: () => void) => void;
}

const same = (a: Point, b: Point) => a[0] === b[0] && a[1] === b[1];
function valid(point?: Point): point is Point {
  return !!point && point.every(Number.isFinite)
    && Math.abs(point[0]) <= 180 && Math.abs(point[1]) <= 90;
}

/** Missing observation coordinates break the route. Loss events never create a position. */
export function walkSegments(events: Observation[], coords: Map<number, Point>) {
  const hits = [...new Map(events.filter(e => e.kind === 'locked' || e.kind === 'reacquired')
    .map(e => [e.id, e])).values()].sort((a, b) => a.at - b.at || a.id - b.id);
  return hits.slice(1).flatMap((next, index) => {
    const prior = hits[index]!;
    const start = coords.get(prior.id);
    const end = coords.get(next.id);
    if (!valid(start) || !valid(end) || same(start, end)) return [];
    return [{ key: `${prior.id}:${next.id}`, start, end }];
  });
}

export function createWalkingPlanner(sdk: WalkingSdk, timeoutMs = 6500) {
  const cache = new Map<string, Promise<null | Point[]>>();
  let prior: Promise<unknown> = Promise.resolve();
  function request(start: Point, end: Point) {
    return new Promise<null | Point[]>((resolve) => {
      const finish = (result: null | Point[]) => {
        clearTimeout(timeout);
        resolve(result);
      };
      const timeout = setTimeout(() => finish(null), timeoutMs);
      try {
        sdk.plugin('AMap.Walking', () => {
          if (!sdk.Walking) { finish(null); return; }
          try {
            new sdk.Walking({ hideMarkers: true }).search(start, end, (status, result) => {
              if (status !== 'complete') { finish(null); return; }
              const path: Point[] = [];
              for (const step of result?.routes?.[0]?.steps ?? []) {
                for (const location of step.path ?? []) {
                  if (typeof location?.getLng !== 'function' || typeof location?.getLat !== 'function') continue;
                  const point: Point = [location.getLng(), location.getLat()];
                  const last = path.at(-1);
                  if (valid(point) && (!last || !same(last, point))) path.push(point);
                }
              }
              finish(path.length >= 2 ? path : null);
            });
          } catch {
            finish(null);
          }
        });
      } catch {
        finish(null);
      }
    });
  }
  return (start: Point, end: Point) => {
    if (!valid(start) || !valid(end) || same(start, end)) return Promise.resolve(null);
    const key = `${start.join(',')}:${end.join(',')}`;
    const existing = cache.get(key);
    if (existing) return existing;
    const work = prior.then(() => request(start, end));
    prior = work;
    if (cache.size >= 200) cache.delete(cache.keys().next().value!);
    cache.set(key, work);
    return work;
  };
}
