import type { Point } from '#/views/device/map/amap';

export type FixtureCamera = 'east' | 'north' | 'plaza' | 'studio' | 'west';

export const ZONES: Record<FixtureCamera, string> = {
  north: 'A 区 · 北门', studio: 'B 区 · 实验室', west: 'C 区 · 西廊',
  plaza: 'D 区 · 广场', east: 'E 区 · 东门',
};
export const CAMERAS = Object.keys(ZONES) as FixtureCamera[];

/** Marker-local direction only: never creates a point/line inside unseen space. */
export function observedRoute(events: {id:number;kind:string}[], coordinates: Map<number,Point>) {
  const hits=events.filter(e=>e.kind==='locked'||e.kind==='reacquired');
  return hits.flatMap((e,i)=>{
    const at=coordinates.get(e.id);
    if(!at)return [];
    const next=coordinates.get(hits[i+1]?.id??-1);
    const dx=next&&(next[0]-at[0])*Math.cos(at[1]*Math.PI/180);
    const dy=next&&at[1]-next[1];
    const heading=dx||dy?Math.atan2(dy??0,dx??0)*180/Math.PI:null;
    return [{id:e.id,order:i+1,heading}];
  });
}
