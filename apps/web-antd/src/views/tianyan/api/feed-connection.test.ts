import { afterEach, describe, expect, it, vi } from 'vitest';

import { createFeedConnection } from './index';

vi.mock('#/api/request', () => ({ requestClient: {} }));
vi.mock('@vben/hooks', () => ({ useAppConfig: () => ({ apiURL: '/api' }) }));
vi.mock('@vben/stores', () => ({
  useAccessStore: () => ({ accessToken: 'test-token' }),
}));

afterEach(() => vi.unstubAllGlobals());

const uuidV4 = /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/;

function mockSse() {
  vi.stubGlobal('window', { location: { origin: 'http://localhost' } });
  const fetch = vi.fn(async (_url: URL, _options: RequestInit) => {
    return new Response('event: ready\ndata: {"type":"ready"}\n\n', {
      headers: { 'content-type': 'text/event-stream' },
    });
  });
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

function options() {
  const { signal } = new AbortController();
  return { onFrame: vi.fn(), signal };
}

describe('Tianyan SSE subscription identity', () => {
  it('reuses identity on retry but isolates independent subscriptions', async () => {
    const fetch = mockSse();
    const workspace = createFeedConnection();
    const task = createFeedConnection('task-1');
    await workspace(options());
    await workspace({ ...options(), after: 'cursor-1' });
    await task(options());
    await createFeedConnection('task-1')(options());

    const ids = fetch.mock.calls.map(([url, options]) => {
      const headers = new Headers(options.headers);
      const id = headers.get('X-Tianyan-Consumer');
      expect(id).toMatch(uuidV4);
      expect(headers.get('Authorization')).toBe('Bearer test-token');
      expect(url.href).not.toContain(id);
      expect(url.href).not.toContain('test-token');
      return id;
    });
    expect(ids[0]).toBe(ids[1]);
    expect(new Set(ids).size).toBe(3);
    expect(fetch.mock.calls[1]?.[0].searchParams.get('after')).toBe('cursor-1');
    expect(fetch.mock.calls[2]?.[0].searchParams.get('taskId')).toBe('task-1');
  });

  it('uses secure random bytes when randomUUID is unavailable', async () => {
    const fetch = mockSse();
    const getRandomValues = vi.fn((bytes: Uint8Array) => bytes.fill(255));
    vi.stubGlobal('crypto', { getRandomValues });
    await createFeedConnection()(options());
    expect(getRandomValues).toHaveBeenCalledTimes(1);
    expect(getRandomValues.mock.calls[0]?.[0]).toHaveLength(16);
    const headers = new Headers(fetch.mock.calls[0]?.[1].headers);
    expect(headers.get('X-Tianyan-Consumer')).toBe(
      'ffffffff-ffff-4fff-bfff-ffffffffffff',
    );
  });
});
