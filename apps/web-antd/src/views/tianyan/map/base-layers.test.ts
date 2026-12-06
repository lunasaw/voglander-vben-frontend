import { describe, expect, it, vi } from 'vitest';

import { createProviderLayers } from './base-layers';

describe('Tianyan provider basemap switching', () => {
  it('restores the original SDK vector layer after satellite, then applies dark style', () => {
    const original = [{ name: 'sdk-default' }];
    const map = {
      getLayers: vi.fn(() => original),
      setLayers: vi.fn(),
      setMapStyle: vi.fn(),
    };
    const layers = [{ setMap: vi.fn() }, { setMap: vi.fn() }];
    const apply = createProviderLayers(map, () => layers);
    apply('standard');
    expect(map.setLayers).not.toHaveBeenCalled();
    apply('satellite');
    expect(map.setLayers).toHaveBeenLastCalledWith(layers);
    apply('dark');
    expect(map.setLayers).toHaveBeenLastCalledWith(original);
    expect(map.setLayers.mock.lastCall?.[0]?.[0]).toBe(original[0]);
    expect(map.setMapStyle).toHaveBeenLastCalledWith('amap://styles/darkblue');
    expect(map.setMapStyle.mock.calls.length).toBe(2);
  });

  it('preserves implicit defaults without getLayers and fails closed without removable overlays', () => {
    const map = { setLayers: vi.fn(), setMapStyle: vi.fn() };
    const attach = vi.fn();
    const apply = createProviderLayers(map, () => [{ setMap: attach }]);
    expect(apply('satellite')).toBe(true);
    expect(attach).toHaveBeenLastCalledWith(map);
    apply('dark');
    expect(attach).toHaveBeenLastCalledWith(null);
    expect(map.setLayers).not.toHaveBeenCalled();
    expect(map.setMapStyle).toHaveBeenLastCalledWith('amap://styles/darkblue');
    expect(createProviderLayers(map, () => [{}])('satellite')).toBe(false);
    expect(map.setLayers).not.toHaveBeenCalled();
  });
});
