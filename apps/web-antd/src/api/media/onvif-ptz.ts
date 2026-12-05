import type { OnvifCredentials } from './onvif';

import { requestWithErrorMeta } from '#/api/request';

export interface OnvifPtzVector {
  pan: number;
  tilt: number;
  zoom: number;
}

export type OnvifPtzMode = 'absolute' | 'continuous' | 'relative';

export interface OnvifPtzStatus {
  panTiltState?: string;
  position?: null | OnvifPtzVector;
  utc?: string;
  zoomState?: string;
}

export interface OnvifPtzPreset {
  name: string;
  position?: null | OnvifPtzVector;
  token: string;
}

interface Request {
  credentials: OnvifCredentials;
  profile: string;
}

function post<T>(id: string, action: string, request: Request) {
  return requestWithErrorMeta<T>(
    `/api/v1/onvif/devices/${encodeURIComponent(id)}/ptz/${action}`,
    { data: request, method: 'POST' },
  );
}

export const onvifPtz = {
  go: (id: string, input: Request & { preset: string }) =>
    post<void>(id, 'presets/goto', input),
  move: (id: string, input: Request & OnvifPtzVector & { mode: OnvifPtzMode }) =>
    post<void>(id, 'move', input),
  presets: (id: string, input: Request) =>
    post<OnvifPtzPreset[]>(id, 'presets', input),
  remove: (id: string, input: Request & { preset: string }) =>
    post<void>(id, 'presets/remove', input),
  set: (id: string, input: Request & { name: string; preset?: string }) =>
    post<{ token: string }>(id, 'presets/set', input),
  status: (id: string, input: Request) =>
    post<OnvifPtzStatus>(id, 'status', input),
  stop: (id: string, input: Request) => post<void>(id, 'stop', input),
};
