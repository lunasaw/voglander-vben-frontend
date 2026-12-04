import { expect,it } from 'vitest';
import { tileKind, visibleCoverage } from './map-coverage';

it('does not treat one decoded tile as a usable satellite view',()=>{
  const view={left:0,top:0,right:600,bottom:400};
  const row={left:0,top:0,right:600,bottom:200};
  expect(visibleCoverage(view,[row])).toBe(.5);
  expect(visibleCoverage(view,[row,{left:0,top:200,right:600,bottom:400}])).toBe(1);
  expect(visibleCoverage(view,[])).toBe(0);
});

it('distinguishes approved road, satellite and non-tile URLs', () => {
  const app = 'https://voglander.example';
  const classify = (url: string) => tileKind(new URL(url), app);
  expect(classify('https://wprd01.is.autonavi.com/appmaptile?style=7')).toBe('road');
  expect(classify('https://webst01.is.autonavi.com/appmaptile?style=6')).toBe('satellite');
  expect(classify(app + '/_AMapService/v4/tile?style=8')).toBe('road');
  expect(classify(app + '/_AMapService/v3/direction/walking')).toBeUndefined();
  expect(classify('https://amap.com.example/appmaptile?style=7')).toBeUndefined();
});
