import type { Topology } from './policy';

import { requestClient } from '#/api/request';

export interface DispatchStatus {
  dispatchEnabled?: boolean;
  enabled: boolean;
  readOnly?: boolean;
}

export interface RouteAllocation {
  createdAt: number | string;
  deviceId: string;
  leaseId: string;
  nodeId: string;
  operation: string;
  reason: string;
  region: string;
  sessionId?: string;
}

export interface PolicyAudit {
  changedAt: number | string;
  operator: string;
  revision: number;
  summary: string;
}

const base = '/api/v1/media-orchestration';
const options = (signal?: AbortSignal) => ({ signal, suppressGlobalError: true });
export const fetchStatus = (signal?: AbortSignal) => requestClient.get<DispatchStatus>(`${base}/status`, options(signal));
export const fetchTopology = (signal?: AbortSignal) => requestClient.get<Topology>(`${base}/topology`, options(signal));
export const updateTopology = (data: Topology, signal?: AbortSignal) => requestClient.put<Topology>(`${base}/topology`, data, options(signal));
export const fetchAllocations = (signal?: AbortSignal) => requestClient.get<RouteAllocation[]>(`${base}/allocations`, { ...options(signal), params: { limit: 50 } });
export const fetchAudit = (signal?: AbortSignal) => requestClient.get<PolicyAudit[]>(`${base}/audit`, { ...options(signal), params: { limit: 50 } });
