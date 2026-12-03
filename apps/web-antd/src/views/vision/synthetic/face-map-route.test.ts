import { describe, expect, it } from 'vitest';
import { observedRoute } from './face-map-route';

describe('observed camera route', () => {
  it('assigns sequence and points from observed endpoints without spanning a gap', () => {
    expect(observedRoute([
      { id:1,kind:'locked' },{ id:2,kind:'lost' },{ id:3,kind:'reacquired' },
      { id:4,kind:'lost' },{ id:5,kind:'reacquired' },
    ],new Map([[1,[116,40]], [3,[117,40]], [5,[117,41]]]))).toEqual([
      { id:1,order:1,heading:0 },{ id:3,order:2,heading:-90 },{ id:5,order:3,heading:null },
    ]);
  });
  it('does not bridge a hit whose device coordinate is unknown', () => {
    expect(observedRoute([{id:1,kind:'locked'},{id:2,kind:'reacquired'},{id:3,kind:'reacquired'}],
      new Map([[1,[116,40]],[3,[117,40]]]))).toEqual([
      {id:1,order:1,heading:null},{id:3,order:3,heading:null},
    ]);
  });
});
