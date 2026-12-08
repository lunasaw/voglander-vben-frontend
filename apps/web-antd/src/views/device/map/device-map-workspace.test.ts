import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp, nextTick } from 'vue';

import Workspace from './index.vue';

const { get, loadSdk, centers, layers, added, fitted } = vi.hoisted(() => ({
  added: vi.fn(),
  centers: vi.fn(),
  fitted: vi.fn(),
  get: vi.fn(),
  layers: vi.fn(),
  loadSdk: vi.fn(),
}));

vi.mock('#/api/request', () => ({ requestClient: { get } }));
vi.mock('#/views/vision/synthetic/workspace', () => ({ evidence: vi.fn(), time: vi.fn() }));
vi.mock('@vben/common-ui', () => ({ Page: { props: ['title'], template: '<div><header v-if="title" data-page-title>{{ title }}</header><slot /></div>' } }));
vi.mock('ant-design-vue', () => ({
  Button: { template: '<button type="button"><slot /></button>' },
  Empty: { template: '<p />' },
  Modal: { props: ['open'], template: '<div v-if="open"><slot /></div>' },
  Tag: { template: '<span><slot /></span>' },
}));
vi.mock('./amap', () => ({
  loadSdk,
  toMapPoint: (_sdk: unknown, raw: unknown) => Promise.resolve(raw),
}));

function mount() {
  const el = document.createElement('div');
  document.body.append(el);
  const app = createApp(Workspace);
  app.mount(el);
  cleanup = () => {
    app.unmount();
    el.remove();
  };
  return el;
}

let cleanup: (() => void) | undefined;
afterEach(() => {
  cleanup?.();
  cleanup = undefined;
  vi.clearAllMocks();
});

const gb = {
  coordinateSystem: 'GCJ02', deviceId: '000001', name: '东门国标机位', protocol: 'GB28181',
  raw: [116.397, 39.909], regionPath: [{code:'110000',label:'北京市'},{code:'110101',label:'东城区'}], startupExample: true,
  startupHistory: [{ at: '2026-12-08T06:00:00Z', kind: 'REGISTER', summary: '后端示例历史证据' }],
  status: 0,
};
const onvif = {
  coordinateSystem: 'UNKNOWN', deviceId: 'onvif-002', name: '仓库 ONVIF', protocol: 'ONVIF',
  onvifId: 'real-warehouse', raw: [116.401, 39.903], status: 1,
};
const foreignFixture = { ...gb, deviceId: 'synthetic-previous', name: '旧版模拟机位' };

class FakeMarker {
  constructor(readonly options: { content: HTMLElement; position: [number, number] }) {}
  on() {}
}
class FakeMap {
  constructor(private host: HTMLElement) {}
  add(marker: FakeMarker) {
    added(marker.options.position);
    this.host.append(marker.options.content);
  }
  destroy() { this.host.replaceChildren(); }
  getZoom() { return 10; }
  on(_: string, callback: () => void) { queueMicrotask(callback); }
  remove(marker: FakeMarker) { marker.options.content.remove(); }
  setFitView(markers: FakeMarker[]) { fitted(markers.map((m) => m.options.content.title)); }
  setLayers(values: unknown[]) { layers(values); }
  setZoomAndCenter(_: number, point: unknown) { centers(point); }
}
class VectorTile {
  static RoadNet = class {};
  static Satellite = class {};
}

describe('the actual map workspace component', () => {
  it('shows only normal rows without AMap key; keyboard-close and inspector still work', async () => {
    get.mockResolvedValue({ bindings: {}, devices: [gb, onvif], sampleDevices:[foreignFixture], webKey:'' });
    const el = mount();
    await vi.waitFor(() => expect(el.textContent).toContain('高德底图待配置'));
    expect(el.querySelector('[data-page-title]')).toBeNull();
    expect(el.querySelectorAll('[data-device]')).toHaveLength(0);
    const region = (code: string) => el.querySelector<HTMLButtonElement>('[data-region="' + code + '"]')!;
    region('110000').click();
    await nextTick();
    region('110101').click();
    region('unassigned').click();
    await nextTick();
    expect(el.querySelectorAll('[data-device]')).toHaveLength(2);
    const list = el.querySelector('aside')!;
    const surface = el.querySelector('.map-surface')!;
    expect(list.nextElementSibling).toBe(surface);
    expect(list.querySelector('[data-device="000001"] .map-row-status')).not.toBeNull();

    expect(el.textContent).toContain('坐标系待确认');
    expect(el.textContent).not.toContain('旧版模拟机位');
    expect(loadSdk).not.toHaveBeenCalled();
    const protocol = el.querySelector('select')!;
    protocol.value = 'ONVIF';
    protocol.dispatchEvent(new Event('change'));
    await nextTick();
    expect(el.querySelectorAll('[data-device]')).toHaveLength(1);
    const search = el.querySelector<HTMLInputElement>('input[type="search"]')!;
    search.value = 'real-warehouse';
    search.dispatchEvent(new Event('input'));
    await nextTick();
    expect(el.querySelector('[data-device="onvif-002"]')).not.toBeNull();
    search.value = '北京市';
    protocol.value = 'all';
    protocol.dispatchEvent(new Event('change'));
    search.dispatchEvent(new Event('input'));
    await nextTick();
    expect(el.querySelector('[data-device="000001"]')).not.toBeNull();
    protocol.value = 'ONVIF';
    protocol.dispatchEvent(new Event('change'));
    const location = el.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    location.checked = true;
    location.dispatchEvent(new Event('change'));
    await nextTick();
    expect(el.querySelectorAll('[data-device]')).toHaveLength(0);
    location.checked = false;
    location.dispatchEvent(new Event('change'));
    protocol.value = 'all';
    protocol.dispatchEvent(new Event('change'));
    search.value = '';
    search.dispatchEvent(new Event('input'));
    await nextTick();
    el.querySelector<HTMLButtonElement>('[data-device="000001"]')?.click();
    await nextTick();
    expect(el.textContent).toContain('后端示例历史证据');
    expect(el.textContent).toContain('已有坐标，底图就绪后可定位');
    expect(get).toHaveBeenCalledTimes(1);
    el.querySelector('h2')?.dispatchEvent(new KeyboardEvent('keydown', { bubbles:true, key:'Escape' }));
    await nextTick();
    expect(el.querySelector('aside')?.style.display).toBe('none');
  });

  it('plots exact GCJ02 only, uses the same inspector for markers and lazy-loads recognition events', async () => {
    get.mockImplementation(async (url: string) =>
      url.includes('synthetic-vision')
        ? []
        : { bindings: {}, devices:[gb, onvif], sampleDevices:[foreignFixture], webKey:'fixture-key' },
    );
    loadSdk.mockResolvedValue({ Map: FakeMap, Marker: FakeMarker, TileLayer: VectorTile });
    const el = mount();
    await vi.waitFor(() => expect(el.querySelectorAll('.device-map-pin')).toHaveLength(1));
    expect(added).toHaveBeenCalledExactlyOnceWith([116.397, 39.909]);
    expect(el.querySelector('.map-legend')?.textContent).toContain('离线 1');
    expect(el.querySelector('.map-legend')?.textContent).toContain('在线 0');
    expect(el.querySelector('.device-map-pin')?.getAttribute('aria-label')).toBe('东门国标机位');

    expect(get).toHaveBeenCalledTimes(1);
    const pin = el.querySelector<HTMLButtonElement>('.device-map-pin');
    pin?.click();
    await nextTick();
    expect(el.textContent).toContain('后端示例历史证据');
    expect(centers).toHaveBeenCalledWith([116.397, 39.909]);
    [...el.querySelectorAll('button')].find((button) => button.textContent?.trim() === '返回列表')?.click();
    await nextTick();
    expect(el.querySelector('[data-region="110101"]')?.getAttribute('aria-expanded')).toBe('true');
    expect(el.querySelector('[data-device="000001"]')).not.toBeNull();
    const buttons = [...el.querySelectorAll('button')];
    buttons.find((button) => button.textContent?.trim() === '标准底图')?.click();
    await nextTick();
    expect(layers).toHaveBeenCalledWith([expect.any(VectorTile.Satellite), expect.any(VectorTile.RoadNet)]);
    buttons.find((button) => button.textContent?.trim() === '识别事件')?.click();
    await vi.waitFor(() => expect(el.textContent).toContain('暂无识别事件。'));
    expect(get).toHaveBeenLastCalledWith('/api/v1/synthetic-vision/events', expect.any(Object));
  });
  it('fits just the selected region, while expansion only changes the sidebar', async () => {
    const other = { ...gb, deviceId: '000003', name: '浦东机位', raw: [121.49, 31.23],
      regionPath: [{ code: '310000', label: '上海市' }, { code: '310115', label: '浦东新区' }] };
    get.mockResolvedValue({ bindings: {}, devices: [gb, other], webKey: 'fixture-key' });
    loadSdk.mockResolvedValue({ Map: FakeMap, Marker: FakeMarker, TileLayer: VectorTile });
    const el = mount();
    await vi.waitFor(() => expect(el.querySelectorAll('.device-map-pin')).toHaveLength(2));
    el.querySelector<HTMLButtonElement>('[data-region="310000"]')?.click();
    await nextTick();
    expect(el.querySelectorAll('.device-map-pin')).toHaveLength(2);
    el.querySelector<HTMLButtonElement>('[data-map-region="310115"]')?.click();
    await vi.waitFor(() => expect(el.querySelectorAll('.device-map-pin')).toHaveLength(1));
    expect(el.querySelector('.device-map-pin')?.getAttribute('aria-label')).toBe('浦东机位');
    expect(el.querySelector('[data-device="000003"]')).not.toBeNull();
    expect(fitted).toHaveBeenLastCalledWith(['浦东机位']);
    [...el.querySelectorAll('button')].find((button) => button.textContent?.trim() === '显示全部')?.click();
    await vi.waitFor(() => expect(el.querySelectorAll('.device-map-pin')).toHaveLength(2));
  });

});
