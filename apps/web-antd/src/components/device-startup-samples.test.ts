import { describe, expect, it, vi } from 'vitest';

import { loadDeviceStartupSamples } from './device-startup-samples';

const catalog = {
  devices: [{ deviceId: 'real', name: '真实设备', protocol: 'GB28181' }],
  sampleDevices: [
    { deviceId: 'sample-gb-01', history: [{kind:'OFFLINE',at:'2026-12-08T07:00:00Z',summary:'国标模拟离线'}], name: '国标示例', protocol: 'GB28181' },
    { deviceId: 'sample-onvif-01', name: 'ONVIF 示例', protocol: 'ONVIF' },
  ],
};

describe('device startup samples', () => {
  it('loads only the requested protocol from the isolated sample field', async () => {
    const get = vi.fn().mockResolvedValue({ data: { code: 0, data: catalog } });
    expect(await loadDeviceStartupSamples('GB28181', 'local-test', get)).toEqual([
      { deviceId: 'sample-gb-01', history: [{kind:'OFFLINE',at:'2026-12-08T07:00:00Z',summary:'国标模拟离线'}], name: '国标示例', protocol:'GB28181' },
    ]);
    expect(await loadDeviceStartupSamples('ONVIF', 'local-test', get)).toEqual([
      { deviceId: 'sample-onvif-01', history: [], name: 'ONVIF 示例', protocol:'ONVIF' },
    ]);
    expect(get).toHaveBeenCalledWith('/api/v1/device-map', expect.objectContaining({
      headers: { Authorization: 'Bearer local-test' },
    }));
  });

  it('hides on permission errors and with empty, unsupported or legacy payloads', async () => {
    const get = vi.fn().mockRejectedValueOnce({ response: { status: 403 } })
      .mockResolvedValueOnce({ data: { code: 403, data: catalog } })
      .mockResolvedValueOnce({ data: { code: 0, data: { devices: catalog.devices } } })
      .mockResolvedValueOnce({ data: { code: 0, data: { sampleDevices: [null, { protocol: 'ONVIF' }] } } });
    for (let i = 0; i < 4; i++) {
      expect(await loadDeviceStartupSamples('ONVIF', 'local-test', get)).toEqual([]);
    }
    expect(await loadDeviceStartupSamples('ONVIF', null, get)).toEqual([]);
    expect(get).toHaveBeenCalledTimes(4);
  });
});
