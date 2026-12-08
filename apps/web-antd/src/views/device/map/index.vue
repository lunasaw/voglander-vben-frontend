<script setup lang="ts">
import type { SampleDeviceDetails } from '#/components/sample-device-history';

import type { AMapSdk, Marker, Point, Surface } from './amap';
import type { Pin, SamplePin } from './device-map-model';

import { computed, onBeforeUnmount, onMounted, ref } from 'vue';

import { Page } from '@vben/common-ui';

import { Alert, Button, Card, Empty, Modal, Space, Tag } from 'ant-design-vue';

import { requestClient } from '#/api/request';
import SampleDeviceHistory from '#/components/SampleDeviceHistory.vue';
import { readSampleHistory } from '#/components/sample-device-history';
import { evidence, time } from '#/views/vision/synthetic/workspace';

import { loadSdk, toMapPoint } from './amap';

import { assembleMapRows, needsCoordinateNotice } from './device-map-model';

interface Overview {
  bindings: Record<string, string>;
  coordinateSystem: string;
  devices: Pin[];
  sampleDevices?: SamplePin[];
  webKey: string;
}
interface Recognition {
  at: number; box: number[]; evidence: string; id: number; job: string; mode: string; model: string;
  offset: number; role: string; score?: number; source: string; verdict: string;
}
const api = '/api/v1/device-map';
const sourceNames: Record<string, string> = { north: '北门', studio: '实验室', south: '南厅' };
const states: Record<string, string> = { failed: '失败', hit: '命中', miss: '未命中', offline: '离线', unavailable: '状态未知' };
const view = ref<HTMLElement>();
const meta = ref<Overview>();
const eventList = ref<Recognition[]>([]);
const selected = ref('');
const selectedSample = ref<null | SampleDeviceDetails>(null);
const selectedEvent = ref<Recognition>();
const evidenceUrl = ref('');
const modal = ref(false);
const failed = ref('');
const eventStatus = ref('');
const mapState = ref('');
const mapped = ref(0);
const mappedSamples = ref(0);
const satellite = ref(false);
const ready = ref(false);
const rows = computed(() => assembleMapRows(meta.value?.devices, meta.value?.sampleDevices));
const liveRows = computed(() => rows.value.filter((row) => !row.protocol));
const sampleRows = computed(() => rows.value.filter((row) => row.protocol));
const activePin = computed(() => liveRows.value.find((row) => row.key === selected.value)?.pin);
const coordinateNotice = computed(() => needsCoordinateNotice(liveRows.value));
let map: Surface | undefined;
let sdk: AMapSdk | undefined;
let historical: Marker | undefined;
let poll: ReturnType<typeof setInterval>;
let loaded = false;
let active = true;
let busy = false;
let evidenceVersion = 0;
let eventVersion = 0;
const markers = new Map<string, { marker: Marker; point: Point }>();
const conversion = new Map<string, Promise<null | Point>>();

function pointFor(d: Pin) {
  if (!sdk || !d.raw) return Promise.resolve(null);
  const datum = d.coordinateSystem?.toUpperCase() ?? 'UNKNOWN';
  const k = datum + ':' + d.raw.join(',');
  if (conversion.size > 2000) conversion.clear();
  let p = conversion.get(k);
  if (!p) {
    p = toMapPoint(sdk, d.raw, datum).then((value) => {
      if (!value) conversion.delete(k);
      return value;
    });
    conversion.set(k, p);
  }
  return p;
}
function label(device: Pin) { return device.name?.trim() || device.deviceId; }
function tag(text: string, hit: boolean, online: boolean, sample = false) {
  const el = document.createElement('span');
  el.className = sample ? 'gv-map-pin gv-map-sample' : hit ? 'gv-map-pin gv-map-hit' : online ? 'gv-map-pin' : 'gv-map-pin gv-map-offline';
  el.textContent = text;
  return el;
}
async function place() {
  if (!map || !sdk || !meta.value) return;
  const present = new Set<string>();
  const devices = rows.value;
  // Bounded conversion concurrency; existing canonical coordinates are cached per original tuple.
  for (let start = 0; start < devices.length; start += 16) {
    const batch = await Promise.all(devices.slice(start,start+16).map(async (row) => [row, await pointFor(row.pin)] as const));
    if (!map || !sdk || !active) return;
    for (const [{ key, pin, protocol }, point] of batch) {
      if (!point) continue;
      present.add(key);
      const previous = markers.get(key);
      const text = protocol ? `示例 · ${protocol} · ${label(pin)}` : label(pin);
      const createTag = () => tag(text, false, pin.status !== 0, !!protocol);
      if (previous) {
        if (previous.point[0] !== point[0] || previous.point[1] !== point[1]) {
          previous.marker.setPosition(point);
          previous.point = point;
        }
        previous.marker.setContent(createTag());
      } else {
        const marker = new sdk.Marker({ position: point, anchor: 'bottom-center', content: createTag() });
        marker.on('click', () => locate(key));
        map.add(marker);
        markers.set(key,{ marker, point });
      }
    }
  }
  for (const [id, pair] of markers) {
    if (!present.has(id)) {
      map.remove(pair.marker);
      markers.delete(id);
    }
  }
  mappedSamples.value = sampleRows.value.filter((row) => present.has(row.key)).length;
  mapped.value = markers.size - mappedSamples.value;
  if (!loaded && markers.size) {
    fit();
    loaded = true;
  }
}
function fit() {
  const layers = [...markers.values()].map((x) => x.marker);
  if (historical) layers.push(historical);
  if (layers.length) map?.setFitView(layers, false, [68,75,75,75], 17);
}
function zoom(delta: number) {
  if (map) map.setZoom(Math.max(3, Math.min(20, map.getZoom()+delta)));
}
function locate(id: string) {
  selected.value = id;
  const marker = markers.get(id);
  if (marker && map) map.setZoomAndCenter(Math.max(17,map.getZoom()),marker.point);
  const row = rows.value.find((item) => item.key === id);
  if (row?.protocol) {
    selectedSample.value = {
      deviceId: row.pin.deviceId,
      history: readSampleHistory(row.pin.history),
      name: label(row.pin),
      protocol: row.protocol,
    };
  }
}
function layer() {
  if (!sdk || !map) return;
  satellite.value = !satellite.value;
  map.setLayers(satellite.value ? [new sdk.TileLayer.Satellite(), new sdk.TileLayer.RoadNet()] : [new sdk.TileLayer()]);
}
async function init() {
  if (!meta.value?.webKey || !view.value || map) return;
  try {
    sdk = await loadSdk(meta.value.webKey);
    if (!active || !view.value) return;
    map = new sdk.Map(view.value, { zoom: 10, viewMode: '2D', mapStyle: 'amap://styles/darkblue', resizeEnable: true });
    map.on('complete', () => { ready.value = true; });
    if (sdk.Scale) map.addControl(new sdk.Scale({ position: 'LB' }));
  } catch {
    mapState.value = '高德地图未加载成功，请检查 Key、域名授权和安全代理配置。';
  }
}
async function refresh() {
  if (busy) return;
  busy = true;
  try {
    meta.value = await requestClient.get<Overview>(api, { suppressGlobalError: true });
    failed.value = '';
    await init();
    await place();
  } catch {
    failed.value = '无法读取设备位置';
  } finally {
    busy = false;
  }
}
async function events(before?: number) {
  try {
    const rows = await requestClient.get<Recognition[]>('/api/v1/synthetic-vision/events', {
      params: before ? { before } : {}, suppressGlobalError: true,
    });
    eventList.value = before ? [...eventList.value,...rows] : rows;
    eventStatus.value = '';
  } catch {
    eventStatus.value = '识别插件未启用或事件暂不可用，设备地图仍可独立查看。';
  }
}
async function locateEvent(e: Recognition) {
  const token = ++eventVersion;
  selectedEvent.value = e;
  if (historical) map?.remove(historical);
  historical = undefined;
  try {
    if (!meta.value?.bindings[e.source]) {
      eventStatus.value = '该事件机位未绑定国标设备，不能在地图上标点。';
      return;
    }
    const row = await requestClient.get<null|Pin>(`${api}/position-at`, {
      params: { source: e.source, millis: Math.floor(e.at * 1000) }, suppressGlobalError: true,
    });
    const point = row && await pointFor(row);
    if (token !== eventVersion || !active) return;
    if (!row || !point || !map || !sdk) {
      eventStatus.value = '未找到该时刻可用于定位的设备上报；不会用当前坐标替代历史坐标。';
      return;
    }
    eventStatus.value = '';
    const hit = e.verdict === 'hit';
    historical = new sdk.Marker({ position: point, anchor: 'bottom-center', zIndex: 2000,
      content: tag(`${sourceNames[e.source] ?? e.source} · ${states[e.verdict] ?? e.verdict}`, hit, true) });
    historical.on('click', () => void openEvidence(e));
    map.add(historical);
    map.setZoomAndCenter(Math.max(map.getZoom(),17),point);
  } catch {
    if (token === eventVersion) eventStatus.value = '事件历史坐标读取失败';
  }
}
function close() {
  evidenceVersion++;
  modal.value = false;
  if (evidenceUrl.value) URL.revokeObjectURL(evidenceUrl.value);
  evidenceUrl.value = '';
}
async function openEvidence(e: Recognition) {
  close();
  selectedEvent.value = e;
  if (!e.evidence) return;
  modal.value = true;
  const token = evidenceVersion;
  try {
    const url = await evidence(e.evidence);
    if (token === evidenceVersion) evidenceUrl.value = url;
    else URL.revokeObjectURL(url);
  } catch {
    if (token === evidenceVersion) eventStatus.value = '证据已经过期或不可用';
  }
}
function seek(ev: Event) {
  const v = ev.currentTarget as HTMLVideoElement;
  if (selectedEvent.value) v.currentTime = Math.min(selectedEvent.value.offset, v.duration);
}
onMounted(() => {
  void refresh();
  void events();
  poll = setInterval(() => { void refresh(); }, 5000);
});
onBeforeUnmount(() => {
  active = false;
  eventVersion++;
  clearInterval(poll);
  map?.destroy();
  map = undefined;
  close();
});
</script>

<template>
  <Page title="设备地图" description="高德底图 · 设备位置 · 识别证据事件">
    <div class="geo-layout">
      <Alert v-if="failed" type="error" :message="failed" show-icon />
      <Alert v-else-if="meta && !meta.webKey" type="info" message="尚未配置高德 Web JS Key，设备位置与事件列表仍可查看。" show-icon />
      <Alert v-else-if="mapState" type="error" :message="mapState" show-icon />
      <Card title="机位地图">
        <template #extra>
          <Space wrap>
            <Tag color="blue">真实机位 {{ mapped }} / {{ liveRows.length }}</Tag>
            <Tag v-if="sampleRows.length" color="purple">示例机位 {{ mappedSamples }} / {{ sampleRows.length }}</Tag>
          </Space>
        </template>
        <Space wrap class="toolbar">
          <Button :disabled="!ready" @click="zoom(1)" aria-label="放大地图">＋</Button>
          <Button :disabled="!ready" @click="zoom(-1)" aria-label="缩小地图">−</Button>
          <Button :disabled="!ready" @click="fit">查看全部机位</Button>
          <Button :disabled="!ready" @click="layer">{{ satellite ? '矢量底图' : '卫星底图' }}</Button>
          <Tag v-if="liveRows.length">真实设备坐标系：{{ meta?.coordinateSystem === 'UNKNOWN' ? '待确认' : meta?.coordinateSystem }}</Tag>
        </Space>
        <Alert v-if="coordinateNotice" class="geo-coordinate-notice" type="warning" show-icon
          message="有真实设备上报了位置，但坐标系未确认，暂不标记这些机位。示例机位不受影响。" />
        <div v-show="meta?.webKey" ref="view" class="geo-map" aria-label="高德设备地图"></div>
        <Empty v-if="meta && !meta.webKey" description="接入团队的高德 JSAPI Key 后显示底图" />
      </Card>
      <div class="geo-panes">
        <Card title="设备位置">
          <section v-if="sampleRows.length" class="geo-section" aria-label="示例设备">
            <h3>示例设备 <Tag color="purple">只读</Tag></h3>
            <p class="geo-note">内置模拟机位，不代表真实设备或在线状态。点击可查看示例历史。</p>
            <button v-for="{ key, pin, protocol } in sampleRows" :key="key" type="button" class="geo-row"
              :class="{ 'geo-active': selected === key }" aria-haspopup="dialog" :data-sample-device="pin.deviceId" @click="locate(key)">
              <span><strong>{{ label(pin) }}</strong><small>{{ pin.raw?.join(', ') }}</small></span>
              <span><Tag>{{ protocol }}</Tag><Tag color="purple">模拟离线</Tag></span>
            </button>
          </section>
          <section class="geo-section" aria-label="真实国标设备">
            <h3>真实国标设备</h3>
            <Empty v-if="!liveRows.length" description="暂无国标设备" />
            <button v-for="{ key, pin } in liveRows" :key="key" type="button" class="geo-row"
              :class="{ 'geo-active': selected === key }" :aria-pressed="selected === key" :data-device="pin.deviceId" @click="locate(key)">
              <span><strong>{{ label(pin) }}</strong><small>{{ pin.deviceId }} · {{ pin.reportedAt ?? '未上报位置' }}</small></span>
              <small>{{ pin.raw?.join(', ') ?? '无可用坐标' }}</small>
            </button>
          </section>
          <Alert v-if="activePin && !ready" type="info" :message="`已选择 ${label(activePin)}，底图未就绪`" />
        </Card>
        <Card title="识别事件">
          <template #extra><Button @click="events()">刷新</Button></template>
          <p v-if="eventStatus" class="geo-note">{{ eventStatus }}</p>
          <Empty v-if="!eventList.length" description="暂无识别事件" />
          <div v-for="row in eventList" :key="row.id" class="geo-row" :class="{ 'geo-active': selectedEvent?.id === row.id }">
            <button type="button" class="event-link" @click="locateEvent(row)">
              <strong>{{ sourceNames[row.source] ?? row.source }} · {{ row.role }}</strong>
              <small>{{ time(row.at) }} · {{ row.mode === 'online' ? '在线' : '归档' }} · {{ meta?.bindings[row.source] ?? '未绑定设备' }}</small>
            </button>
            <Tag :color="row.verdict === 'hit' ? 'red' : row.verdict === 'failed' ? 'orange' : 'default'">{{ states[row.verdict] ?? row.verdict }}</Tag>
            <Button size="small" :disabled="!row.evidence" @click="openEvidence(row)">证据</Button>
          </div>
          <Button v-if="eventList.length >= 100" @click="events(eventList.at(-1)?.id)">查看更早</Button>
        </Card>
      </div>
    </div>
    <SampleDeviceHistory :sample="selectedSample" @close="selectedSample = null" />
    <Modal :open="modal" title="识别证据" :footer="null" @cancel="close">
      <div v-if="evidenceUrl && selectedEvent?.evidence.endsWith('.jpg')" class="geo-evidence">
        <img :src="evidenceUrl" alt="对应时间的原始抓拍"/>
        <span v-if="selectedEvent.box.length === 4" class="geo-box" :style="{
          left: `${selectedEvent.box[0]! * 100}%`, top:`${selectedEvent.box[1]! * 100}%`,
          width:`${(selectedEvent.box[2]! - selectedEvent.box[0]!) * 100}%`,
          height:`${(selectedEvent.box[3]! - selectedEvent.box[1]!) * 100}%`,
        }"></span>
      </div>
      <video v-else-if="evidenceUrl" class="geo-video" :src="evidenceUrl" controls playsinline @loadedmetadata="seek"></video>
      <p v-else>{{ eventStatus || '加载证据…' }}</p>
    </Modal>
  </Page>
</template>

<style>
.gv-map-pin{display:block;max-width:210px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#e8f5ff;background:#1a3451;
  border:1px solid #74a7d4;border-radius:100px;padding:4px 9px;box-shadow:0 2px 6px #07101a}
.gv-map-pin::before{content:'●';margin-right:5px;color:#97cdff}
.gv-map-sample{border-color:#ad97e9;background:#3f3168}.gv-map-sample::before{color:#d8c8ff}
.gv-map-offline{border-color:#92a0ab;background:#414950}.gv-map-offline::before{color:#c5ccd4}
.gv-map-hit{border-color:#ff7d8b;background:#691b2f;box-shadow:0 0 22px #ed375783}.gv-map-hit::before{color:#ff586e}
</style>
<style scoped>
.geo-layout{display:grid;gap:16px}.toolbar{margin-bottom:12px}.geo-map{height:clamp(330px,55vh,650px);border-radius:8px;background:#0b1a2a;overflow:hidden}
.geo-panes{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.25fr);gap:16px}
.geo-row{width:100%;display:flex;align-items:center;justify-content:space-between;gap:9px;text-align:left;padding:9px 10px;margin:6px 0;border:1px solid hsl(var(--border));border-radius:7px}
.geo-section + .geo-section{margin-top:16px;padding-top:12px;border-top:1px solid hsl(var(--border))}
.geo-section h3{font-weight:600}.geo-coordinate-notice{margin-bottom:10px}
.geo-active{border-color:hsl(var(--primary))}.geo-row small{display:block;opacity:.68}.event-link{flex:1;text-align:left}.geo-note{opacity:.7}
.geo-evidence{position:relative}.geo-evidence img,.geo-video{display:block;width:100%;border-radius:7px}.geo-box{position:absolute;border:2px solid #ff586e}
@media(max-width:900px){.geo-panes{grid-template-columns:1fr}}
</style>
