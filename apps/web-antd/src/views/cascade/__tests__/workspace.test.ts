import { describe, expect, it, vi } from 'vitest';

import channel from '../../../../tests/e2e/pages/device/CascadeChannel/contract.json';
import platform from '../../../../tests/e2e/pages/device/CascadePlatform/contract.json';
import local from '../../../../tests/e2e/pages/device/DeviceChannelList/contract.json';
import {
  createShareDrafts,
  indexMappings,
  readAllMappings,
} from '../channel/sharing';
import { platformChanges, platformPayload } from '../platform/wizard';

const [upstream, other] = platform.responses.list.body.data.items;
const { items: sources } = local.responses.list.body.data;
const { items: saved } = channel.responses.list.body.data;
if (!upstream || !other) throw new Error('Missing upstreams');
const target = upstream.platformId;
const alternate = other.platformId;

function source(i: number) {
  const row = sources[i];
  if (!row) throw new Error('Missing source');
  return row;
}
function mapped(i: number) {
  const row = saved[i];
  if (!row) throw new Error('Missing mapping');
  return row;
}
describe('cascade wizard', () => {
  it('only emits editable fields and keeps an unchanged secret out of the payload and summary', () => {
    const draft = { ...upstream, keepaliveInterval: 30, password: '' };
    expect(platformChanges(upstream, draft)).toEqual(['keepaliveInterval']);
    expect(platformPayload(draft)).not.toHaveProperty('password');
    expect(platformPayload(draft)).not.toHaveProperty('registerStatus');
    expect(platformPayload(draft)).not.toHaveProperty('enabled');
    expect(platformPayload(draft).platformId).toBe(target);
    expect(
      platformChanges(upstream, { ...draft, password: 'changed' }),
    ).toEqual(['password', 'keepaliveInterval']);
  });
});

describe('cascade sharing', () => {
  it('keeps a separate selection per target and confirms only local mappings actually read back', () => {
    const drafts = createShareDrafts();
    const first = drafts.forPlatform(target);
    first.set(source(0).channelId, source(0));
    first.set(source(1).channelId, source(1));
    const second = drafts.forPlatform(alternate);
    expect(second.size).toBe(0);
    second.set(source(0).channelId, source(0));
    drafts.reconcile(target, indexMappings(target, saved.slice(0, 1)));
    expect([...first.keys()]).toEqual([source(1).channelId]);
    drafts.reconcile(target, indexMappings(target, saved));
    expect(first.size).toBe(0);
    expect(second.size).toBe(1);
  });
  it('blocks reuse of an external alias without treating it as a confirmed local source', () => {
    const alias = mapped(1).localChannelId;
    const index = indexMappings(target, [
      { ...mapped(0), cascadeChannelId: alias },
    ]);
    expect(index.local.has(alias)).toBe(false);
    expect(index.published.has(alias)).toBe(true);
    expect(indexMappings(alternate, saved).local.size).toBe(0);
  });
  it('reads past the first page and stops a stale target before requesting another page', async () => {
    const get = vi.fn(async (page: number) => ({
      items: saved.slice(page - 1, page),
      total: saved.length,
    }));
    expect(await readAllMappings(get, () => true)).toEqual(saved);
    expect(get).toHaveBeenCalledTimes(2);
    get.mockClear();
    expect(await readAllMappings(get, () => false)).toBeUndefined();
    expect(get).toHaveBeenCalledTimes(1);
  });
  it('rejects incomplete results instead of enabling duplicates', async () => {
    await expect(
      readAllMappings(
        async () => ({ items: [], total: 2 }),
        () => true,
      ),
    ).rejects.toThrow('Incomplete mapping list');
  });
});
