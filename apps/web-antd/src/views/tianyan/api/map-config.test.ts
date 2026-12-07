import { describe, expect, it, vi } from 'vitest';

import { tianyan } from './index';

const { get } = vi.hoisted(() => ({ get: vi.fn() }));

vi.mock('#/api/request', () => ({ requestClient: { get } }));
vi.mock('@vben/hooks', () => ({ useAppConfig: () => ({ apiURL: '/api' }) }));
vi.mock('@vben/stores', () => ({ useAccessStore: vi.fn() }));

describe('Tianyan map capability', () => {
  it('uses only the scoped config endpoint and supports no provider', async () => {
    const { signal } = new AbortController();
    get.mockResolvedValueOnce({});
    await expect(tianyan.mapConfig(signal)).resolves.toEqual({});
    expect(get).toHaveBeenCalledExactlyOnceWith('/tianyan/v1/map-config', {
      signal,
      suppressGlobalError: true,
    });
  });
});
