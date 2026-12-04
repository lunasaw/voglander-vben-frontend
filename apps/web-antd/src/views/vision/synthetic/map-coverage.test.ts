import { expect,it } from 'vitest';
import { visibleCoverage } from './map-coverage';

it('does not treat one decoded tile as a usable satellite view',()=>{
  const view={left:0,top:0,right:600,bottom:400};
  const row={left:0,top:0,right:600,bottom:200};
  expect(visibleCoverage(view,[row])).toBe(.5);
  expect(visibleCoverage(view,[row,{left:0,top:200,right:600,bottom:400}])).toBe(1);
  expect(visibleCoverage(view,[])).toBe(0);
});
