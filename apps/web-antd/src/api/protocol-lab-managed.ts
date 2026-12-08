import type { ManagedSipEvent } from '../views/protocol-lab/managed-lab';

import { requestClient } from '#/api/request';

const client = '/api/v1/lab/client';
const platform = `${client}/platform`;
const quiet = { suppressGlobalError: true };

export type ManagedAction =
  | 'CATALOG'
  | 'CONFIG_BASIC_QUERY'
  | 'GUARD_ARM'
  | 'GUARD_DISARM'
  | 'INFO'
  | 'PLAY'
  | 'POSITION_QUERY'
  | 'PRESET_CALL_1'
  | 'PRESET_DELETE_1'
  | 'PRESET_QUERY'
  | 'PRESET_SET_1'
  | 'PTZ_DOWN'
  | 'PTZ_DOWN_LEFT'
  | 'PTZ_DOWN_RIGHT'
  | 'PTZ_LEFT'
  | 'PTZ_RIGHT'
  | 'PTZ_STOP'
  | 'PTZ_UP'
  | 'PTZ_UP_LEFT'
  | 'PTZ_UP_RIGHT'
  | 'PTZ_ZOOM_IN'
  | 'PTZ_ZOOM_OUT'
  | 'REBOOT'
  | 'RECORD_QUERY'
  | 'RECORD_START'
  | 'RECORD_STOP'
  | 'STATUS'
  | 'STOP';

interface TimelinePage {
  items: ManagedSipEvent[];
  nextAfter: number;
  reset: boolean;
}

const deviceActions = {
  catalog: { path: 'catalog/push', body: { channelCount: 3, catalogName: '内置模拟通道' } },
  info: { path: 'device-info/push', body: {} },
  keepalive: { path: 'keepalive', body: {} },
  register: { path: 'register', body: { expires: 1800 } },
  unregister: { path: 'unregister', body: {} },
} as const;

export const managedLab = {
  command: (action: ManagedAction, signal: AbortSignal) =>
    requestClient.post<{ accepted: boolean }>(`${platform}/command`, { action }, { ...quiet, signal }),
  device: (action: keyof typeof deviceActions, signal: AbortSignal) => {
    const { path, body } = deviceActions[action];
    return requestClient.post(`${client}/${path}`, body, { ...quiet, signal });
  },
  timeline: (after: number, signal: AbortSignal) =>
    requestClient.get<TimelinePage>(`${platform}/timeline`, { ...quiet, params: { after }, signal }),
};
