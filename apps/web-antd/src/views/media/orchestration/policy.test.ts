import { describe, expect, it } from 'vitest';

import type { Topology } from './policy';

import { errorCode, policyEqual, serializeDraft, toDraft } from './policy';

const fixture: Topology = {
  revision: 14,
  dispatchEnabled: false,
  deviceRegions: { 'camera-1': 'east' },
  fallbacks: { east: ['west', 'south'] },
  nodes: { 'node-east': { region: 'east', capacity: 42, draining: false, operations: ['ONVIF_PULL', 'GB_RECEIVE'] } },
};

describe('regional topology edit contract', () => {
  it('roundtrips an isolated revision-preserving draft with ordered regional fallbacks', () => {
    const draft = toDraft(fixture);
    draft.dispatchEnabled = true;
    draft.nodes[0]!.draining = true;
    draft.fallbacks[0]!.backups = 'south， west';
    const result = serializeDraft(draft);
    expect(result).toMatchObject({ value: {
      revision: 14,
      dispatchEnabled: true,
      fallbacks: { east: ['south', 'west'] },
      nodes: { 'node-east': { draining: true } },
    } });
    expect(fixture.dispatchEnabled).toBe(false);
    expect(fixture.nodes['node-east']!.draining).toBe(false);
  });

  it('treats operation ordering as immaterial, preserves backup priority', () => {
    expect(policyEqual(fixture, { ...fixture, nodes: { 'node-east': {
      ...fixture.nodes['node-east']!, operations: ['GB_RECEIVE', 'ONVIF_PULL'],
    } } })).toBe(true);
    expect(policyEqual(fixture, { ...fixture, fallbacks: { east: ['south', 'west'] } })).toBe(false);
  });

  it.each([null, 0, 10001, 1.5, Number.NaN])('rejects invalid node capacity %s', capacity => {
    const draft = toDraft(fixture);
    draft.nodes[0]!.capacity = capacity;
    expect(serializeDraft(draft)).toHaveProperty('error');
  });

  it('rejects duplicate device IDs and reserved keys without changing server identity', () => {
    const draft = toDraft(fixture);
    draft.devices.push({ device: ' camera-1 ', region: 'west' });
    expect(serializeDraft(draft)).toHaveProperty('error');
    draft.devices[1]!.device = '__proto__';
    expect(serializeDraft(draft)).toHaveProperty('error');
  });

  it.each(['east, west', 'west, west', '', Array.from({ length: 17 }, (_, i) => 'r' + i).join(',')])
  ('rejects invalid fallback priority list %s', backups => {
    const draft = toDraft(fixture);
    draft.fallbacks[0]!.backups = backups;
    expect(serializeDraft(draft)).toHaveProperty('error');
  });

  it('rejects a node with no capability and accepts empty unconfigured topology', () => {
    const draft = toDraft(fixture);
    draft.nodes[0]!.operations = [];
    expect(serializeDraft(draft)).toHaveProperty('error');
    const blank = { revision: 0, dispatchEnabled: false, deviceRegions: {}, nodes: {}, fallbacks: {} };
    expect(serializeDraft(toDraft(blank))).toEqual({ value: blank });
  });

  it('handles 409 from an unwrapped body or HTTP response', () => {
    expect(errorCode({ code: 409 })).toBe(409);
    expect(errorCode({ response: { status: 409 } })).toBe(409);
    expect(errorCode(new Error('transport'))).toBeUndefined();
  });
});
