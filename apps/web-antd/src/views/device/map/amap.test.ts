import type { AMapSdk, Point } from './amap';

import { describe, expect, it, vi } from 'vitest';

import { toMapPoint } from './amap';

describe('device map datum', () => {
  const source: Point = [116.3971283, 39.9165274];

  it('does not transform an already GCJ-02 coordinate', async () => {
    const convertFrom = vi.fn();
    const sdk = { convertFrom } as unknown as AMapSdk;
    expect(await toMapPoint(sdk, source, 'GCJ02')).toEqual(source);
    expect(convertFrom).not.toHaveBeenCalled();
  });

  it('converts original GPS coordinates once, using SDK output without rounding', async () => {
    const convertFrom = vi.fn<AMapSdk['convertFrom']>((_position, _kind, done) => {
      done('complete', { locations: [{ getLng: () => 116.40337278, getLat: () => 39.91792843 }] });
    });
    const sdk = { convertFrom } as unknown as AMapSdk;
    expect(await toMapPoint(sdk, source, 'WGS84')).toEqual([116.40337278, 39.91792843]);
    expect(convertFrom).toHaveBeenCalledTimes(1);
    expect(convertFrom).toHaveBeenCalledWith(source, 'gps', expect.any(Function));
  });

  it('does not fake a location for unknown datums or failed conversion', async () => {
    const convertFrom = vi.fn<AMapSdk['convertFrom']>((_position, _kind, done) => done('error', {}));
    const sdk = { convertFrom } as unknown as AMapSdk;
    expect(await toMapPoint(sdk, source, 'UNKNOWN')).toBeNull();
    expect(await toMapPoint(sdk, source, 'WGS84')).toBeNull();
    expect(convertFrom).toHaveBeenCalledTimes(1);
  });
});
