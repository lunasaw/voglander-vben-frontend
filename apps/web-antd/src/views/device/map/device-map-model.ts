import type { SampleHistoryEvent, SampleProtocol } from '#/components/sample-device-history';

import type { Point } from './amap';

export interface Pin {
  coordinateSystem: string;
  deviceId: string;
  name?: string;
  onvifId?: null | string;
  protocol?: SampleProtocol;
  raw?: null | Point;
  receivedAt?: null | string;
  reportedAt?: null | string;
  startupExample?: boolean;
  startupHistory?: SampleHistoryEvent[];
  status: number;
}

export interface MapRow {
  key: string;
  pin: Pin;
  protocol: SampleProtocol;
}

interface MapFilters {
  hasLocation: boolean;
  protocol: 'all' | SampleProtocol;
  query: string;
}

export function deviceMapRows(devices: Pin[] = []): MapRow[] {
  return devices.map((pin) => {
    // Older overview responses were GB28181-only and omitted protocol.
    const protocol = pin.protocol ?? 'GB28181';
    return { key: `${protocol}:${pin.deviceId}`, pin, protocol };
  });
}

export function mapLocation(pin: Pin) {
  const raw = pin.raw;
  if (!raw || raw.length !== 2 || !raw.every(Number.isFinite) ||
      Math.abs(raw[0]) > 180 || Math.abs(raw[1]) > 90 ||
      (raw[0] === 0 && raw[1] === 0)) {
    return 'not-reported';
  }
  const datum = pin.coordinateSystem?.toUpperCase();
  return datum === 'GCJ02' || datum === 'WGS84' ? 'mappable' : 'unknown-datum';
}

export function filterMapRows(rows: MapRow[], filters: MapFilters) {
  const query = filters.query.trim().toLocaleLowerCase();
  return rows.filter(({ pin, protocol }) => (
    (filters.protocol === 'all' || filters.protocol === protocol) &&
    (!filters.hasLocation || mapLocation(pin) === 'mappable') &&
    (!query || `${pin.name ?? ''} ${pin.deviceId} ${pin.onvifId ?? ''}`.toLocaleLowerCase().includes(query))
  ));
}

export function needsCoordinateNotice(rows: MapRow[]): boolean {
  return rows.some(({ pin }) => mapLocation(pin) === 'unknown-datum');
}
