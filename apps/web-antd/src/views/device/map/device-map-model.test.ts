import type { Pin } from './device-map-model';

import { describe, expect, it } from 'vitest';

import { deviceMapRows, filterMapRows, mapLocation, needsCoordinateNotice } from './device-map-model';

const gb: Pin = { coordinateSystem:'GCJ02',deviceId:'001',name:'国标东门',protocol:'GB28181',
  startupExample:true,raw:[116.397,39.909],status:0 };
const onvif: Pin = { coordinateSystem:'WGS84',deviceId:'001',name:'仓库入口',protocol:'ONVIF',
  raw:[116.391,39.904],status:-1 };
const unknown: Pin = { coordinateSystem:'UNKNOWN',deviceId:'002',name:'停车场',protocol:'GB28181',
  raw:[116.401,39.902],status:1 };

describe('device map uses the protocol rosters', () => {
  it('builds identities from actual protocol and ID, retaining datum and startup history', () => {
    const rows = deviceMapRows([gb,onvif,unknown]);
    expect(rows.map(row => [row.key, row.pin.coordinateSystem])).toEqual([
      ['GB28181:001','GCJ02'], ['ONVIF:001','WGS84'], ['GB28181:002','UNKNOWN'],
    ]);
    expect(rows[0]?.pin).toBe(gb);
    expect(rows[0]?.pin.startupExample).toBe(true);
    expect(deviceMapRows(undefined)).toEqual([]);
  });

  it('matches exact IDs or fuzzy names and combines both filters on the same rows', () => {
    const rows = deviceMapRows([gb,onvif,unknown]);
    expect(filterMapRows(rows, { query:'入口', protocol:'ONVIF', hasLocation: true }).map(row=>row.pin)).toEqual([onvif]);
    expect(filterMapRows(rows, { query:'001', protocol:'all', hasLocation: false }).map(row=>row.pin)).toEqual([gb,onvif]);
    expect(filterMapRows(rows, { query:'停车场', protocol:'all', hasLocation: true })).toEqual([]);
    expect(filterMapRows(rows, { query:'  停车 ', protocol:'GB28181', hasLocation: false }).map(row=>row.pin)).toEqual([unknown]);
  });

  it('never claims no fix or out-of-range data are mappable; flags unknown reported datum', () => {
    const invalid={...gb,raw:[NaN, 39] as Pin['raw']};
    expect(mapLocation(unknown)).toBe('unknown-datum');
    expect(mapLocation({...gb, raw:null})).toBe('not-reported');
    expect(mapLocation(invalid)).toBe('not-reported');
    expect(mapLocation(gb)).toBe('mappable');
    expect(needsCoordinateNotice(deviceMapRows([gb,onvif]))).toBe(false);
    expect(needsCoordinateNotice(deviceMapRows([gb,unknown]))).toBe(true);
  });
});
