import { useAppConfig } from '@vben/hooks';
import { useAccessStore } from '@vben/stores';

import { readReplay, validTaskId, VisionEventFailure } from './event-feed';

const { apiURL } = useAppConfig(import.meta.env, import.meta.env.PROD);

export function visionEventTransport(task: string) {
  if (!validTaskId(task) || task.startsWith('vplan_')) throw new VisionEventFailure(400);
  const path = `/api/v1/vision/plugins/tasks/${encodeURIComponent(task)}/events`;

  async function request(url: URL, signal: AbortSignal, after?: string) {
    if (url.origin !== window.location.origin) throw new VisionEventFailure(400);
    const token = useAccessStore().accessToken;
    if (!token) throw new VisionEventFailure(401);
    const stream = after !== undefined;
    const response = await fetch(url, {
      cache: 'no-store',
      headers: {
        Accept: stream ? 'text/event-stream' : 'application/json',
        Authorization: `Bearer ${token}`,
        ...(stream ? {'Last-Event-ID': after} : {}),
      },
      redirect: 'error',
      referrerPolicy: 'no-referrer',
      signal,
    });
    if (!response.ok) {
      void response.body?.cancel().catch(() => undefined);
      throw new VisionEventFailure(response.status);
    }
    if (!response.headers.get('content-type')?.startsWith(stream ? 'text/event-stream' : 'application/json')) {
      void response.body?.cancel().catch(() => undefined);
      throw new VisionEventFailure(400);
    }
    return response;
  }

  function urlOf(suffix = '') {
    const url = new URL(`${(apiURL || '').replace(/\/$/,'')}${path}${suffix}`,window.location.origin);
    url.searchParams.set('limit','100');
    return url;
  }

  const page: Parameters<typeof import('./event-feed').createEventFeed>[0]['page'] =
    async (cursor,signal) => {
      const url = urlOf();
      url.searchParams.set('after',cursor);
      const bounded = AbortSignal.any([signal,AbortSignal.timeout(15_000)]);
      const response = await request(url,bounded);
      try { return await response.json(); }
      catch (error) {
        if (error instanceof SyntaxError) throw new VisionEventFailure(400);
        throw error;
      }
    };

  const replay: Parameters<typeof import('./event-feed').createEventFeed>[0]['replay'] =
    async (cursor,onEvent,signal) => {
      const bounded = AbortSignal.any([signal,AbortSignal.timeout(15_000)]);
      const response = await request(urlOf('/stream'),bounded,cursor);
      if (!response.body) throw new VisionEventFailure(503);
      await readReplay(response.body,onEvent,signal);
    };
  return {page,replay};
}
