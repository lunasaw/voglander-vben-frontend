import type { Point } from '#/views/device/map/amap';

export interface RouteSegment { end: Point; key: string; start: Point }
export type SegmentState =
  { segment: RouteSegment; state: 'failed' | 'pending' } |
  { path: Point[]; segment: RouteSegment; state: 'ready' };

const identity = (s: RouteSegment) => `${s.key}:${s.start.join(',')}:${s.end.join(',')}`;

/** A task's route overlays are independent of timeline focus and basemap style. */
export function createRouteWork(plan: (segment: RouteSegment) => Promise<Point[] | null>,
  changed: (entries: SegmentState[]) => void = () => {}) {
  const states = new Map<string, SegmentState>();
  const read = () => [...states.values()];
  const emit = () => changed(read());
  function start(key: string, segment: RouteSegment) {
    const pending: SegmentState = {segment,state:'pending'};
    states.set(key,pending);
    function settle(path: Point[] | null) {
      if(states.get(key)!==pending) return;
      states.set(key,path ? {segment,state:'ready',path} : {segment,state:'failed'});
      emit();
    }
    try { void plan(segment).then(settle,()=>settle(null)); } catch { settle(null); }
  }
  return {
    read,
    sync(segments: RouteSegment[]) {
      const keep = new Set(segments.map(identity));
      let touched=false;
      for(const key of states.keys()) if(!keep.has(key)) {states.delete(key);touched=true;}
      for(const segment of segments) {
        const key=identity(segment);
        if(!states.has(key)) {start(key,segment);touched=true;}
      }
      if(touched) emit();
    },
    retry() {
      for(const [key,entry] of states) if(entry.state==='failed') start(key,entry.segment);
      emit();
    },
  };
}
