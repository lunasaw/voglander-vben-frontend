import type { CascadeChannelApi } from '#/api/cascade/channel';
import type { DeviceApi } from '#/api/device';

import { shallowReactive } from 'vue';

type Mapping = CascadeChannelApi.CascadeChannelVO;
export type Source = DeviceApi.DeviceChannelVO;

export function indexMappings(platformId: string, rows: Mapping[]) {
  const local = new Map<string, Mapping>();
  const published = new Map<string, Mapping>();
  for (const row of rows) {
    if (row.platformId !== platformId) continue;
    if (row.localChannelId) local.set(row.localChannelId, row);
    if (row.cascadeChannelId) published.set(row.cascadeChannelId, row);
  }
  return { local, published };
}

// Both identifiers are unique within an upstream. Do not clear a pending
// selection merely because another local channel has taken its public ID.
export function createShareDrafts() {
  const drafts = new Map<string, Map<string, Source>>();
  function forPlatform(id: string) {
    let entries = drafts.get(id);
    if (!entries) {
      entries = shallowReactive(new Map<string, Source>());
      drafts.set(id, entries);
    }
    return entries;
  }
  function reconcile(id: string, index: ReturnType<typeof indexMappings>) {
    const entries = forPlatform(id);
    for (const [key, row] of entries) {
      const existing = index.local.get(key);
      if (
        existing &&
        (!existing.localDeviceId || existing.localDeviceId === row.deviceId)
      )
        entries.delete(key);
    }
  }
  return { forPlatform, reconcile };
}

export async function readAllMappings(
  get: (page: number) => Promise<CascadeChannelApi.ChannelListResp>,
  current: () => boolean,
) {
  const records = new Map<number, Mapping>();
  for (let page = 1; ; page++) {
    const result = await get(page);
    if (!current()) return undefined;
    const before = records.size;
    for (const item of result.items) {
      if (item.id === undefined) throw new Error('Missing mapping ID');
      records.set(item.id, item);
    }
    if (records.size >= result.total) return [...records.values()];
    if (records.size === before) throw new Error('Incomplete mapping list');
  }
}
