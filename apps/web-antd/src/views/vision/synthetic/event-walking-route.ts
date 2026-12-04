import type { LngLat, Point } from '#/views/device/map/amap';

interface Observation { at: number; id: number; kind: string }
interface WalkingResult { routes?: Array<{ steps?: Array<{ path?: (LngLat | Point)[] }> }> }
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
  const cached = new Map<string, Point[]>();
  const active = new Map<string, Promise<null | Point[]>>();
  const queue: (() => void)[] = [];
  let running = 0;
  let plugin: Promise<boolean> | undefined;

  function ensurePlugin() {
    if (sdk.Walking) return Promise.resolve(true);
    if (!plugin) {
      plugin = new Promise<boolean>(resolve => {
        const timer = setTimeout(() => resolve(false), timeoutMs);
        const finish = () => { clearTimeout(timer); resolve(!!sdk.Walking); };
        try { sdk.plugin('AMap.Walking', finish); } catch { finish(); }
      }).then(ready => {
        if (!ready) plugin = undefined;
        return ready;
      });
    }
    return plugin;
  }

  async function request(start: Point, end: Point): Promise<{path: Point[] | null; transient: boolean}> {
    if (!await ensurePlugin() || !sdk.Walking) return {path:null,transient:true};
    const Walking = sdk.Walking;
    return new Promise(resolve => {
      let settled=false;
      const finish = (path: Point[] | null, transient: boolean) => {
        if (settled) return;
        settled=true;
        clearTimeout(timeout);
        resolve({path,transient});
      };
      const timeout = setTimeout(() => finish(null,true), timeoutMs);
      try {
        new Walking({ hideMarkers: true }).search(start, end, (status, result) => {
          if (status !== 'complete') { finish(null,status!=='no_data'); return; }
          const path: Point[] = [];
          for (const step of result?.routes?.[0]?.steps ?? []) {
            for (const location of step.path ?? []) {
              const point: Point | undefined = Array.isArray(location) ? [location[0],location[1]]
                : typeof location?.getLng === 'function' && typeof location?.getLat === 'function'
                  ? [location.getLng(),location.getLat()] : undefined;
              const last = path.at(-1);
              if (valid(point) && (!last || !same(last, point))) path.push(point);
            }
          }
          finish(path.length >= 2 ? path : null,false);
        });
      } catch {
        finish(null,true);
      }
    });
  }

  function drain() {
    while (running < 2 && queue.length) {
      running++;
      queue.shift()!();
    }
  }

  return (start: Point, end: Point) => {
    if (!valid(start) || !valid(end) || same(start, end)) return Promise.resolve(null);
    const key = `${start.join(',')}:${end.join(',')}`;
    const pending = active.get(key);
    if (pending) return pending;
    const known = cached.get(key);
    if (known) return Promise.resolve(known);
    const work = new Promise<null | Point[]>(resolve => {
      queue.push(() => {
        void (async () => {
          let result = await request(start,end);
          if (result.transient) {
            await new Promise<void>(ready => setTimeout(ready,250));
            result = await request(start,end);
          }
          return result.path;
        })().then(path => {
          if (path) {
            if (cached.size >= 200) cached.delete(cached.keys().next().value!);
            cached.set(key,path);
          }
          return path;
        }, () => null).then(path => {
          active.delete(key);
          running--;
          drain();
          resolve(path);
        });
      });
    });
    active.set(key,work);
    drain();
    return work;
  };
}
