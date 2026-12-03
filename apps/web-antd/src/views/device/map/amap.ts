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
export interface AMapSdk {
  Map: new (host: HTMLElement, options: object) => Surface;
  Marker: new (options: object) => Marker;
  Scale?: new (options: object) => unknown;
  ToolBar?: new (options: object) => unknown;
  TileLayer: { Satellite: new () => unknown; RoadNet: new () => unknown } & (new () => unknown);
  convertFrom: (point: Point, kind: 'gps', done: (status: string, result: { locations?: LngLat[] }) => void) => void;
}
type AMapWindow = Window & { AMap?: AMapSdk; _AMapSecurityConfig?: { serviceHost: string } };
let loading: Promise<AMapSdk> | undefined;

export function loadSdk(key: string): Promise<AMapSdk> {
  const host = window as AMapWindow;
  if (host.AMap) return Promise.resolve(host.AMap);
  if (loading) return loading;
  host._AMapSecurityConfig = { serviceHost: `${window.location.origin}/_AMapService` };
  loading = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    const fail = () => {
      script.remove();
      loading = undefined;
      reject(new Error('高德地图 SDK 加载失败'));
    };
    const timeout = setTimeout(fail, 15_000);
    script.src = `https://webapi.amap.com/maps?v=2.0&key=${encodeURIComponent(key)}&plugin=AMap.ToolBar,AMap.Scale`;
    script.async = true;
    script.addEventListener('load', () => {
      clearTimeout(timeout);
      if (host.AMap) resolve(host.AMap);
      else fail();
    }, { once: true });
    script.addEventListener('error', () => {
      clearTimeout(timeout);
      fail();
    }, { once: true });
    document.head.append(script);
  });
  return loading;
}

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
