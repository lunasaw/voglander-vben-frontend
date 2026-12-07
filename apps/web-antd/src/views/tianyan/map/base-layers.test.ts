import { afterEach, describe, expect, it, vi } from 'vitest';

import { createProviderLayers } from './base-layers';

function fixture() {
  const defaults = [{ name: 'sdk-default' }];
  const map = {
    getLayers: vi.fn(() => defaults),
    setLayers: vi.fn(),
    setMapStyle: vi.fn(),
  };
  const status = vi.fn();
  return { defaults, map, status };
}

function satellite() {
  let listener: (() => void) | undefined;
  return {
    complete: () => listener?.(),
    off: vi.fn(() => {
      listener = undefined;
    }),
    on: vi.fn((_event: string, fn: () => void) => {
      listener = fn;
    }),
    setMap: vi.fn(),
  };
}

afterEach(() => vi.useRealTimers());

describe('Tianyan provider basemap switching', () => {
  it('keeps standard underneath satellite, then removes only its overlays on dark switch', () => {
    const { map, status } = fixture();
    const tile = satellite();
    const road = { setMap: vi.fn() };
    const layers = createProviderLayers(map, () => [tile, road], status);
    layers.apply('satellite');
    expect(status).toHaveBeenLastCalledWith('loading');
    expect(tile.setMap).toHaveBeenCalledWith(map);
    expect(road.setMap).toHaveBeenCalledWith(map);
    expect(map.setLayers).not.toHaveBeenCalled();
    tile.complete();
    expect(status).toHaveBeenLastCalledWith('ready');
    layers.apply('dark');
    expect(tile.setMap).toHaveBeenLastCalledWith(null);
    expect(road.setMap).toHaveBeenLastCalledWith(null);
    expect(map.setMapStyle).toHaveBeenLastCalledWith('amap://styles/darkblue');
    expect(status).toHaveBeenLastCalledWith('idle');
  });

  it('falls back on timeout and only accepts completion from the retried layer', () => {
    vi.useFakeTimers();
    const { map, status } = fixture();
    const first = satellite();
    const second = satellite();
    const factory = vi
      .fn()
      .mockReturnValueOnce([first])
      .mockReturnValueOnce([second]);
    const layers = createProviderLayers(map, factory, status, 100);
    layers.apply('satellite');
    const late = first.on.mock.calls[0]![1];
    vi.advanceTimersByTime(100);
    expect(first.setMap).toHaveBeenLastCalledWith(null);
    expect(status).toHaveBeenLastCalledWith('failed');
    expect(map.setMapStyle).toHaveBeenLastCalledWith('amap://styles/normal');
    layers.apply('satellite');
    expect(factory).toHaveBeenCalledTimes(1);
    layers.apply('satellite', true);
    expect(factory).toHaveBeenCalledTimes(2);
    late();
    expect(status).toHaveBeenLastCalledWith('loading');
    second.complete();
    vi.advanceTimersByTime(500);
    expect(status).toHaveBeenLastCalledWith('ready');
  });

  it('restores the original layer objects if an older SDK only allows setLayers', () => {
    const { defaults, map, status } = fixture();
    const { on, off } = satellite();
    const tile = { on, off };
    const layers = createProviderLayers(map, () => [tile], status);
    layers.apply('satellite');
    expect(map.setLayers).toHaveBeenLastCalledWith([tile]);
    layers.apply('standard');
    expect(map.setLayers).toHaveBeenLastCalledWith(defaults);
    expect(map.setLayers.mock.lastCall?.[0]?.[0]).toBe(defaults[0]);
  });

  it('does not force fallback or notify late after switching or disposal', () => {
    vi.useFakeTimers();
    const { map, status } = fixture();
    const tile = satellite();
    const layers = createProviderLayers(map, () => [tile], status, 50);
    layers.apply('satellite');
    const late = tile.on.mock.calls[0]![1];
    layers.apply('dark');
    vi.advanceTimersByTime(50);
    late();
    expect(status).toHaveBeenLastCalledWith('idle');
    expect(map.setMapStyle).toHaveBeenLastCalledWith('amap://styles/darkblue');
    layers.apply('satellite');
    layers.dispose();
    vi.advanceTimersByTime(100);
    expect(tile.setMap).toHaveBeenLastCalledWith(null);
    expect(status).not.toHaveBeenCalledWith('failed');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('keeps the standard layer if the provider throws or lacks load events', () => {
    const { map, status } = fixture();
    createProviderLayers(
      map,
      () => {
        throw new Error('provider error');
      },
      status,
    ).apply('satellite');
    expect(status).toHaveBeenLastCalledWith('failed');
    createProviderLayers(map, () => [{ setMap: vi.fn() }], status).apply(
      'satellite',
    );
    expect(status).toHaveBeenLastCalledWith('failed');
    expect(map.setLayers).not.toHaveBeenCalled();
  });
});
