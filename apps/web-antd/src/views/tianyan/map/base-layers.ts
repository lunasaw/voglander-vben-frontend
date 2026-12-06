export type WorkbenchBasemap = 'dark' | 'satellite' | 'standard';

interface LayerMap {
  getLayers?: () => unknown[];
  setLayers: (layers: unknown[]) => void;
  setMapStyle?: (style: string) => void;
}
interface SatelliteLayer<Map> {
  setMap?: (map: Map | null) => void;
}

export function providerMapStyle(mode: WorkbenchBasemap) {
  return mode === 'dark' ? 'amap://styles/darkblue' : 'amap://styles/normal';
}

/** AMap owns the default style-aware layer; don't substitute an unstyled raster tile layer. */
export function createProviderLayers<Map extends LayerMap>(
  map: Map,
  satelliteFactory: () => SatelliteLayer<Map>[],
) {
  function readDefaults() {
    try {
      const layers = map.getLayers?.();
      return Array.isArray(layers) && layers.length ? [...layers] : undefined;
    } catch {
      return undefined;
    }
  }
  let defaults = readDefaults();
  let satelliteLayers: SatelliteLayer<Map>[] | undefined;
  let satelliteMode: 'overlay' | 'replaced' | undefined;
  return function apply(mode: WorkbenchBasemap) {
    if (mode === 'satellite') {
      if (satelliteMode) return true;
      const layers = (satelliteLayers ??= satelliteFactory());
      if (layers.length === 0) return false;
      defaults ??= readDefaults();
      if (defaults) {
        map.setLayers([...layers]);
        satelliteMode = 'replaced';
        return true;
      }
      // Older SDK surface: attach only removable overlays, keep the implicit default untouched.
      if (layers.every((layer) => typeof layer.setMap === 'function')) {
        for (const layer of layers) layer.setMap!(map);
        satelliteMode = 'overlay';
        return true;
      }
      return false;
    }
    if (satelliteMode === 'replaced' && defaults) map.setLayers([...defaults]);
    if (satelliteMode === 'overlay')
      for (const layer of satelliteLayers ?? []) layer.setMap?.(null);
    satelliteMode = undefined;
    map.setMapStyle?.(providerMapStyle(mode));
    return true;
  };
}
