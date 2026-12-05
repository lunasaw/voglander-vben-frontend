import type { OnvifCredentials } from './onvif';

import { requestClient } from '#/api/request';

export interface OnvifEventNotice {
  data: Record<string, string>;
  receivedAt: number;
  sequence: number;
  sourceUtc: string;
  topic: string;
}

export interface OnvifEventState {
  expiresAt: number;
  lastPulledAt: number;
  notices: OnvifEventNotice[];
  status: 'ACTIVE' | 'CLOSED' | 'EXPIRED' | 'IDLE' | 'UNSUPPORTED';
}

export type OnvifEventOperation = 'pull' | 'renew' | 'subscribe' | 'unsubscribe';

function endpoint(id: string) {
  return `/api/v1/onvif/devices/${encodeURIComponent(id)}/events`;
}

export function loadOnvifEvents(id: string) {
  return requestClient.get<OnvifEventState>(endpoint(id));
}

export function operateOnvifEvents(
  id: string,
  operation: OnvifEventOperation,
  credentials: OnvifCredentials,
) {
  return requestClient.post<OnvifEventState>(
    `${endpoint(id)}/${operation}`,
    credentials,
  );
}
