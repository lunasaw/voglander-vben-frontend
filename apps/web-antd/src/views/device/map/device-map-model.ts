import type { SampleHistoryEvent, SampleProtocol } from '#/components/sample-device-history';

import type { Point } from './amap';

export interface MapRegion { code: string; label: string }

export interface Pin {
  coordinateSystem: string;
  deviceId: string;
  name?: string;
  onvifId?: null | string;
  protocol?: SampleProtocol;
  raw?: null | Point;
  regionPath?: MapRegion[];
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
    (!query || `${pin.name ?? ''} ${pin.deviceId} ${pin.onvifId ?? ''} ${(pin.regionPath ?? []).map(({ code, label }) => `${label} ${code}`).join(' ')}`.toLocaleLowerCase().includes(query))
  ));
}

export function needsCoordinateNotice(rows: MapRow[]): boolean {
  return rows.some(({ pin }) => mapLocation(pin) === 'unknown-datum');
}

export type MapListEntry =
  | { count: number; depth: number; id: string; kind: 'region'; label: string; open: boolean }
  | { depth: number; id: string; kind: 'device'; row: MapRow };

export function visibleMapList(rows: MapRow[], expanded: ReadonlySet<string>, searchCollapsed?: ReadonlySet<string>): MapListEntry[] {
  interface Branch { children: Map<string, Branch>; count: number; region: MapRegion; rows: MapRow[] }
  const roots = new Map<string, Branch>();
  for (const row of rows) {
    const path = row.pin.regionPath?.length ? row.pin.regionPath : [{ code: 'unassigned', label: '未分配区域' }];
    let children = roots;
    for (const [i, region] of path.entries()) {
      let node = children.get(region.code);
      if (!node) {
        node = { children: new Map(), count: 0, region, rows: [] };
        children.set(region.code, node);
      }
      node.count++;
      if (i === path.length - 1) node.rows.push(row);
      children = node.children;
    }
  }
  const result: MapListEntry[] = [];
  const walk = (nodes: Map<string, Branch>, depth: number) => {
    const sorted = [...nodes.values()].sort((a, b) => a.region.code.localeCompare(b.region.code));
    for (const { children, count, region, rows } of sorted) {
      const open = searchCollapsed ? !searchCollapsed.has(region.code) : expanded.has(region.code);
      result.push({ count, depth, id: region.code, kind: 'region', label: region.label, open });
      if (!open) continue;
      walk(children, depth + 1);
      for (const row of rows) result.push({ depth: depth + 1, id: row.key, kind: 'device', row });
    }
  };
  walk(roots, 0);
  return result;
}
