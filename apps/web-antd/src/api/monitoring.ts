import { requestClient } from '#/api/request';

export namespace MonitoringApi {
  export type MetricState =
    | 'FRESH'
    | 'PARTIAL'
    | 'STALE'
    | 'UNAVAILABLE'
    | 'UNKNOWN';

  export interface Freshness {
    dataAt: null | number;
    delayMs: null | number;
    state: MetricState;
  }

  export interface Source {
    delayMs: null | number;
    observedAt: null | number;
    reason: null | string;
    source: string;
    state: MetricState;
  }

  export interface Metric {
    dimensions: Record<string, unknown>;
    displayName: string;
    metricKey: string;
    observedAt: null | number;
    reason: null | string;
    source: string;
    state: MetricState;
    unit: null | string;
    value: null | number;
    valueType: string;
  }

  export interface Point {
    observedAt: null | number;
    reason: null | string;
    state: MetricState;
    value: null | number;
  }

  export interface Trend {
    metricKey: string;
    points: Point[];
  }

  export interface Dashboard {
    freshness: Freshness;
    metrics: Metric[];
    observedAt: number;
    schemaVersion: string;
    sources: Source[];
    trends: Trend[];
  }

  export interface SnapshotPage {
    freshness: Freshness;
    items: Point[];
    metric: {
      displayName: string;
      metricKey: string;
      unit: string;
      valueType: string;
    };
    observedAt: number;
    page: number;
    size: number;
    total: number;
  }

  export interface DashboardQuery {
    channelId?: string;
    deviceId?: string;
    from?: number;
    metricKeys?: string;
    nodeId?: string;
    range?: string;
    scope?: string;
    to?: number;
  }

  export function getDashboard(query: DashboardQuery) {
    return requestClient.get<Dashboard>('/api/v1/monitoring/dashboard', {
      params: query,
      suppressGlobalError: true,
    });
  }

  export function getSnapshots(
    metricKey: string,
    query: DashboardQuery & { page?: number; size?: number },
  ) {
    return requestClient.get<SnapshotPage>(
      `/api/v1/monitoring/metrics/${encodeURIComponent(metricKey)}/snapshots`,
      { params: query, suppressGlobalError: true },
    );
  }
}
