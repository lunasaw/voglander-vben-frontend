<script setup lang="ts">
import type { SampleProtocol } from '#/components/sample-device-history';

import type { AMapSdk, Marker, Point, Surface } from './amap';
import type { MapRow, Pin } from './device-map-model';

import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';

import { Page } from '@vben/common-ui';

import { Button, Modal, Tag } from 'ant-design-vue';

import { requestClient } from '#/api/request';
import SampleDeviceTimeline from '#/components/SampleDeviceTimeline.vue';
import { readSampleHistory } from '#/components/sample-device-history';
import { evidence, time } from '#/views/vision/synthetic/workspace';

import { loadSdk, toMapPoint } from './amap';
import { deviceMapRows, filterMapRows, mapLocation, needsCoordinateNotice, visibleMapList } from './device-map-model';

interface Overview {
  bindings: Record<string, string>;
  devices: Pin[];
  webKey: string;
}
interface Recognition {
  at: number;
  box: number[];
  evidence: string;
  id: number;
  mode: string;
  offset: number;
  role: string;
  source: string;
  verdict: string;
}
type Panel = 'device' | 'devices' | 'events';

const api = '/api/v1/device-map';
const sourceNames: Record<string, string> = { north: '北门', studio: '实验室', south: '南厅' };
const states: Record<string, string> = { failed: '失败', hit: '命中', miss: '未命中', offline: '离线', unavailable: '状态未知' };
const view = ref<HTMLElement>();
const search = ref<HTMLInputElement>();
const panelHeading = ref<HTMLElement>();
const devicesToggle = ref<InstanceType<typeof Button>>();
const eventsToggle = ref<InstanceType<typeof Button>>();
const mapPanel = ref<HTMLElement>();
const meta = ref<Overview>();
const panel = ref<null | Panel>('devices');
const query = ref('');
const mapScope = ref<{ code: string; label: string }>();
const expandedRegions = ref(new Set<string>());
const collapsedSearchRegions = ref(new Set<string>());
const protocolFilter = ref<'all' | SampleProtocol>('all');
const hasLocation = ref(false);
const selected = ref('');
const selectedEvent = ref<Recognition>();
const evidenceUrl = ref('');
const evidenceOpen = ref(false);
const dataError = ref('');
const eventStatus = ref('');
const evidenceStatus = ref('');
const mapError = ref('');
const satellite = ref(false);
const ready = ref(false);
const plottedKeys = ref(new Set<string>());
const events = ref<Recognition[]>([]);
const eventsBusy = ref(false);
const eventsLoaded = ref(false);
const moreEvents = ref(false);
const eventLimit = ref(18);

const rows = computed(() => deviceMapRows(meta.value?.devices));
const shown = computed(() => filterMapRows(rows.value, {
  hasLocation: hasLocation.value,
  protocol: protocolFilter.value,
  query: query.value,
}));
const list = computed(() => visibleMapList(shown.value, expandedRegions.value, query.value.trim() ? collapsedSearchRegions.value : undefined));
function toggleRegion(code: string) {
  const target = query.value.trim() ? collapsedSearchRegions : expandedRegions;
  const next = new Set(target.value);
  if (next.has(code)) next.delete(code);
  else next.add(code);
  target.value = next;
}
watch(query, () => { collapsedSearchRegions.value = new Set(); });
function inMapScope(row: MapRow) {
  const code = mapScope.value?.code;
  if (!code) return true;
  const path = row.pin.regionPath;
  return code === 'unassigned' ? !path?.length : !!path?.some((region) => region.code === code);
}
const mapRows = computed(() => shown.value.filter(inMapScope));
const current = computed(() => rows.value.find((row) => row.key === selected.value));
const currentHistory = computed(() => readSampleHistory(current.value?.pin.startupHistory));
const coordinateNotice = computed(() => needsCoordinateNotice(rows.value));
const availablePositions = computed(() => mapRows.value.filter(({ pin }) => mapLocation(pin) === 'mappable').length);
const plottedCount = computed(() => mapRows.value.filter(({ key }) => plottedKeys.value.has(key)).length);

const legend = computed(() => {
  const counts = { online: 0, offline: 0, unknown: 0 };
  for (const { key, pin } of mapRows.value) {
    if (plottedKeys.value.has(key)) {
      counts[pin.status === 1 ? 'online' : pin.status === 0 ? 'offline' : 'unknown']++;
    }
  }
  return counts;
});
const reportClock = new Intl.DateTimeFormat('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
function reportTime(value: Pin['reportedAt']) {
  if (!value) return '';
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? '' : reportClock.format(parsed);
}

let map: Surface | undefined;
let sdk: AMapSdk | undefined;
let historical: Marker | undefined;
let poll: ReturnType<typeof setInterval>;
let filterTimer: ReturnType<typeof setTimeout> | undefined;
let autoFitPending = true;
let centerPending: string | undefined;
let active = true;
let loadingOverview = false;
let initPending = false;
let placements = 0;
let evidenceVersion = 0;
let eventVersion = 0;
const markers = new Map<string, { label: string; marker: Marker; point: Point; status: number }>();
const conversion = new Map<string, Promise<null | Point>>();

function label(device: Pin) { return device.name?.trim() || device.deviceId; }
function statusText(status: number) {
  return status === 1 ? '在线' : status === 0 ? '离线' : '状态未知';
}
function positionText(row: MapRow) {
  if (plottedKeys.value.has(row.key)) return '已标记';
  const location = mapLocation(row.pin);
  if (location === 'unknown-datum') return '坐标系待确认';
  return location === 'mappable' ? '已有坐标' : '尚无位置上报';
}

function pointFor(pin: Pin) {
  if (!sdk || !pin.raw || mapLocation(pin) !== 'mappable') return Promise.resolve(null);
  const datum = pin.coordinateSystem.toUpperCase();
  const key = `${datum}:${pin.raw.join(',')}`;
  if (conversion.size > 2000) conversion.clear();
  let point = conversion.get(key);
  if (!point) {
    point = toMapPoint(sdk, pin.raw, datum).then((value) => {
      if (!value) conversion.delete(key);
      return value;
    });
    conversion.set(key, point);
  }
  return point;
}
function tag(text: string, kind: 'event' | 'offline' | 'online' | 'unknown', onActivate?: () => void) {
  const el = document.createElement('button');
  el.type = 'button';
  el.className = 'device-map-pin';
  el.dataset.kind = kind;
  if (kind === 'event') el.textContent = text;
  el.title = text;
  el.setAttribute('aria-label', text);
  if (onActivate) {
    el.addEventListener('click', (event) => {
      // Let the SDK handle the same native pointer input; a keyboard-generated
      // click has no pointer coordinates, so activate it here as well.
      if (event.detail === 0) {
        event.stopPropagation();
        onActivate();
      }
    });
  }
  return el;
}
async function place() {
  const request = ++placements;
  const instance = map;
  const markerSdk = sdk;
  if (!instance || !markerSdk || !meta.value?.webKey) return;
  const devices = mapRows.value;
  const present = new Set<string>();
  for (let start = 0; start < devices.length; start += 16) {
    const batch = await Promise.all(devices.slice(start, start + 16).map(async (row) => [row, await pointFor(row.pin)] as const));
    if (!active || instance !== map || request !== placements) return;
    for (const [{ key, pin }, point] of batch) {
      if (!point) continue;
      present.add(key);
      const previous = markers.get(key);
      const title = label(pin);
      if (previous) {
        if (previous.point[0] !== point[0] || previous.point[1] !== point[1]) {
          previous.marker.setPosition(point);
          previous.point = point;
        }
        if (previous.label !== title || previous.status !== pin.status) {
          previous.marker.setContent(tag(title, pin.status === 1 ? 'online' : pin.status === 0 ? 'offline' : 'unknown', () => inspect(key)));
          previous.label = title;
          previous.status = pin.status;
        }
      } else {
        const marker = new markerSdk.Marker({
          anchor: 'center',
          content: tag(title, pin.status === 1 ? 'online' : pin.status === 0 ? 'offline' : 'unknown', () => inspect(key)),
          position: point,
        });
        marker.on('click', () => inspect(key));
        instance.add(marker);
        markers.set(key, { label: title, marker, point, status: pin.status });
      }
    }
  }
  if (!active || instance !== map || request !== placements) return;
  for (const [id, pair] of markers) {
    if (!present.has(id)) {
      instance.remove(pair.marker);
      markers.delete(id);
    }
  }
  plottedKeys.value = present;
  if (centerPending && present.has(centerPending)) {
    const row = devices.find(({ key }) => key === centerPending);
    if (row) center(row);
    centerPending = undefined;
    autoFitPending = false;
  } else if (autoFitPending && present.size) {
    fit();
    autoFitPending = false;
  }
}
function fit() {
  const layers = [...markers.values()].map(({ marker }) => marker);
  if (layers.length) map?.setFitView(layers, false, [48, 48, 48, 48], 17);
}
function zoom(delta: number) {
  if (map) map.setZoom(Math.max(3, Math.min(20, map.getZoom() + delta)));
}
function center(row: MapRow) {
  const marker = markers.get(row.key);
  if (marker && map) map.setZoomAndCenter(Math.max(17, map.getZoom()), marker.point);
}
function setMapScope(code?: string, label?: string) {
  mapScope.value = code && label ? { code, label } : undefined;
  autoFitPending = true;
  centerPending = undefined;
  eventVersion++;
  if (historical) map?.remove(historical);
  historical = undefined;
}
function selectMapRegion(entry: { id: string; label: string; open: boolean }) {
  if (!entry.open) toggleRegion(entry.id);
  setMapScope(entry.id, entry.label);
}
function inspect(key: string) {
  const row = rows.value.find((entry) => entry.key === key);
  if (!row) return;
  selected.value = key;
  if (!inMapScope(row)) {
    setMapScope();
    centerPending = key;
  } else {
    center(row);
  }
  openPanel('device');
}
function openPanel(next: Panel) {
  panel.value = next;
  void nextTick(() => panelHeading.value?.focus({ preventScroll: true }));
}
function closePanel() {
  const trigger = panel.value === 'events' ? eventsToggle : devicesToggle;
  panel.value = null;
  void nextTick(() => trigger.value?.$el?.focus({ preventScroll: true }));
}
function backToDevices() {
  if (current.value) {
    const path = current.value.pin.regionPath;
    const codes = path?.length ? path.map(({ code }) => code) : ['unassigned'];
    expandedRegions.value = new Set([...expandedRegions.value, ...codes]);
    collapsedSearchRegions.value = new Set([...collapsedSearchRegions.value].filter((code) => !codes.includes(code)));
  }
  openPanel('devices');
  void nextTick(() => {
    const buttons = mapPanel.value?.querySelectorAll<HTMLButtonElement>('[data-device-key]');
    [...(buttons ?? [])].find((button) => button.dataset.deviceKey === selected.value)?.focus({ preventScroll: true });
  });
}
function onEscape(event: KeyboardEvent) {
  if (event.defaultPrevented || !panel.value) return;
  if (event.target === search.value && query.value) return;
  event.preventDefault();
  closePanel();
}
function layer() {
  if (!sdk || !map) return;
  satellite.value = !satellite.value;
  map.setLayers(satellite.value ? [new sdk.TileLayer.Satellite(), new sdk.TileLayer.RoadNet()] : [new sdk.TileLayer()]);
}
function clearMap() {
  placements++;
  map?.destroy();
  map = undefined;
  sdk = undefined;
  historical = undefined;
  ready.value = false;
  mapError.value = '';
  satellite.value = false;
  markers.clear();
  conversion.clear();
  plottedKeys.value = new Set();
  autoFitPending = true;
}
async function init() {
  const key = meta.value?.webKey;
  if (!key || !view.value || map || initPending || mapError.value) return;
  initPending = true;
  try {
    const loaded = await loadSdk(key);
    if (!active || !view.value || key !== meta.value?.webKey) return;
    sdk = loaded;
    const instance = new sdk.Map(view.value, { mapStyle: 'amap://styles/normal', resizeEnable: true, viewMode: '2D', zoom: 10 });
    map = instance;
    instance.on('complete', () => { if (map === instance) ready.value = true; });
    if (sdk.Scale) instance.addControl(new sdk.Scale({ position: 'LB' }));
    mapError.value = '';
  } catch {
    if (active) mapError.value = '高德底图未加载，请检查 Key、域名授权和安全代理。';
  } finally {
    initPending = false;
  }
}
async function refresh() {
  if (loadingOverview) return;
  loadingOverview = true;
  try {
    const fresh = await requestClient.get<Overview>(api, { suppressGlobalError: true });
    if (!active) return;
    if (meta.value?.webKey && meta.value.webKey !== fresh.webKey) clearMap();
    meta.value = fresh;
    dataError.value = '';
    await nextTick();
    await init();
    await place();
  } catch {
    if (active) dataError.value = '无法读取设备位置';
  } finally {
    loadingOverview = false;
  }
}
function retryMap() {
  mapError.value = '';
  void refresh();
}
async function refreshEvents(before?: number) {
  if (eventsBusy.value) return;
  eventsBusy.value = true;
  try {
    const result = await requestClient.get<Recognition[]>('/api/v1/synthetic-vision/events', {
      params: before ? { before } : {}, suppressGlobalError: true,
    });
    if (!active) return;
    events.value = before ? [...events.value, ...result] : result;
    moreEvents.value = result.length >= 100;
    if (!before) eventLimit.value = 18;
    eventsLoaded.value = true;
    eventStatus.value = '';
  } catch {
    if (active) eventStatus.value = '识别事件暂不可用，设备地图仍可独立查看。';
  } finally {
    eventsBusy.value = false;
  }
}
function openEvents() {
  if (panel.value === 'events') {
    closePanel();
    return;
  }
  openPanel('events');
  if (!eventsLoaded.value) void refreshEvents();
}
function showEarlierEvents() {
  if (eventLimit.value >= events.value.length && moreEvents.value) {
    void refreshEvents(events.value.at(-1)?.id);
  }
  eventLimit.value += 18;
}
async function locateEvent(event: Recognition) {
  const token = ++eventVersion;
  selectedEvent.value = event;
  if (historical) map?.remove(historical);
  historical = undefined;
  if (!meta.value?.bindings[event.source]) {
    eventStatus.value = '该事件未绑定设备，不能在地图上标点。';
    return;
  }
  if (!map || !sdk) {
    eventStatus.value = '底图未就绪，仍可打开已授权的事件证据。';
    return;
  }
  try {
    const row = await requestClient.get<null | Pin>(`${api}/position-at`, {
      params: { millis: Math.floor(event.at * 1000), source: event.source }, suppressGlobalError: true,
    });
    const point = row && await pointFor(row);
    if (token !== eventVersion || !active) return;
    if (!point || !map || !sdk) {
      eventStatus.value = '未找到该时刻可用的设备位置，不会用当前坐标代替。';
      return;
    }
    eventStatus.value = '';
    historical = new sdk.Marker({
      anchor: 'bottom-center',
      content: tag(`${sourceNames[event.source] ?? event.source} · ${states[event.verdict] ?? event.verdict}`, 'event', () => void openEvidence(event)),
      position: point,
      zIndex: 2000,
    });
    historical.on('click', () => void openEvidence(event));
    map.add(historical);
    map.setZoomAndCenter(Math.max(map.getZoom(), 17), point);
  } catch {
    if (token === eventVersion) eventStatus.value = '事件历史坐标读取失败';
  }
}
function closeEvidence() {
  evidenceVersion++;
  evidenceOpen.value = false;
  if (evidenceUrl.value) URL.revokeObjectURL(evidenceUrl.value);
  evidenceUrl.value = '';
  evidenceStatus.value = '';
}
async function openEvidence(event: Recognition) {
  closeEvidence();
  selectedEvent.value = event;
  if (!event.evidence) return;
  evidenceOpen.value = true;
  const token = evidenceVersion;
  try {
    const url = await evidence(event.evidence);
    if (token === evidenceVersion) evidenceUrl.value = url;
    else URL.revokeObjectURL(url);
  } catch {
    if (token === evidenceVersion) evidenceStatus.value = '证据已经过期或不可用';
  }
}
function seek(event: Event) {
  const video = event.currentTarget as HTMLVideoElement;
  if (selectedEvent.value) video.currentTime = Math.min(selectedEvent.value.offset, video.duration);
}
watch([query, protocolFilter, hasLocation, mapScope], () => {
  if (filterTimer) clearTimeout(filterTimer);
  filterTimer = setTimeout(() => void place(), 120);
});
onMounted(() => {
  void refresh();
  poll = setInterval(() => void refresh(), 5000);
});
onBeforeUnmount(() => {
  active = false;
  eventVersion++;
  clearInterval(poll);
  clearTimeout(filterTimer);
  clearMap();
  closeEvidence();
});
</script>

<template>
  <Page auto-content-height>
    <section class="map-workspace" aria-label="设备地图工作区" @keydown.esc="onEscape">
      <header class="map-toolbar">
        <div class="map-views" role="group" aria-label="地图视图">
          <Button
            ref="devicesToggle" size="small" aria-controls="device-map-panel"
            :aria-expanded="panel === 'devices' || panel === 'device'"
            @click="panel === 'devices' ? closePanel() : openPanel('devices')"
          >设备 {{ shown.length }}</Button>
          <Button ref="eventsToggle" size="small" aria-controls="device-map-panel" :aria-expanded="panel === 'events'" @click="openEvents">
            识别事件
          </Button>
        </div>
        <div class="map-filters">
          <label class="map-search">
            <span class="sr-only">搜索设备名称、编号或行政区域</span>
            <input ref="search" v-model="query" type="search" placeholder="搜索设备名称或编号" />
          </label>
          <label class="map-select">
            <span class="sr-only">协议筛选</span>
            <select v-model="protocolFilter">
              <option value="all">全部协议</option>
              <option value="GB28181">GB28181</option>
              <option value="ONVIF">ONVIF</option>
            </select>
          </label>
          <label class="map-toggle">
            <input v-model="hasLocation" type="checkbox" />
            仅可定位
          </label>
        </div>
      </header>
      <div class="map-state-line" aria-live="polite">
        <span v-if="dataError" class="map-warning">{{ dataError }}</span>
        <span v-else-if="!meta">正在读取设备位置…</span>
        <span v-else>{{ ready ? `已标记 ${plottedCount}` : `可定位 ${availablePositions}` }} / {{ mapRows.length }} 台</span>
        <span v-if="mapScope" class="map-active-scope">
          <span>地图范围：{{ mapScope.label }}</span>
          <button type="button" @click="setMapScope()">显示全部</button>
        </span>
        <span v-if="coordinateNotice" class="map-warning">部分位置坐标系待确认，暂不标记。</span>
      </div>
      <div class="map-body" :class="{ 'map-has-panel': !!panel }">
        <aside v-show="panel" id="device-map-panel" ref="mapPanel" class="map-panel" aria-labelledby="device-map-panel-title">
          <header class="map-panel-header">
            <h2 id="device-map-panel-title" ref="panelHeading" tabindex="-1">
              {{ panel === 'device' ? '设备详情' : panel === 'events' ? '识别事件' : '行政区域' }}
            </h2>
            <Button v-if="panel === 'device'" size="small" @click="backToDevices">返回列表</Button>
            <Button size="small" aria-label="收起侧栏" @click="closePanel">收起</Button>
          </header>
          <section v-if="panel === 'devices'" class="map-panel-scroll" aria-label="设备列表">
            <p v-if="!shown.length" class="map-note">{{ rows.length ? '没有符合筛选条件的设备。' : '暂无设备。' }}</p>
            <ul v-else class="map-device-list">
              <li v-for="entry in list" :key="entry.id" :class="'map-entry-' + entry.kind">
                <div
                  v-if="entry.kind === 'region'" class="map-region-row"
                  :style="{ paddingInlineStart: (entry.depth * .85 + .2) + 'rem' }"
                >
                  <button type="button" class="map-region-disclosure" :data-region="entry.id"
                    :aria-expanded="entry.open" :aria-label="(entry.open ? '收起' : '展开') + entry.label"
                    @click="toggleRegion(entry.id)"
                  >
                    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true">
                      <path d="m6 4 4 4-4 4" stroke-linecap="round" stroke-linejoin="round" />
                    </svg>
                  </button>
                  <button type="button" class="map-region-focus" :data-map-region="entry.id"
                    :aria-pressed="mapScope?.code === entry.id" @click="selectMapRegion(entry)"
                  >
                    <span>{{ entry.label }}</span>
                    <small aria-label="设备数量">{{ entry.count }}</small>
                  </button>
                </div>
                <template v-else>
                  <div :style="{ paddingInlineStart: (entry.depth * .65) + 'rem' }">
                <button
                  type="button" class="map-row" :data-device="entry.row.pin.deviceId" :data-device-key="entry.row.key"
                  :aria-pressed="selected === entry.row.key" @click="inspect(entry.row.key)"
                >
                  <span class="map-device-glyph" :data-status="entry.row.pin.status" aria-hidden="true">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
                      <rect x="3.5" y="6.5" width="11.5" height="10" rx="2" />
                      <path d="m15 10 5.5-3v9l-5.5-3" />
                    </svg>
                  </span>
                  <span class="map-row-primary">
                    <strong>{{ label(entry.row.pin) }}</strong>
                    <small>{{ entry.row.protocol }} · {{ positionText(entry.row) }}</small>
                  </span>
                  <span class="map-row-status">
                    <span class="map-status" :data-status="entry.row.pin.status">
                      <i class="map-status-dot" :data-state="entry.row.pin.status === 1 ? 'online' : entry.row.pin.status === 0 ? 'offline' : 'unknown'"></i>{{ statusText(entry.row.pin.status) }}
                    </span>
                    <small v-if="reportTime(entry.row.pin.reportedAt)" :title="entry.row.pin.reportedAt ?? undefined">{{ reportTime(entry.row.pin.reportedAt) }}</small>
                  </span>
                </button>
                  </div>
                </template>
              </li>
            </ul>
          </section>
          <section v-else-if="panel === 'device'" class="map-panel-scroll map-detail">
            <template v-if="current">
              <h3>{{ label(current.pin) }}</h3>
              <div class="map-detail-tags">
                <Tag>{{ current.protocol }}</Tag>
                <Tag>{{ statusText(current.pin.status) }}</Tag>
              </div>
              <dl>
                <dt>设备编号</dt><dd>{{ current.pin.onvifId ?? current.pin.deviceId }}</dd>
                <dt>行政区域</dt><dd>{{ current.pin.regionPath?.map(({ label }) => label).join(' / ') || '未分配区域' }}</dd>
                <dt>位置</dt><dd>{{ positionText(current) }}</dd>
                <template v-if="mapLocation(current.pin) === 'mappable'">
                  <dt>经纬度</dt><dd>{{ current.pin.raw?.join(', ') }} · {{ current.pin.coordinateSystem }}</dd>
                </template>
                <dt>上报时间</dt><dd>{{ current.pin.reportedAt ?? '—' }}</dd>
              </dl>
              <Button v-if="plottedKeys.has(current.key)" size="small" @click="center(current)">在地图上定位</Button>
              <p v-else-if="mapLocation(current.pin) === 'unknown-datum'" class="map-note">坐标系待确认，暂不绘制这个位置。</p>
              <p v-else-if="mapLocation(current.pin) === 'mappable' && !ready" class="map-note">已有坐标，底图就绪后可定位。</p>
              <SampleDeviceTimeline v-if="current.pin.startupExample" startup :history="currentHistory" />
            </template>
            <p v-else class="map-note">此设备已不在当前设备清单中。</p>
          </section>
          <section v-else-if="panel === 'events'" class="map-panel-scroll map-events" aria-label="识别事件列表">
            <Button size="small" :loading="eventsBusy" @click="refreshEvents()">刷新事件</Button>
            <p v-if="eventStatus" class="map-note" role="status">{{ eventStatus }}</p>
            <p v-else-if="!events.length && !eventsBusy" class="map-note">暂无识别事件。</p>
            <ul v-else class="map-device-list">
              <li v-for="event in events.slice(0, eventLimit)" :key="event.id" class="map-event-item">
                <button type="button" class="map-row" :aria-pressed="selectedEvent?.id === event.id" @click="locateEvent(event)">
                  <span class="map-row-primary">
                    <strong>{{ sourceNames[event.source] ?? event.source }} · {{ event.role }}</strong>
                    <small>{{ time(event.at) }} · {{ event.mode === 'online' ? '在线' : '归档' }}</small>
                  </span>
                  <span>{{ states[event.verdict] ?? event.verdict }}</span>
                </button>
                <Button v-if="event.evidence" size="small" @click="openEvidence(event)">证据</Button>
              </li>
            </ul>
            <Button v-if="eventLimit < events.length || moreEvents" size="small" :loading="eventsBusy" @click="showEarlierEvents">查看更早</Button>
          </section>
        </aside>
        <div class="map-surface">
          <div v-show="meta?.webKey && !mapError" ref="view" class="map-canvas" aria-label="高德设备底图"></div>
          <div v-if="!ready" class="map-empty">
            <strong>{{ mapError ? '底图暂不可用' : dataError && !meta ? '设备位置暂不可用' : !meta ? '正在读取设备' : !meta.webKey ? '高德底图待配置' : '正在加载高德底图' }}</strong>
            <p v-if="mapError">{{ mapError }}</p>
            <p v-else-if="meta && !meta.webKey">还未配置高德 Web JS Key。仍可搜索设备、查看已有位置和历史。</p>
            <Button v-if="mapError || dataError" size="small" @click="retryMap">重试</Button>
          </div>
          <div v-if="ready" class="map-controls" role="group" aria-label="底图控制">
            <Button :aria-pressed="satellite" @click="layer">{{ satellite ? '卫星底图' : '标准底图' }}</Button>
            <div class="map-zoom" role="group" aria-label="地图缩放">
              <Button aria-label="放大地图" @click="zoom(1)">＋</Button>
              <Button aria-label="缩小地图" @click="zoom(-1)">−</Button>
            </div>
            <Button :disabled="!plottedCount" @click="fit">适配机位</Button>
          </div>
          <ul v-if="ready && plottedCount" class="map-legend" aria-label="当前地图机位状态">
            <li><i class="map-status-dot" data-state="online"></i>在线 {{ legend.online }}</li>
            <li><i class="map-status-dot" data-state="offline"></i>离线 {{ legend.offline }}</li>
            <li v-if="legend.unknown"><i class="map-status-dot" data-state="unknown"></i>未知 {{ legend.unknown }}</li>
          </ul>
        </div>
      </div>
    </section>
    <Modal :open="evidenceOpen" title="识别证据" :footer="null" @cancel="closeEvidence">
      <div v-if="evidenceUrl && selectedEvent?.evidence.endsWith('.jpg')" class="geo-evidence">
        <img :src="evidenceUrl" alt="对应时间的原始抓拍" />
        <span v-if="selectedEvent.box.length === 4" class="geo-box" :style="{
          left: `${selectedEvent.box[0]! * 100}%`, top: `${selectedEvent.box[1]! * 100}%`,
          width: `${(selectedEvent.box[2]! - selectedEvent.box[0]!) * 100}%`,
          height: `${(selectedEvent.box[3]! - selectedEvent.box[1]!) * 100}%`,
        }"></span>
      </div>
      <video v-else-if="evidenceUrl" class="geo-video" :src="evidenceUrl" controls playsinline @loadedmetadata="seek"></video>
      <p v-else>{{ evidenceStatus || '加载证据…' }}</p>
    </Modal>
  </Page>
</template>

<style>
.device-map-pin{display:grid;place-items:center;width:34px;height:34px;border:2px solid #fff;border-radius:50%;background:#68727e;color:#fff;box-shadow:0 2px 7px #0004;cursor:pointer}
.device-map-pin:not([data-kind='event'])::before{content:'';width:16px;height:12px;background:currentColor;clip-path:polygon(0 8%,64% 8%,64% 31%,100% 9%,100% 91%,64% 69%,64% 92%,0 92%)}
.device-map-pin[data-kind='online']{background:#087f5b}
.device-map-pin[data-kind='unknown']{background:#9a6107}
.device-map-pin[data-kind='event']{display:block;width:auto;height:auto;max-width:190px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;border-radius:100px;padding:4px 9px;background:hsl(var(--destructive))}
.device-map-pin:focus-visible{outline:2px solid hsl(var(--ring));outline-offset:2px}
</style>
<style scoped>
.map-workspace{display:flex;flex-direction:column;gap:.7rem;min-height:510px;height:100%;container-type:inline-size}
.map-toolbar,.map-filters,.map-views{display:flex;align-items:center;flex-wrap:wrap;gap:.45rem}
.map-toolbar{display:grid;grid-template-columns:minmax(0,1fr) auto;min-height:3rem;border-bottom:1px solid hsl(var(--border));padding-bottom:.65rem}
.map-views :deep(button){border-color:transparent;background:transparent;box-shadow:none;font-weight:600;height:2.15rem;padding-inline:.75rem}
.map-views :deep(button[aria-expanded='true']){background:hsl(var(--accent));color:hsl(var(--foreground))}
.map-search{width:clamp(12rem, 21cqw, 17rem)}
.map-search input,.map-select select{height:2.1rem;max-width:100%;border:1px solid hsl(var(--border));border-radius:.5rem;background:hsl(var(--card));color:inherit;padding:0 .7rem;font-size:.85rem}
.map-search input{width:100%}.map-toggle{display:flex;align-items:center;white-space:nowrap;gap:.35rem;font-size:.8rem;padding:0 .35rem;height:2.1rem}
.map-state-line{display:flex;flex-wrap:wrap;gap:.65rem;color:hsl(var(--muted-foreground));font-size:.75rem}
.map-warning{color:hsl(var(--foreground))}
.map-body{display:grid;grid-template-columns:minmax(0,1fr);gap:1rem;flex:1;min-height:420px}
.map-has-panel{grid-template-columns:clamp(248px, 27cqw, 310px) minmax(0, 1fr)}
.map-surface,.map-panel{min-width:0;overflow:hidden}
.map-surface{position:relative;min-height:420px;border:1px solid hsl(var(--border));border-radius:.8rem;background:hsl(var(--muted))}
.map-canvas{position:absolute;inset:0}
.map-controls{display:grid;gap:.4rem;position:absolute;top:.75rem;right:.75rem;justify-items:end}
.map-controls :deep(button){height:2rem;background:hsl(var(--card));box-shadow:0 1px 4px #0002}
.map-zoom{display:grid;justify-items:stretch;width:2.25rem}
.map-zoom :deep(button:first-child){border-radius:.4rem .4rem 0 0}
.map-zoom :deep(button:last-child){border-radius:0 0 .4rem .4rem;margin-top:-1px}
.map-legend{position:absolute;bottom:1.35rem;right:.75rem;margin:0;padding:.55rem .7rem;list-style:none;display:grid;gap:.35rem;background:hsl(var(--card));border:1px solid hsl(var(--border));border-radius:.6rem;box-shadow:0 1px 4px #0002;font-size:.74rem}
.map-legend li,.map-status{display:flex;gap:.35rem;align-items:center;white-space:nowrap}
.map-status-dot{display:inline-block;width:.45rem;height:.45rem;border-radius:50%;background:#68727e;flex:none}
.map-status-dot[data-state='online']{background:#087f5b}
.map-status-dot[data-state='unknown']{background:#a66a0a}
.map-empty{display:grid;place-content:center;justify-items:center;gap:.45rem;position:absolute;inset:0;padding:1.25rem;text-align:center;color:hsl(var(--foreground));background:hsl(var(--muted));pointer-events:none}
.map-empty :deep(button){pointer-events:auto}.map-empty p{color:hsl(var(--muted-foreground));font-size:.875rem}
.map-panel{display:flex;min-height:0;flex-direction:column;align-self:stretch;position:relative}
.map-panel-header{display:flex;align-items:center;gap:.35rem;padding:.35rem .2rem .55rem}
.map-panel-header h2{flex:1;font-size:1rem;font-weight:650;margin:0}
.map-panel-scroll{max-height:100%;min-height:0;overflow:auto;scrollbar-width:thin}
.map-device-list{margin:0;padding:0 .15rem;list-style:none}
.map-device-list li+li{border-top:1px solid hsl(var(--border))}
.map-region-row{display:flex;gap:.25rem;align-items:center;width:100%;min-height:2.45rem;padding-inline-end:.35rem}
.map-region-disclosure,.map-region-focus{display:flex;align-items:center;min-height:2.2rem;border-radius:.38rem;text-align:left}
.map-region-disclosure{width:1.5rem;justify-content:center;flex:none}
.map-region-focus{flex:1;min-width:0;gap:.5rem;padding-inline:.32rem;font-weight:600;font-size:.84rem}
.map-region-focus span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.map-region-disclosure svg{width:.95rem;height:.95rem;flex:none;color:hsl(var(--muted-foreground))}
.map-region-disclosure[aria-expanded='true'] svg{transform:rotate(90deg)}
.map-region-focus small{margin-inline-start:auto;border-radius:99px;padding:.08rem .4rem;background:hsl(var(--muted));color:hsl(var(--muted-foreground));font-size:.7rem}
.map-region-disclosure:hover,.map-region-focus:hover,.map-region-focus[aria-pressed='true']{background:hsl(var(--accent))}
.map-region-focus[aria-pressed='true']{color:hsl(var(--foreground))}
.map-region-disclosure:focus-visible,.map-region-focus:focus-visible,.map-active-scope button:focus-visible{outline:2px solid hsl(var(--ring));outline-offset:-2px}
.map-active-scope{display:inline-flex;gap:.4rem;align-items:center;color:hsl(var(--foreground))}
.map-active-scope button{color:hsl(var(--primary));text-decoration:underline;text-underline-offset:.15rem}
.map-entry-device .map-row{min-height:3.55rem}
.map-row{display:flex;align-items:center;gap:.65rem;width:100%;min-height:4rem;border-radius:.45rem;padding:.55rem .4rem;text-align:left;font-size:.85rem}
.map-device-glyph{flex:none;display:grid;place-items:center;width:2rem;height:2rem;color:hsl(var(--muted-foreground));border:1px solid hsl(var(--border));border-radius:50%}
.map-device-glyph svg{width:1.05rem;height:1.05rem}
.map-device-glyph[data-status='1']{color:hsl(var(--success))}
.map-row-primary{flex:1;min-width:0}.map-row-primary strong,.map-row-primary small{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.map-row-primary small{margin-top:.2rem}
.map-row-status{display:grid;justify-items:end;gap:.2rem}
.map-row-primary small,.map-row-status small,.map-note,.map-status{color:hsl(var(--muted-foreground));font-size:.74rem}
.map-row:hover,.map-row[aria-pressed='true']{background:hsl(var(--accent))}
.map-row:active{background:hsl(var(--muted))}
.map-row:focus-visible,.map-search input:focus-visible,.map-select select:focus-visible,.map-toggle input:focus-visible,.map-panel-header h2:focus-visible{outline:2px solid hsl(var(--ring));outline-offset:-2px}
.map-status[data-status='1']{color:hsl(var(--foreground))}
.map-detail,.map-events{padding:.75rem;display:flex;flex-direction:column;gap:.75rem}
.map-detail h3{font-weight:650;overflow-wrap:anywhere}.map-detail-tags{display:flex;align-items:center;gap:.25rem}
.map-detail dl{display:grid;grid-template-columns:auto 1fr;gap:.5rem .75rem;font-size:.8rem}.map-detail dt{color:hsl(var(--muted-foreground))}.map-detail dd{margin:0;overflow-wrap:anywhere}
.map-event-item{display:flex;align-items:center;gap:.3rem}
.geo-evidence{position:relative}.geo-evidence img,.geo-video{display:block;width:100%;border-radius:7px}.geo-box{position:absolute;border:2px solid hsl(var(--destructive))}
@container (max-width: 710px){
  .map-has-panel{grid-template-columns:minmax(0,1fr)}
  .map-surface{min-height:340px}
  .map-panel-scroll{max-height:13rem}
  .map-toolbar{grid-template-columns:minmax(0,1fr)}
  .map-search{flex:1;min-width:11rem}
}
</style>
