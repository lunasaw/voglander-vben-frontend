import type { SampleDeviceDetails, SampleProtocol } from './sample-device-history';

import { readSampleHistory } from './sample-device-history';

export type { SampleProtocol } from './sample-device-history';
interface CatalogEnvelope {
  code?: number;
  data?: { sampleDevices?: unknown };
}
type ReadCatalog = (
  url: string,
  config: {
    headers: { Authorization: string };
    signal?: AbortSignal;
    timeout: number;
  },
) => Promise<{ data: CatalogEnvelope }>;

export async function loadDeviceStartupSamples(
  protocol: SampleProtocol,
  accessToken: null | string,
  get: ReadCatalog,
  signal?: AbortSignal,
): Promise<SampleDeviceDetails[]> {
  if (!accessToken) return [];
  try {
    const { data } = await get('/api/v1/device-map', {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal,
      timeout: 4000,
    });
    const rows = data.code === 0 ? data.data?.sampleDevices : undefined;
    if (!Array.isArray(rows)) return [];
    return rows.flatMap((row: unknown) => {
      if (!row || typeof row !== 'object') return [];
      const sample = row as Partial<SampleDeviceDetails>;
      return sample.protocol === protocol &&
        typeof sample.deviceId === 'string' && sample.deviceId &&
        typeof sample.name === 'string' && sample.name.trim()
        ? [{
            deviceId: sample.deviceId,
            history: readSampleHistory(sample.history),
            name: sample.name.trim(),
            protocol,
          }]
        : [];
    });
  } catch {
    // Samples are optional for users without map access or on older backends.
    return [];
  }
}
