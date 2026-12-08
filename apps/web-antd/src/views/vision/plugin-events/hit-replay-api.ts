import type { HitReplayGrant } from './hit-replay';

import { useAppConfig } from '@vben/hooks';
import { useAccessStore } from '@vben/stores';

const { apiURL } = useAppConfig(import.meta.env, import.meta.env.PROD);
const id = /^[a-zA-Z0-9_-]{1,128}$/;
const cursorPattern = /^[1-9][0-9]{0,18}$/;
type EventScope = { taskId:string; eventId:string; eventCursor:string };
export type ReplayCapability = { available:boolean; reason:'CHECK_EVENT' | 'ARCHIVE_SOURCE_UNAVAILABLE' };

export function projectReplayLocator(
  json: unknown,
  expected: EventScope,
  prefix: string,
  now = Date.now(),
): HitReplayGrant | null {
  const row = json as {
    taskId?:string; eventId?:string; eventCursor?:string; mediaPath?:string;
    offsetMs?:number; durationMs?:number; recordingStartMs?:number; expiresAtMs?:number;
  } | null;
  if (!id.test(expected.taskId) || !id.test(expected.eventId) || !cursorPattern.test(expected.eventCursor) ||
      row?.taskId !== expected.taskId || row?.eventId !== expected.eventId || row?.eventCursor !== expected.eventCursor) return null;
  const {offsetMs,durationMs,recordingStartMs,expiresAtMs,mediaPath} = row;
  if (typeof offsetMs !== 'number' || typeof durationMs !== 'number' ||
      typeof recordingStartMs !== 'number' || typeof expiresAtMs !== 'number' ||
      ![offsetMs,durationMs,recordingStartMs,expiresAtMs].every(Number.isSafeInteger) ||
      offsetMs < 0 || offsetMs >= durationMs || durationMs > 120_000 ||
      recordingStartMs < 0 || expiresAtMs <= now || expiresAtMs-now > 120_000) return null;
  const clipBase = `/api/v1/vision/plugins/tasks/${expected.taskId}/events/${expected.eventCursor}/evidence/clip/`;
  if (typeof mediaPath !== 'string' || !mediaPath.startsWith(clipBase) ||
      !/^[a-f0-9]{64}$/.test(mediaPath.slice(clipBase.length))) return null;
  const url = new URL(prefix.replace(/\/$/,'')+mediaPath,window.location.origin);
  if (url.origin !== window.location.origin || url.search || url.hash) return null;
  return { taskId:row.taskId,eventId:row.eventId,mediaPath:url.pathname,offsetMs,expiresAtMs };
}

export class VisionReplayRequestError extends Error {
  constructor(readonly status:number) { super(`Replay request failed (${status})`); }
}

async function read(taskId:string,suffix:string,signal:AbortSignal):Promise<unknown> {
  if (!id.test(taskId)) throw new VisionReplayRequestError(400);
  const auth=useAccessStore();
  const token=auth.accessToken;
  if (!token) throw new VisionReplayRequestError(401);
  const path=`${(apiURL || '').replace(/\/$/,'')}/api/v1/vision/plugins/tasks/${taskId}/events/${suffix}`;
  const url=new URL(path,window.location.origin);
  if (url.origin !== window.location.origin || url.search || url.hash) throw new VisionReplayRequestError(400);
  const res=await fetch(url,{
    cache:'no-store',credentials:'same-origin',mode:'same-origin',redirect:'error',referrerPolicy:'no-referrer',
    headers:{Accept:'application/json',Authorization:`Bearer ${token}`},
    signal:AbortSignal.any([signal,AbortSignal.timeout(15_000)]),
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new VisionReplayRequestError(res.status);
  if (!res.headers.get('content-type')?.startsWith('application/json')) throw new VisionReplayRequestError(502);
  const data:unknown=await res.json();
  if (signal.aborted || token !== auth.accessToken) throw new VisionReplayRequestError(401);
  return data;
}

export async function getReplayCapability(taskId:string,signal:AbortSignal): Promise<ReplayCapability|null> {
  const data=await read(taskId,'evidence-capability',signal) as Partial<ReplayCapability>|null;
  return data?.available === true && data.reason === 'CHECK_EVENT'
    ? {available:true,reason:'CHECK_EVENT'}
    : data?.available === false && data.reason === 'ARCHIVE_SOURCE_UNAVAILABLE'
      ? {available:false,reason:'ARCHIVE_SOURCE_UNAVAILABLE'} : null;
}

export async function getReplayLocator(expected:EventScope,signal:AbortSignal) {
  if (!cursorPattern.test(expected.eventCursor) || !id.test(expected.eventId)) throw new VisionReplayRequestError(400);
  const data=await read(expected.taskId,`${expected.eventCursor}/evidence`,signal);
  return projectReplayLocator(data,expected,apiURL || '');
}
