import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  createRegionRule,
  disableRegionRule,
  getRegionRule,
  getRegionRulesCapability,
  listRegionRules,
} from '../image/region-rules';

const api = vi.hoisted(() => ({
  auth: { accessToken: null as null | string },
  baseGet: vi.fn(),
  get: vi.fn(),
  mutate: vi.fn(),
  post: vi.fn(),
}));

vi.mock('@vben/stores', () => ({ useAccessStore: () => api.auth }));
vi.mock('#/api/request', () => ({
  baseRequestClient: { get: api.baseGet },
  requestClient: { get: api.get, post: api.post },
  requestWithErrorMeta: api.mutate,
}));

beforeEach(() => {
  vi.resetAllMocks();
  api.auth.accessToken = 'local-fixture';
});

const path = '/api/v1/image-collection-region-rules';

describe('image region rule API', () => {
  it('only enables the regional mode on an explicitly active capability', async () => {
    const signal = new AbortController().signal;
    api.baseGet.mockResolvedValueOnce({
      data: { code: 0, data: { schedulerEnabled: true } },
    });
    expect(await getRegionRulesCapability(signal)).toBe(true);
    expect(api.baseGet).toHaveBeenCalledWith(`${path}/capabilities`, {
      headers: { Authorization: 'Bearer local-fixture' },
      signal,
    });
    api.baseGet.mockResolvedValueOnce({
      data: { code: 0, data: { schedulerEnabled: false } },
    });
    expect(await getRegionRulesCapability(signal)).toBe(false);
    for (const status of [401, 403, 404]) {
      api.baseGet.mockRejectedValueOnce({ response: { status } });
      expect(await getRegionRulesCapability(signal)).toBe(false);
    }
    api.auth.accessToken = null;
    expect(await getRegionRulesCapability(signal)).toBe(false);
    expect(api.baseGet).toHaveBeenCalledTimes(5);
    expect(api.get).not.toHaveBeenCalled();
  });

  it('submits a region-only body and uses the cursor and dedicated rule endpoints', async () => {
    const body = {
      intervalSeconds: 60,
      regionCode: '500000',
      regionVersion: 'fixture-v1',
      taskName: '重庆区域',
    };
    await createRegionRule(body, 'fixture-idempotency-key');
    expect(api.mutate).toHaveBeenCalledWith(path, {
      data: body,
      headers: { 'Idempotency-Key': 'fixture-idempotency-key' },
      method: 'POST',
    });
    const signal = new AbortController().signal;
    await listRegionRules('next', signal);
    await getRegionRule('one', signal);
    await disableRegionRule('one');
    expect(api.get.mock.calls).toEqual([
      [
        path,
        {
          params: { after: 'next', limit: 50 },
          signal,
          suppressGlobalError: true,
        },
      ],
      [`${path}/one`, { signal, suppressGlobalError: true }],
    ]);
    expect(api.post).toHaveBeenCalledWith(`${path}/one/disable`, undefined, {
      suppressGlobalError: true,
    });
  });

  it('does not serialize a JSON body when RequestClient.post receives undefined data', async () => {
    const { RequestClient } = await import('@vben/request');
    const captured: Array<{ data: unknown; method?: string; url?: string }> =
      [];
    const client = new RequestClient({
      adapter: async (config) => {
        captured.push({
          data: config.data,
          method: config.method,
          url: config.url,
        });
        return {
          config,
          data: { code: 0, data: { ruleId: 'one' } },
          headers: {},
          status: 200,
          statusText: 'OK',
        };
      },
    });

    await client.post(`${path}/one/disable`, undefined, {
      suppressGlobalError: true,
    });

    expect(captured).toEqual([
      {
        data: undefined,
        method: 'post',
        url: `${path}/one/disable`,
      },
    ]);
  });
});
