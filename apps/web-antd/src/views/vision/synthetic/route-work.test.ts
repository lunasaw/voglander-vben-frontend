import type { Point } from '#/views/device/map/amap';

import { expect, it, vi } from 'vitest';
import { createRouteWork } from './route-work';

const a={key:'a',start:[116,40] as Point,end:[116.1,40] as Point};
const b={key:'b',start:[116.1,40] as Point,end:[116.2,40] as Point};
const geometry:Point[]=[[116,40],[116.03,40.015],[116.1,40]];
it('retains successful segments, retries only failures, and ignores results for removed events',async()=>{
  const received=new Map<string,(path:Point[]|null)=>void>();
  const plan=vi.fn((segment:typeof a)=>new Promise<Point[]|null>(resolve=>received.set(segment.key,resolve)));
  const result=createRouteWork(plan);
  result.sync([a,b]);
  result.sync([a,b]);
  expect(plan).toHaveBeenCalledTimes(2);
  received.get('a')!(geometry);
  received.get('b')!(null);
  await Promise.resolve();
  expect(result.read().map(s=>s.state)).toEqual(['ready','failed']);
  result.retry();
  expect(plan).toHaveBeenCalledTimes(3);
  result.sync([a]);
  received.get('b')!(geometry);
  await Promise.resolve();
  expect(result.read()).toEqual([{segment:a,state:'ready',path:geometry}]);
});
