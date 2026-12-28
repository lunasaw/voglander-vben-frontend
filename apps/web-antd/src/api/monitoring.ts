import { requestClient } from '#/api/request';

export type MonitoringRange = '1h' | '6h' | '7d' | '15m' | '24h';

export interface MonitoringQuery {
  channelId?: string;
  deviceId?: string;
  from?: number;
  metricKeys?: string;
  nodeId?: string;
  range?: MonitoringRange;
  scope?: string;
  to?: number;
}

export interface MonitoringFreshness {
  dataAt: null | number;
  delayMs: null | number;
  state: string;
}

export interface MonitoringSource {
  delayMs: null | number;
  observedAt: null | number;
  reason: null | string;
  source: string;
  state: string;
}

export interface MonitoringMetric {
  delayMs: null | number;
  dimensions: Record<string, unknown>;
  displayName: string;
  metricKey: string;
  observedAt: null | number;
  reason: null | string;
  source: string;
  state: string;
  unit: null | string;
  value: null | number;
  valueType: string;
}

export interface MonitoringTrendPoint {
  observedAt: number;
  reason: null | string;
  state: string;
  value: null | number;
}

export interface MonitoringTrend {
  metricKey: string;
  points: MonitoringTrendPoint[];
}

export interface MonitoringDashboard {
  freshness: MonitoringFreshness;
  metrics: MonitoringMetric[];
  observedAt: number;
  schemaVersion: string;
  sources: MonitoringSource[];
  trends: MonitoringTrend[];
}

export function getMonitoringDashboard(params: MonitoringQuery = {}) {
  return requestClient.get<MonitoringDashboard>(
    '/api/v1/monitoring/dashboard',
    {
      params,
    },
  );
}
