export type WorkbenchBasemap = 'dark' | 'satellite' | 'standard';
export type SatelliteStatus = 'failed' | 'idle' | 'loading' | 'ready';

interface LayerMap {
  getLayers?: () => unknown[];
  setLayers: (layers: unknown[]) => void;
  setMapStyle?: (style: string) => void;
}
interface SatelliteLayer<Map> {
  off?: (event: string, handler: () => void) => void;
  on?: (event: string, handler: () => void) => void;
  setMap?: (map: Map | null) => void;
}

export function providerMapStyle(mode: WorkbenchBasemap) {
  return mode === 'dark' ? 'amap://styles/darkblue' : 'amap://styles/normal';
}

/** Change only basemap layers. Markers and route overlays stay on the same Map instance. */
export function createProviderLayers<Map extends LayerMap>(
  map: Map,
  satelliteFactory: () => SatelliteLayer<Map>[],
  onStatus: (status: SatelliteStatus) => void,
  timeoutMs = 10_000,
) {
  type Attempt = {
    detach?: () => void;
    ready?: () => void;
    satellite: SatelliteLayer<Map>;
    timer?: ReturnType<typeof setTimeout>;
  };
  let active: Attempt | undefined;
  let mode: WorkbenchBasemap | undefined;

  function stopListening(attempt: Attempt) {
    clearTimeout(attempt.timer);
    attempt.timer = undefined;
    if (!attempt.ready) return;
    try {
      attempt.satellite.off?.('complete', attempt.ready);
    } catch {
      // The attempt check still rejects late callbacks from a broken SDK.
    }
    attempt.ready = undefined;
  }

  function release() {
    const attempt = active;
    active = undefined;
    if (!attempt) return;
    stopListening(attempt);
    try {
      attempt.detach?.();
    } catch {
      // Still finish the switch and report degradation if provider cleanup fails.
    }
  }

  function fail() {
    release();
    map.setMapStyle?.(providerMapStyle('standard'));
    onStatus('failed');
  }

  function apply(next: WorkbenchBasemap, retry = false) {
    if (next === mode && !retry) return;
    mode = next;
    release();
    map.setMapStyle?.(providerMapStyle(next));
    if (next !== 'satellite') {
      onStatus('idle');
      return;
    }

    onStatus('loading');
    try {
      const [satellite, ...extras] = satelliteFactory();
      if (!satellite?.on || !satellite.off) {
        fail();
        return;
      }
      const attempt: Attempt = { satellite };
      active = attempt;
      attempt.ready = () => {
        if (active !== attempt || attempt.timer === undefined) return;
        stopListening(attempt);
        onStatus('ready');
      };
      attempt.timer = setTimeout(() => {
        if (active === attempt) fail();
      }, timeoutMs);
      satellite.on('complete', attempt.ready);

      const layers = [satellite, ...extras];
      if (layers.every((layer) => typeof layer.setMap === 'function')) {
        // Keep the standard layer underneath, including when only some tiles render.
        // The provider's layer-level complete event does not certify individual tiles.
        attempt.detach = () => {
          for (const layer of layers) {
            try {
              layer.setMap?.(null);
            } catch {
              // A broken layer must not prevent the other overlays from detaching.
            }
          }
        };
        for (const layer of layers) layer.setMap?.(map);
      } else {
        const defaults = map.getLayers?.();
        if (!defaults?.length) {
          fail();
          return;
        }
        const original = [...defaults];
        attempt.detach = () => map.setLayers(original);
        map.setLayers(layers);
      }
    } catch {
      fail();
    }
  }

  return { apply, dispose: release };
}
