import type { SampleWorkspace } from './model';

import { describe, expect, it } from 'vitest';

import { groupSamples } from './model';

const item = {
  category: 'TIANYAN',
  exampleValue: '观察 A → 观察 B',
  id: 'sample-tianyan-a',
  note: '只读示例',
  title: '虚构目标',
  type: '事件时间轴',
} as const;

describe('startup samples', () => {
  it('groups only the supplied sample rows in product menu order', () => {
    const groups = groupSamples({
      items: [item, { ...item, category: 'MEDIA', id: 'sample-media-a' }],
      schemaVersion: 1,
      source: 'STARTUP_SAMPLE',
    });
    expect(groups.map(({ key }) => key)).toEqual([
      'MEDIA',
      'RECORDING',
      'TIANYAN',
      'IMAGE_COLLECTION',
    ]);
    expect(groups[0]?.items.map(({ id }) => id)).toEqual(['sample-media-a']);
    expect(groups[2]?.items).toEqual([item]);
  });

  it('refuses to render data from a different source as samples', () => {
    expect(() =>
      groupSamples({
        items: [],
        schemaVersion: 1,
        source: 'PRODUCTION',
      } as unknown as SampleWorkspace),
    ).toThrow('Invalid startup sample workspace');
  });
});
