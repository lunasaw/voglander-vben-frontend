import type { ImageApi } from './types';

import { useAccessStore } from '@vben/stores';

import {
  baseRequestClient,
  requestClient,
  requestWithErrorMeta,
} from '#/api/request';

const rulePath = '/api/v1/image-collection-region-rules';

export type RegionRuleExecutionState =
  | 'DISABLED'
  | 'ELIGIBLE'
  | 'SCHEDULER_DISABLED'
  | 'WAITING_FOR_DEVICES';

export interface RegionRuleDraft extends ImageApi.CollectionRegionSelection {
  intervalSeconds: number;
  taskName: string;
}

export interface RegionRule extends RegionRuleDraft {
  createdAtMs: number;
  definitionState: 'DISABLED' | 'ENABLED';
  executionState: RegionRuleExecutionState;
  lastEvaluatedAtMs: null | number;
  ownerId: number;
  regionPath: Array<{ code: string; label: string }>;
  revision: number;
  ruleId: string;
  updatedAtMs: number;
}

interface RegionRulePage {
  items: RegionRule[];
  nextCursor: null | string;
}

export async function getRegionRulesCapability(signal: AbortSignal) {
  const token = useAccessStore().accessToken;
  if (!token) return false;
  // An optional endpoint on older or unauthorized deployments must not
  // trigger global authentication recovery, notifications, or page redirects.
  try {
    const { data } = await baseRequestClient.get<{
      data: { code: number; data?: { schedulerEnabled?: boolean } };
    }>(`${rulePath}/capabilities`, {
      headers: { Authorization: `Bearer ${token}` },
      signal,
    });
    return data.code === 0 && data.data?.schedulerEnabled === true;
  } catch {
    return false;
  }
}

export function createRegionRule(body: RegionRuleDraft, key: string) {
  return requestWithErrorMeta<RegionRule>(rulePath, {
    data: body,
    headers: { 'Idempotency-Key': key },
    method: 'POST',
  });
}

export function listRegionRules(after?: string, signal?: AbortSignal) {
  return requestClient.get<RegionRulePage>(rulePath, {
    params: { after, limit: 50 },
    signal,
    suppressGlobalError: true,
  });
}

export function getRegionRule(ruleId: string, signal?: AbortSignal) {
  return requestClient.get<RegionRule>(
    `${rulePath}/${encodeURIComponent(ruleId)}`,
    { signal, suppressGlobalError: true },
  );
}

export function disableRegionRule(ruleId: string) {
  return requestClient.post<RegionRule>(
    `${rulePath}/${encodeURIComponent(ruleId)}/disable`,
    undefined,
    { suppressGlobalError: true },
  );
}
