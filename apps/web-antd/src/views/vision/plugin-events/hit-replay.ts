/** Only populated by a future platform authorization adapter, never from plugin events. */
export interface HitReplayGrant {
  eventId: string;
  expiresAtMs?: number;
  mediaPath: string;
  offsetMs: number;
  taskId: string;
}

const maxClipBytes = 32 * 1024 * 1024;
const clipTypes = new Set(['video/mp4', 'video/webm']);

export function resolveHitReplay(
  grant: HitReplayGrant | null | undefined,
  taskId: string,
  eventId: string,
  origin: string,
) {
  if (!grant || !taskId || !eventId || grant.taskId !== taskId || grant.eventId !== eventId ||
      !Number.isSafeInteger(grant.offsetMs) || grant.offsetMs < 0 ||
      (grant.expiresAtMs !== undefined && (!Number.isSafeInteger(grant.expiresAtMs) || grant.expiresAtMs <= Date.now()))) return;
  const { mediaPath } = grant;
  if (typeof mediaPath !== 'string' || mediaPath.length > 1024 ||
      !/^\/(?!\/)[A-Za-z0-9_./-]+$/.test(mediaPath) ||
      mediaPath.split('/').some((part) => part === '..' || part === '.')) return;
  const url = new URL(mediaPath,origin);
  if (url.origin !== origin || url.pathname !== mediaPath) return;
  return { url:url.href, offsetSeconds:grant.offsetMs/1000 };
}

export function validSeekTarget(offsetSeconds: number, durationSeconds: number) {
  return Number.isFinite(offsetSeconds) && Number.isFinite(durationSeconds) &&
    offsetSeconds >= 0 && offsetSeconds < durationSeconds;
}

/** Fetch only an approved, short clip. Never hand a remote or redirecting URL to the video element. */
export async function loadReplayClip(url: string, signal: AbortSignal, token: string, request = fetch) {
  if (!token || new URL(url, window.location.origin).origin !== window.location.origin) {
    throw new Error('REPLAY_UNAVAILABLE');
  }
  const response = await request(url,{
    cache:'no-store',
    credentials:'same-origin',
    headers:{ Authorization:`Bearer ${token}` },
    mode:'same-origin',
    redirect:'error',
    referrerPolicy:'no-referrer',
    signal,
  });
  const type = response.headers.get('content-type')?.split(';')[0]?.toLowerCase() ?? '';
  const rawLength = response.headers.get('content-length');
  const size = rawLength === null ? undefined : Number(rawLength);
  if (!response.ok || !clipTypes.has(type) || !response.body ||
      (size !== undefined && (!Number.isSafeInteger(size) || size < 1 || size > maxClipBytes))) {
    void response.body?.cancel().catch(() => undefined);
    throw new Error('REPLAY_UNAVAILABLE');
  }
  const reader = response.body.getReader();
  const buffers: BlobPart[] = [];
  let total = 0;
  try {
    while (!signal.aborted) {
      const {done,value} = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxClipBytes) throw new Error('REPLAY_LIMIT');
      buffers.push(Uint8Array.from(value));
    }
    if (signal.aborted || !total || (size !== undefined && size !== total)) {
      throw new Error('REPLAY_UNAVAILABLE');
    }
    return new Blob(buffers,{type});
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}
