import type { Point } from './amap';

export interface Pin {
  coordinateSystem: string;
  deviceId: string;
  name?: string;
  raw?: null | Point;
  receivedAt?: string;
  reportedAt?: string;
  status: number;
}

export type Protocol = 'GB28181' | 'ONVIF';
export type SamplePin = Pin & { protocol: Protocol };

export interface MapRow {
  key: string;
  pin: Pin;
  protocol?: Protocol;
}

export function assembleMapRows(
  live: Pin[] = [],
  samples: SamplePin[] = [],
): MapRow[] {
  return [
    ...live.map((pin) => ({ key: `live:${pin.deviceId}`, pin })),
    ...samples.map((pin) => ({
      key: `sample:${pin.deviceId}`,
      pin,
      protocol: pin.protocol,
    })),
  ];
}

export function needsCoordinateNotice(rows: MapRow[]): boolean {
  return rows.some(({ pin, protocol }) => {
    const datum = pin.coordinateSystem?.toUpperCase();
    return !protocol && !!pin.raw && datum !== 'GCJ02' && datum !== 'WGS84';
  });
}
