<script lang="ts" setup>
import type {
  AMapSdk,
  LngLat,
  Marker,
  Point,
  Surface,
} from '#/views/device/map/amap';

import type { Position, ReferenceRoute } from '../api/types';
import type { SatelliteStatus, WorkbenchBasemap } from './base-layers';

import { onBeforeUnmount, onMounted, ref, watch } from 'vue';

import { loadSdk, toMapPoint } from '#/views/device/map/amap';

import { tianyan } from '../api';
import { createProviderLayers, providerMapStyle } from './base-layers';
import { canApplyDarkBasemap, resolveBasemap } from './webgl';

export interface MapPin {
  id: string;
  position?: null | Position;
  selected?: boolean;
  title: string;
}

const props = defineProps<{
  browserWebgl: boolean;
  layer: WorkbenchBasemap;
  pins: MapPin[];
  routes: ReferenceRoute[];
  target?: { position: Position; reason: 'focus' | 'neighbor' };
}>();
const emit = defineEmits<{
  darkAvailable: [available: boolean];
  drag: [dragging: boolean];
  pin: [id: string];
  viewport: [bbox: string];
}>();
const host = ref<HTMLElement>();
const display = ref<'loading' | 'ready' | 'unavailable'>('loading');
const satelliteStatus = ref<SatelliteStatus>('idle');
const ctl = new AbortController();
type MapSurface = Surface & {
  getLayers?: () => unknown[];
  getBounds?: () => { getNorthEast: () => LngLat; getSouthWest: () => LngLat };
  setMapStyle?: (style: string) => void;
  setZoomAndCenter: (
    zoom: number,
    point: Point,
    immediately?: boolean,
    duration?: number,
  ) => void;
  stopMove?: () => void;
};
type MapSdk = AMapSdk & {
  Browser?: { isWebGL?: boolean };
  Polyline?: new (opts: object) => Marker;
};
let map: MapSurface | undefined;
let sdk: MapSdk | undefined;
let applyProviderLayers: ReturnType<typeof createProviderLayers> | undefined;
let darkSupported = props.browserWebgl;
let redrawRevision = 0;
let panRevision = 0;
let fitDone = false;
let pins: Marker[] = [];
let routes: Marker[] = [];
const points = new Map<string, Promise<null | Point>>();

function point(pos?: null | Position) {
  if (
    !sdk ||
    !pos ||
    !Number.isFinite(pos.longitude) ||
    !Number.isFinite(pos.latitude) ||
    Math.abs(pos.longitude) > 180 ||
    Math.abs(pos.latitude) > 90
  )
    return Promise.resolve(null);
  const key = [pos.longitude, pos.latitude, pos.crs].join(':');
  const saved = points.get(key);
  if (saved) return saved;
  const next = toMapPoint(sdk, [pos.longitude, pos.latitude], pos.crs);
  if (points.size > 500) points.delete(points.keys().next().value!);
  points.set(key, next);
  return next;
}
async function draw() {
  const generation = ++redrawRevision;
  const current = map;
  if (!current || !sdk) return;
  const positions = await Promise.all(
    props.pins
      .slice(0, 100)
      .map(async (row) => ({ coord: await point(row.position), row })),
  );
  const lines = await Promise.all(
    props.routes
      .filter(
        (r) =>
          r.referenceOnly === true && r.status === 'READY' && r.path?.length,
      )
      .map(async (route) => ({
        coords: (await Promise.all(route.path!.map(point))).filter(
          (x): x is Point => !!x,
        ),
        route,
      })),
  );
  if (
    generation !== redrawRevision ||
    ctl.signal.aborted ||
    current !== map ||
    !sdk
  )
    return;
  for (const shape of [...pins, ...routes]) current.remove(shape);
  pins = positions.flatMap(({ coord, row }) => {
    if (!coord || !sdk) return [];
    const content = document.createElement('button');
    content.type = 'button';
    content.className = 'tianyan-map-pin' + (row.selected ? ' selected' : '');
    content.setAttribute('aria-label', row.title);
    content.textContent = row.title.slice(0, 22);
    content.addEventListener('click', (event) => {
      event.stopPropagation();
      emit('pin', row.id);
    });
    return [
      new sdk.Marker({
        anchor: 'center',
        content,
        position: coord,
        zIndex: row.selected ? 200 : 110,
      }),
    ];
  });
  routes = lines.flatMap(({ coords, route }) =>
    coords.length > 2 && sdk?.Polyline
      ? [
          new sdk.Polyline({
            path: coords,
            showDir: true,
            strokeColor: '#fa575b',
            strokeOpacity: 0.9,
            strokeStyle: 'dashed',
            strokeWeight: route.mode === 'WALKING' ? 4 : 6,
            zIndex: 60,
          }),
        ]
      : [],
  );
  for (const shape of [...routes, ...pins]) current.add(shape);
  if (!fitDone && pins.length) {
    fitDone = true;
    if (!props.target) current.setFitView(pins, true, [100, 50, 150, 50], 13);
  }
}
function renderLayer(retry = false) {
  applyProviderLayers?.apply(resolveBasemap(props.layer, darkSupported), retry);
}
async function pan() {
  const target = props.target;
  const generation = ++panRevision;
  if (!target || !map) return;
  const coord = await point(target.position);
  if (generation !== panRevision || ctl.signal.aborted || !coord || !map)
    return;
  const motionReduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  map.stopMove?.();
  map.setZoomAndCenter(
    Math.max(11, map.getZoom()),
    coord,
    motionReduced || target.reason !== 'neighbor',
    550,
  );
}
function viewport() {
  const b = map?.getBounds?.();
  if (!b || display.value !== 'ready') return;
  const sw = b.getSouthWest(),
    ne = b.getNorthEast();
  const values = [sw.getLng(), sw.getLat(), ne.getLng(), ne.getLat()];
  if (
    !values.every(Number.isFinite) ||
    values[0]! < -180 ||
    values[2]! > 180 ||
    values[1]! < -90 ||
    values[3]! > 90 ||
    values[0]! >= values[2]! ||
    values[1]! >= values[3]!
  )
    return;
  emit('viewport', values.map((n) => n.toFixed(4)).join(','));
}
async function init() {
  if (!host.value || ctl.signal.aborted) return;
  display.value = 'loading';
  try {
    const config = await tianyan.mapConfig(ctl.signal);
    if (!config.webKey) throw new Error('unconfigured');
    const provider = await loadSdk(config.webKey);
    if (ctl.signal.aborted || !host.value) return;
    sdk = provider as MapSdk;
    darkSupported = canApplyDarkBasemap(
      props.browserWebgl,
      sdk.Browser?.isWebGL,
    );
    emit('darkAvailable', darkSupported);
    map = new sdk.Map(host.value, {
      mapStyle: providerMapStyle(resolveBasemap(props.layer, darkSupported)),
      viewMode: '2D',
      zoom: 4,
      resizeEnable: true,
    }) as MapSurface;
    const providerSdk = sdk;
    applyProviderLayers = createProviderLayers(
      map,
      () => {
        const { RoadNet, Satellite } = providerSdk.TileLayer;
        if (!Satellite) return [];
        const satellite = new Satellite({ zIndex: 5 });
        return RoadNet ? [satellite, new RoadNet({ zIndex: 7 })] : [satellite];
      },
      (status) => {
        satelliteStatus.value = status;
      },
    );
    map.on('dragstart', () => {
      panRevision++;
      map?.stopMove?.();
      emit('drag', true);
    });
    map.on('dragend', () => {
      emit('drag', false);
      viewport();
    });
    map.on('zoomend', viewport);
    map.on('complete', () => {
      if (!ctl.signal.aborted) display.value = 'ready';
    });
    if (sdk.Scale) map.addControl(new sdk.Scale({ position: 'LB' }));
    renderLayer();
    void draw();
    void pan();
  } catch {
    if (!ctl.signal.aborted) display.value = 'unavailable';
  }
}
watch(() => [props.pins, props.routes], draw);
watch(
  () => props.layer,
  () => renderLayer(),
);
watch(() => props.target, pan);
onMounted(init);
onBeforeUnmount(() => {
  ctl.abort();
  applyProviderLayers?.dispose();
  map?.destroy();
});
</script>

<template>
  <div class="tianyan-map-stage" data-testid="tianyan-map">
    <div ref="host" class="tianyan-map-host" />
    <div
      v-if="satelliteStatus === 'failed' && display === 'ready'"
      class="tianyan-map-layer-notice"
      role="status"
    >
      卫星图层未能加载，已保留标准底图。
      <button type="button" @click="renderLayer(true)">重试卫星</button>
    </div>
    <div
      v-if="display !== 'ready'"
      class="tianyan-map-placeholder"
      role="status"
    >
      <span>{{
        display === 'loading' ? '正在连接高德底图' : '底图未配置或暂不可用'
      }}</span>
      <small>事件、时间轴与证据不依赖底图。</small>
      <button v-if="display === 'unavailable'" type="button" @click="init">
        重试底图
      </button>
    </div>
  </div>
</template>
<style scoped>
.tianyan-map-layer-notice {
  position: absolute;
  left: 12px;
  bottom: 44px;
  z-index: 2;
  color: hsl(var(--foreground));
  background: hsl(var(--card));
  border-radius: 6px;
  padding: 4px 8px;
  font-size: 12px;
}
.tianyan-map-layer-notice button {
  margin-left: 4px;
  text-decoration: underline;
}
.tianyan-map-stage,
.tianyan-map-host {
  position: absolute;
  inset: 0;
}
.tianyan-map-stage {
  background: radial-gradient(
    ellipse at 44% 43%,
    hsl(var(--muted)),
    hsl(var(--background)) 72%
  );
}
.tianyan-map-placeholder {
  position: absolute;
  z-index: 1;
  inset: 35% 16% auto;
  display: grid;
  justify-items: center;
  gap: 5px;
  color: hsl(var(--muted-foreground));
  pointer-events: none;
}
.tianyan-map-placeholder button {
  pointer-events: auto;
  border: 1px solid hsl(var(--border));
  border-radius: 7px;
  padding: 4px 9px;
  background: hsl(var(--background));
}
:global(.tianyan-map-pin) {
  border: 1px solid #4a8d8c;
  background: #132b38;
  color: #f0fbfe;
  box-shadow: 0 4px 10px #10192375;
  border-radius: 12px;
  padding: 3px 7px;
  white-space: nowrap;
  font-size: 11px;
}
:global(.tianyan-map-pin.selected) {
  border-color: #ff7e92;
  color: #ffe8ec;
}
</style>
