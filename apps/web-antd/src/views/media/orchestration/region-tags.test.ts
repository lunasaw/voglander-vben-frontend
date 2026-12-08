import { describe, expect, it } from 'vitest';

import type { Topology } from './policy';

import {
  activeRegionOptions,
  inferRegionTags,
  regionReferences,
  registeredNodeOptions,
  validateRegionTags,
} from './region-tags';

const fixture: Topology = {
  revision: 12,
  dispatchEnabled: false,
  deviceRegions: { camera1: 'device-only' },
  fallbacks: { beijing: ['shanghai', 'backup-only'] },
  nodes: { 'node-bj': { capacity: 2, draining: false, operations: ['GB_RECEIVE'], region: 'beijing' } },
};

describe('cluster region labels', () => {
  it('inherits every legacy reference including destination-only tags and city labels', () => {
    expect(inferRegionTags(fixture)).toEqual({
      beijing: { name: '北京', active: true },
      shanghai: { name: '上海', active: true },
      'backup-only': { name: 'backup-only', active: true },
      'device-only': { name: 'device-only', active: true },
    });
    expect([...regionReferences(fixture)].sort()).toEqual(['backup-only', 'beijing', 'device-only', 'shanghai']);
  });

  it('keeps canonical server metadata and omits disabled tags from selectors', () => {
    const labels = { beijing: { name: '华北', active: true }, shanghai: { name: '华东', active: false } };
    const tags = inferRegionTags({ ...fixture, regionTags: labels });
    expect(tags).toEqual(labels);
    expect(activeRegionOptions(tags)).toEqual([{ label: '华北', value: 'beijing' }]);
  });

  it('rejects disabled or missing in-use tags, using stable IDs not matching display text', () => {
    const catalog = inferRegionTags(fixture);
    expect(validateRegionTags(catalog, regionReferences(fixture))).toBeUndefined();
    catalog.beijing!.name = '北京市';
    expect(validateRegionTags(catalog, regionReferences(fixture))).toBeUndefined();
    catalog.shanghai!.active = false;
    expect(validateRegionTags(catalog, regionReferences(fixture))).toMatch(/仍被使用/);
    delete catalog['backup-only'];
    expect(validateRegionTags(catalog, regionReferences(fixture))).toMatch(/仍被使用/);
  });

  it('offers server-registered nodes only and omits those occupied by other draft rows', () => {
    const nodes = [{ id: 'zlm-bj', name: '北京节点' }, { id: 'zlm-sh', name: '上海节点' }];
    expect(registeredNodeOptions(nodes, ['zlm-bj', 'old-node'], 'old-node'))
      .toEqual([{ label: '上海节点（zlm-sh）', value: 'zlm-sh' }]);
    expect(registeredNodeOptions(nodes, ['zlm-bj'], 'zlm-bj').map(option => option.value).sort())
      .toEqual(['zlm-bj', 'zlm-sh']);
  });
});
