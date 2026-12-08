import { describe, expect, it } from 'vitest';

import { assembleMapRows, needsCoordinateNotice, type Pin } from './device-map-model';

const live = (coordinateSystem: string, raw: Pin['raw'] = [116, 40]): Pin => ({
  coordinateSystem, deviceId: 'device-1', raw, status: 1,
});

describe('device map overview', () => {
  it('keeps sample identities separate from real devices and preserves each datum', () => {
    const rows = assembleMapRows([live('UNKNOWN')], [
      { ...live('GCJ02'), protocol: 'GB28181' },
      { ...live('WGS84'), deviceId: 'device-2', protocol: 'ONVIF' },
    ]);
    expect(rows.map(({ key, pin, protocol }) => [key, pin.coordinateSystem, protocol])).toEqual([
      ['live:device-1', 'UNKNOWN', undefined],
      ['sample:device-1', 'GCJ02', 'GB28181'],
      ['sample:device-2', 'WGS84', 'ONVIF'],
    ]);
    expect(needsCoordinateNotice(rows)).toBe(true);
  });

  it('warns only about actual real coordinates with an unconfirmed datum', () => {
    expect(needsCoordinateNotice(assembleMapRows(undefined, [{ ...live('UNKNOWN'), protocol: 'ONVIF' }]))).toBe(false);
    expect(needsCoordinateNotice(assembleMapRows([live('UNKNOWN', null), live('WGS84')]))).toBe(false);
    expect(needsCoordinateNotice(assembleMapRows([live('unknown')]))).toBe(true);
    expect(needsCoordinateNotice(assembleMapRows([live('GCJ02')]))).toBe(false);
  });
});
