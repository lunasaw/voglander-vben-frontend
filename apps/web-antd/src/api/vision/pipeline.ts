import { useAppConfig } from '@vben/hooks';
import { useAccessStore } from '@vben/stores';

import { requestWithErrorMeta } from '#/api/request';

export interface Rights {
  canReview: boolean;
  canUse: boolean;
}
export interface Template extends Rights {
  intervalSeconds: number;
  releaseId: string;
  templateName: string;
}
export interface Catalog {
  canManage: boolean;
  items: Template[];
}
export interface TemplateVersion {
  confidenceMin: number;
  current: boolean;
  pluginVersion: string;
  releaseId: string;
  revision: number;
  templateId: string;
  templateName: string;
}
export interface Trial {
  events: ('APPEARED' | 'LEFT')[];
  graphSha256: string;
  modelSha256: string;
  passed: boolean;
  samples: {
    confidence: number;
    hasPerson: boolean;
    sample: 'EMPTY' | 'PERSON';
    sha256: string;
  }[];
}
export type DraftMode = 'COPY' | 'UPGRADE';
export interface Draft extends Omit<TemplateVersion, 'current' | 'releaseId'> {
  draftId: string;
  mode: DraftMode;
  publishedReleaseId?: string;
  sourceReleaseId: string;
  state: 'DRAFT' | 'PUBLISHED' | 'TESTED' | 'TRIAL_FAILED' | 'VALIDATED';
  trial?: Trial;
  version: number;
}
export type DraftAction = 'publish' | 'save' | 'trial' | 'validate';
interface Camera {
  channelId: string;
  deviceId: string;
}
export interface Grant extends Camera, Rights {
  userId: string;
}
export interface Source extends Camera {
  releaseId: string;
}
export interface Channel extends Camera {
  channelName: string;
  deviceName: string;
  online: boolean;
}
export interface Preview {
  confidence?: number;
  elapsedMs: number;
  hasPerson: boolean;
  imageBase64: string;
  observedTime: number;
}
export interface Change {
  afterHasPerson: boolean;
  beforeHasPerson: boolean;
  eventId: string;
  evidenceStatus: 'EXPIRED' | 'PENDING' | 'READY' | 'UNAVAILABLE';
  observedTime: number;
  taskId: string;
}
export interface Task extends Source {
  canControl: boolean;
  canReview: boolean;
  channelName: string;
  deviceName: string;
  hasPerson?: boolean;
  health: 'BLOCKED' | 'DEGRADED' | 'HEALTHY';
  lastAnalysisTime?: number;
  latestEvent?: Change;
  reason?: string;
  status: 'ACCEPTED' | 'FAILED' | 'PAUSED' | 'RUNNING' | 'STOPPED' | 'STOPPING';
  taskId: string;
  templateName: string;
}
export type Action = 'PAUSE' | 'RESUME' | 'STOP';
interface Page<T> {
  items: T[];
  total: number;
}

const root = '/api/v1/vision';
const templates = `${root}/pipeline-templates`;
const drafts = `${templates}/drafts`;
const tasks = `${root}/pipeline-tasks`;
export const pageSize = 20;

function segment(id: string) {
  if (!/^[\w-]{1,128}$/.test(id) || id.startsWith('vplan_'))
    throw new Error('Invalid pipeline resource');
  return id;
}

function read<T>(url: string, signal: AbortSignal, pageNum?: number) {
  return requestWithErrorMeta<T>(url, {
    method: 'GET',
    signal,
    params: pageNum ? { pageNum, pageSize } : undefined,
  });
}
function write<T>(
  url: string,
  signal: AbortSignal,
  data?: object,
  timeout?: number,
) {
  return requestWithErrorMeta<T>(url, {
    method: 'POST',
    signal,
    data,
    replayAfterRefresh: false,
    ...(timeout ? { timeout } : {}),
  });
}

export function getCatalog(signal: AbortSignal) {
  return read<Catalog>(templates, signal);
}
export function publishTemplate(signal: AbortSignal) {
  return write<Template>(`${templates}/publish`, signal);
}
export function getDrafts(pageNum: number, signal: AbortSignal) {
  return read<Page<Draft> & { versions: TemplateVersion[] }>(
    drafts,
    signal,
    pageNum,
  );
}
export function createDraft(
  sourceReleaseId: string,
  mode: DraftMode,
  idempotencyKey: string,
  signal: AbortSignal,
) {
  return write<Draft>(drafts, signal, {
    sourceReleaseId: segment(sourceReleaseId),
    mode,
    idempotencyKey,
  });
}
export function getDraft(draftId: string, signal: AbortSignal) {
  return read<Draft>(`${drafts}/${segment(draftId)}/detail`, signal);
}
export function updateDraft(
  draft: Draft,
  action: DraftAction,
  signal: AbortSignal,
) {
  const {
    confidenceMin,
    draftId,
    templateName,
    version: expectedVersion,
  } = draft;
  const body =
    action === 'save'
      ? { expectedVersion, templateName, confidenceMin }
      : { expectedVersion };
  // A trial processes three frames synchronously, with a server budget of 180 s.
  return write<Draft>(
    `${drafts}/${segment(draftId)}/${action}`,
    signal,
    body,
    action === 'trial' ? 210_000 : undefined,
  );
}
export function getGrants(releaseId: string, signal: AbortSignal) {
  return read<Grant[]>(`${templates}/${segment(releaseId)}/grants`, signal);
}
export function setGrant(releaseId: string, data: Grant, signal: AbortSignal) {
  return write<Grant>(
    `${templates}/${segment(releaseId)}/grants`,
    signal,
    data,
  );
}
export function getChannels(releaseId: string, signal: AbortSignal) {
  return read<Channel[]>(`${templates}/${segment(releaseId)}/channels`, signal);
}
export function preview(source: Source, signal: AbortSignal) {
  return write<Preview>(`${tasks}/preview`, signal, source);
}
export function createTask(
  source: Source,
  idempotencyKey: string,
  signal: AbortSignal,
) {
  return write<{ taskId: string }>(tasks, signal, {
    ...source,
    idempotencyKey,
  });
}
export function getTasks(pageNum: number, signal: AbortSignal) {
  return read<Page<Task>>(tasks, signal, pageNum);
}
export function controlTask(
  taskId: string,
  action: Action,
  signal: AbortSignal,
) {
  return write<{ taskId: string }>(
    `${tasks}/${segment(taskId)}/control`,
    signal,
    { action },
  );
}
export async function getChanges(
  taskId: string,
  pageNum: number,
  signal: AbortSignal,
) {
  const result = await read<Page<Change>>(
    `${tasks}/${segment(taskId)}/events`,
    signal,
    pageNum,
  );
  if (!result.items.every((row) => row.taskId === taskId))
    throw new Error('Unexpected task in changes');
  return result;
}

export class OriginalError extends Error {
  constructor(readonly status: number) {
    super('Cannot open original');
  }
}

// Keep the authenticated image request on this origin. Never pass a URL or a token to the image element.
export async function getOriginal(
  taskId: string,
  eventId: string,
  signal: AbortSignal,
) {
  const { apiURL } = useAppConfig(import.meta.env, import.meta.env.PROD);
  const auth = useAccessStore();
  const token = auth.accessToken;
  if (!token) throw new OriginalError(401);
  const path = `${tasks}/${segment(taskId)}/events/${segment(eventId)}/original`;
  const url = new URL(
    (apiURL || '').replace(/\/$/, '') + path,
    window.location.origin,
  );
  if (url.origin !== window.location.origin || url.search || url.hash)
    throw new OriginalError(400);
  const response = await fetch(url, {
    cache: 'no-store',
    credentials: 'same-origin',
    mode: 'same-origin',
    redirect: 'error',
    referrerPolicy: 'no-referrer',
    signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
    headers: {
      Accept: 'image/jpeg, application/json',
      Authorization: `Bearer ${token}`,
    },
  });
  if (
    response.status !== 200 ||
    response.headers.get('content-type')?.split(';')[0]?.trim() !== 'image/jpeg'
  ) {
    void response.body?.cancel().catch(() => undefined);
    throw new OriginalError(response.status);
  }
  const blob = await response.blob();
  signal.throwIfAborted();
  if (auth.accessToken !== token) throw new OriginalError(401);
  if (blob.size === 0) throw new OriginalError(502);
  return blob;
}
