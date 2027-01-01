import { useAccessStore } from '@vben/stores';

import {
  baseRequestClient,
  requestClient,
  requestWithErrorMeta,
} from '#/api/request';

const api = '/api/v1/synthetic-vision';

export interface Camera {
  floor: string;
  id: string;
  name: string;
  online: boolean;
  unknown: boolean;
  x: number;
  y: number;
  zone: string;
}
export interface VisionState {
  archiveCount: number;
  archiveEnd: null | number;
  archiveStart: null | number;
  cameras: Camera[];
  characters: { id: string; name: string }[];
  enabled: boolean;
  events: { at: number; summary: string }[];
  ready: boolean;
  retention: number;
  storage: string;
  version: string;
}
export interface OnlineResult extends Camera {
  at?: number;
  box?: number[];
  error?: string;
  photo?: string;
  score?: number;
  state: 'failed' | 'hit' | 'miss' | 'offline' | 'scanning' | 'unavailable';
}
export interface OfflineResult {
  at: number;
  camera: string;
  id: string;
  offset: number;
  score: number;
  until: number;
}
export interface VisionJob<Row> {
  begin: null | number;
  created: number;
  done: number;
  end: null | number;
  error: string;
  failed: number;
  gaps: { begin: number; camera: string; end: number }[];
  id: string;
  planned: number;
  role: string;
  rows: Row[];
  state:
    | 'complete'
    | 'failed'
    | 'no_archive'
    | 'partial'
    | 'queued'
    | 'running';
}

export const search = {
  create: (mode: 'offline' | 'online', data: object) =>
    requestClient.post<{ id: string }>(`${api}/${mode}`, data),
  async get<Row>(mode: 'offline' | 'online', id: string) {
    return requestClient.get<VisionJob<Row>>(`${api}/${mode}/${id}`, {
      suppressGlobalError: true,
    });
  },
  async list<Row>(mode: 'offline' | 'online') {
    return requestClient.get<VisionJob<Row>[]>(`${api}/${mode}`, {
      suppressGlobalError: true,
    });
  },
  status: (signal?: AbortSignal) =>
    signal
      ? requestWithErrorMeta<VisionState>(`${api}/workspace`, {
          method: 'GET',
          signal,
        })
      : requestClient.get<VisionState>(`${api}/workspace`, {
          suppressGlobalError: true,
        }),
  toggle: (enabled: boolean, signal?: AbortSignal) =>
    requestWithErrorMeta(`${api}/setting`, {
      method: 'POST',
      data: { enabled },
      signal,
      replayAfterRefresh: false,
    }),
};

export async function evidence(id: string) {
  const token = useAccessStore().accessToken;
  const result = await baseRequestClient.get<{ data: Blob }>(
    `${api}/evidence/${id}`,
    {
      headers: { Authorization: `Bearer ${token}` },
      responseType: 'blob',
    },
  );
  const expected = id.endsWith('.mp4') ? 'video/mp4' : 'image/jpeg';
  if (
    !(result.data instanceof Blob) ||
    result.data.size === 0 ||
    result.data.type.split(';')[0] !== expected
  ) {
    throw new Error('原始证据不可用或格式错误');
  }
  return URL.createObjectURL(result.data);
}

export function time(value: null | number | undefined) {
  return value === null || value === undefined
    ? '—'
    : new Date(value * 1000).toLocaleString('zh-CN', { hour12: false });
}
