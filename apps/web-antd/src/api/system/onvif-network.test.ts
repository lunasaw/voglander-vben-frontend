import { describe, expect, it, vi } from 'vitest';

import {
  getOnvifNetworkSettings,
  onvifSettingsErrorStatus,
  saveOnvifNetworkSettings,
} from './onvif-network';

const { request, toMeta } = vi.hoisted(() => ({
  request: vi.fn(),
  toMeta: vi.fn(),
}));
vi.mock('#/api/request', () => ({
  requestWithErrorMeta: request,
  toApiRequestErrorMeta: toMeta,
}));

describe('ONVIF network API', () => {
  it('reads and writes via the authenticated business settings endpoint', async () => {
    const response = {
      allowedSubnets: ['10.1.0.0/24'],
      discoveryEnabled: true,
      limitToDeploymentSubnets: false,
      usingDeploymentDefaults: false,
      version: 4,
    };
    request.mockResolvedValue(response);
    await expect(getOnvifNetworkSettings()).resolves.toEqual(response);
    const data = {
      allowedSubnets: ['10.1.0.0/24'],
      discoveryEnabled: true,
      expectedVersion: 3,
    };
    await expect(saveOnvifNetworkSettings(data)).resolves.toEqual(response);
    expect(request.mock.calls).toEqual([
      ['/business-settings/onvif-network', { method: 'GET' }],
      ['/business-settings/onvif-network', { method: 'PUT', data }],
    ]);
  });

  it('preserves typed Ajax and HTTP failures', () => {
    expect(onvifSettingsErrorStatus({
      meta: { businessCode: '409', httpStatus: 200 },
    })).toBe(409);
    expect(onvifSettingsErrorStatus({ meta: { httpStatus: 503 } })).toBe(503);
  });
});
