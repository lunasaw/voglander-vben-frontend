import type { SampleHistoryEvent, SampleProtocol } from '#/components/sample-device-history';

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

export type SamplePin = Pin & { history?: SampleHistoryEvent[]; protocol: SampleProtocol };

export type MapRow =
  | { key: string; pin: Pin; protocol?: never }
  | { key: string; pin: SamplePin; protocol: SampleProtocol };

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
