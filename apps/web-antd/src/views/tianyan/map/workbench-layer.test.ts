import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, expect, it, vi } from 'vitest';

import type { Position } from '../api/types';

import WorkbenchMap from './WorkbenchMap.vue';

const provider = vi.hoisted(() => {
  const map = {
    add: vi.fn(),
    destroy: vi.fn(),
    on: vi.fn(),
    remove: vi.fn(),
    setMapStyle: vi.fn(),
  };
  const polyline = vi.fn();
  const satellites: {
    off: ReturnType<typeof vi.fn>;
    on: ReturnType<typeof vi.fn>;
    setMap: ReturnType<typeof vi.fn>;
  }[] = [];
  return { map, polyline, satellites };
});

vi.mock('../api', () => ({
  tianyan: { mapConfig: vi.fn(async () => ({ webKey: 'fixture' })) },
}));

vi.mock('#/views/device/map/amap', () => ({
  loadSdk: vi.fn(async () => ({
    Map: class {
      constructor() {
        return provider.map;
      }
    },
    Polyline: class {
      constructor(options: unknown) {
        provider.polyline(options);
      }
    },
    TileLayer: {
      Satellite: class {
        constructor() {
          const layer = { off: vi.fn(), on: vi.fn(), setMap: vi.fn() };
          provider.satellites.push(layer);
          return layer;
        }
      },
    },
  })),
  toMapPoint: vi.fn(async (_sdk: unknown, raw: number[]) => raw),
}));

afterEach(() => vi.useRealTimers());

it('rolls back the satellite display with a retry without replacing the loaded route', async () => {
  const path = [
    [113.31, 23.12],
    [113.32, 23.13],
    [113.33, 23.14],
  ].map(([longitude, latitude]): Position => ({
    crs: 'GCJ02',
    latitude: latitude!,
    longitude: longitude!,
  }));
  const wrapper = mount(WorkbenchMap, {
    props: {
      browserWebgl: true,
      layer: 'standard',
      pins: [],
      routes: [{ mode: 'DRIVING', path, referenceOnly: true, status: 'READY' }],
    },
  });
  try {
    await flushPromises();
    provider.map.on.mock.calls.find(([event]) => event === 'complete')?.[1]();
    expect(provider.polyline).toHaveBeenCalledOnce();
    expect(provider.polyline).toHaveBeenCalledWith(
      expect.objectContaining({
        path: [
          [113.31, 23.12],
          [113.32, 23.13],
          [113.33, 23.14],
        ],
        strokeColor: '#fa575b',
      }),
    );

    vi.useFakeTimers();
    await wrapper.setProps({ layer: 'satellite' });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(wrapper.get('[role=status]').text()).toContain('已保留标准底图');
    expect(provider.satellites[0]?.setMap).toHaveBeenLastCalledWith(null);
    expect(provider.map.remove).not.toHaveBeenCalled();
    expect(provider.polyline).toHaveBeenCalledOnce();

    await wrapper.get('button').trigger('click');
    expect(wrapper.find('[role=status]').exists()).toBe(false);
    provider.satellites[1]?.on.mock.calls[0]?.[1]();
    await vi.advanceTimersByTimeAsync(10_001);
    expect(wrapper.find('[role=status]').exists()).toBe(false);
    expect(provider.satellites[1]?.setMap).toHaveBeenLastCalledWith(
      provider.map,
    );
  } finally {
    wrapper.unmount();
  }
});
