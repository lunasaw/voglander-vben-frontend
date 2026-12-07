import { createSdkLoader } from './sdk-loader';

/** Minimal explicit boundary for the AMap JS API 2.0. No third-party API key in the bundle. */
export type Point = [number, number];
export interface LngLat { getLng: () => number; getLat: () => number }
export interface Marker {
  on: (event: string, callback: () => void) => void;
  setContent: (element: HTMLElement) => void;
  setPosition: (position: Point) => void;
}
export interface Surface {
  add: (shape: Marker) => void;
  addControl: (control: unknown) => void;
  destroy: () => void;
  getZoom: () => number;
  on: (event: string, callback: () => void) => void;
  remove: (shape: Marker) => void;
  setFitView: (shapes: Marker[], immediately: boolean, padding: number[], maxZoom: number) => void;
  setZoom: (zoom: number) => void;
  setZoomAndCenter: (zoom: number, coordinates: Point) => void;
  setLayers: (layers: unknown[]) => void;
}
export interface MapLayer {
  off?: (event: string, handler: () => void) => void;
  on?: (event: string, handler: () => void) => void;
  setMap?: (map: Surface | null) => void;
  setOpacity?: (value: number) => void;
}
export interface AMapSdk {
  Map: new (host: HTMLElement, options: object) => Surface;
  Marker: new (options: object) => Marker;
  Scale?: new (options: object) => unknown;
  ToolBar?: new (options: object) => unknown;
  TileLayer: { Satellite: new (options?: object) => MapLayer; RoadNet: new (options?: object) => MapLayer } & (new (options?: object) => MapLayer);
  convertFrom: (point: Point, kind: 'gps', done: (status: string, result: { locations?: LngLat[] }) => void) => void;
}
type AMapWindow = Window & { AMap?: AMapSdk; _AMapSecurityConfig?: { serviceHost: string } };

let startupNumber = 0;
function sdkReady(candidate?: AMapSdk): candidate is AMapSdk {
  return !!candidate && typeof candidate.Map === 'function' && typeof candidate.Marker === 'function';
}

function requestSdk(key: string): Promise<AMapSdk> {
  const host = window as AMapWindow;
  if (sdkReady(host.AMap)) return Promise.resolve(host.AMap);
  // Configure the provider before evaluating its SDK. The security code stays in the same-origin proxy.
  host._AMapSecurityConfig = { serviceHost: `${host.location.origin}/_AMapService` };
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    const callback = `__voglanderAmapReady${++startupNumber}`;
    const callbacks = host as unknown as Record<string, unknown>;
    let done = false;
    const close = () => {
      if (done) return false;
      done = true;
      clearTimeout(timeout);
      // Keep a one-time sink for a response that was already downloading when the attempt got discarded.
      callbacks[callback] = () => { delete callbacks[callback]; };
      setTimeout(() => { delete callbacks[callback]; }, 60_000);
      return true;
    };
    const fail = () => {
      if (!close()) return;
      script.remove();
      reject(new Error('高德地图 SDK 连接超时或初始化失败'));
    };
    const ready = () => {
      if (sdkReady(host.AMap) && close()) resolve(host.AMap);
    };
    const timeout = setTimeout(fail, 20_000);
    callbacks[callback] = ready;
    const params = new URLSearchParams({v:'2.0', key, callback, plugin:'AMap.ToolBar,AMap.Scale,AMap.Walking'});
    script.src = `https://webapi.amap.com/maps?${params}`;
    script.async = true;
    script.addEventListener('load', ready, { once: true });
    script.addEventListener('error', fail, { once: true });
    document.head.append(script);
  });
}

export const loadSdk = createSdkLoader(requestSdk);

export async function toMapPoint(sdk: AMapSdk, raw: null | Point, datum: string): Promise<null | Point> {
  if (!raw || raw.some((x) => !Number.isFinite(x)) || datum === 'UNKNOWN') return null;
  if (datum === 'GCJ02') return [...raw];
  if (datum !== 'WGS84') return null;
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), 8000);
    sdk.convertFrom(raw, 'gps', (status, value) => {
      clearTimeout(timer);
      const point = value?.locations?.[0];
      resolve(status === 'complete' && point ? [point.getLng(), point.getLat()] : null);
    });
  });
}
