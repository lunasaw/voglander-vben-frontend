export interface RegionCatalogEntry {
  code: string;
  hasChildren: boolean;
  label: string;
  level: string;
  parentCode?: null | string;
}

export interface RegionCatalogSelection {
  catalogIdentity?: string;
  regionCode: string;
  regionVersion: string;
}

export type RegionLookupSource = 'amap' | 'offline';

export interface RegionLookupParams {
  q: string;
  regionVersion?: string;
  source: RegionLookupSource;
}

export interface RegionLookupResult {
  catalogIdentity?: string;
  items: RegionCatalogEntry[];
  providerStatus:
    | 'DISABLED'
    | 'MATCHED'
    | 'NO_MATCH'
    | 'NOT_REQUESTED'
    | 'UNAVAILABLE';
  regionVersion: string;
  source: RegionLookupSource;
}

export type RegionLookup = (
  params: RegionLookupParams,
  signal: AbortSignal,
) => Promise<RegionLookupResult>;
