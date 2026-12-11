import { afterEach, describe, expect, it, vi } from 'vitest';

import { visionEventTransport } from './event-api';

const token = vi.hoisted(() => ({ accessToken: '' }));
vi.mock('@vben/hooks', () => ({ useAppConfig: () => ({ apiURL:'/api' }) }));
vi.mock('@vben/stores', () => ({ useAccessStore: () => token }));

afterEach(() => {
  token.accessToken = '';
  vi.unstubAllGlobals();
});

describe('Python plugin event network contract', () => {
  it('uses bearer headers and puts only the decimal cursor in page query / replay header', async () => {
    token.accessToken = 'dummy-local-token';
    const request = vi.fn()
      .mockResolvedValueOnce(new Response('{"events":[],"nextCursor":"2","hasMore":false}', {
        headers:{'content-type':'application/json'},
      }))
      .mockResolvedValueOnce(new Response('retry: 2000\n\n', {
        headers:{'content-type':'text/event-stream'},
      }));
    vi.stubGlobal('fetch',request);
    const transport = visionEventTransport('test-task');
    const {signal} = new AbortController();
    await transport.page('2',signal);
    await transport.replay('2',vi.fn(),signal);
    const [pageCall, replayCall] = request.mock.calls;
    if (!pageCall || !replayCall) throw new Error('Expected both event requests');
    const [page, first] = pageCall;
    const [replay, second] = replayCall;
    expect(page.pathname).toBe('/api/api/v1/vision/plugins/tasks/test-task/events');
    expect(page.searchParams.get('after')).toBe('2');
    expect(replay.searchParams.has('after')).toBe(false);
    expect(second.headers['Last-Event-ID']).toBe('2');
    expect(first.headers.Authorization).toBe('Bearer dummy-local-token');
    expect(second.headers.Authorization).toBe('Bearer dummy-local-token');
    expect(replay.href).not.toContain('dummy-local-token');
    expect(first.redirect).toBe('error');
  });

  it('fails closed without a token / when the server denies authorization', async () => {
    const fetch = vi.fn().mockResolvedValue(new Response('',{ status:403 }));
    vi.stubGlobal('fetch',fetch);
    expect(()=>visionEventTransport('vplan_'+'a'.repeat(32))).toThrow();
    const transport = visionEventTransport('test-task');
    const {signal}=new AbortController();
    await expect(transport.replay('0',vi.fn(),signal)).rejects.toMatchObject({status:401});
    expect(fetch).not.toHaveBeenCalled();
    token.accessToken='dummy-local-token';
    await expect(transport.replay('0',vi.fn(),signal)).rejects.toMatchObject({status:403});
  });
});
