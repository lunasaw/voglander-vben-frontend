<script setup lang="ts">
import type { AMapSdk, MapLayer, Marker, Surface } from '#/views/device/map/amap';
import type { ScanRound, TaskObservation } from './task-timeline';
import type { SegmentState } from './route-work';
import type { WalkingSdk } from './event-walking-route';

import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';

import { Page } from '@vben/common-ui';
import { Alert, Button, Card, Empty, Input, InputNumber, Progress, Select, Space, Tag } from 'ant-design-vue';

import { requestClient } from '#/api/request';
import { loadSdk } from '#/views/device/map/amap';

import { createWalkingPlanner } from './event-walking-route';
import FacePreview from './face-preview.vue';
import { satelliteCoverage } from './map-coverage';
import { eventSegments, focusEvents, mapPosition, trackingPhases } from './task-timeline';
import { createRouteWork } from './route-work';
import { evidence } from './workspace';

type Mode = 'ARCHIVE' | 'CONTINUOUS_LIVE' | 'SINGLE_LIVE';
type Detector = 'PERSON' | 'SYNTHETIC_FACE';
interface Task {
  id:string; name:string; mode:string; state:string; plannedCount:number; successful:number;
  failed:number; missed:number; cancelled:number; progressCurrent:number; progressTotal:number;
  lastExecutionId?:string; lastFailure?:string;
  result?: {hits:number; errors:number; outcome:string; detector?:Detector; template?:Mode};
}
interface Batch {
  results: {unitId:string;deviceId:string;channelId:string;verdict:string}[];
}
type MapSdk = AMapSdk & WalkingSdk & { Polyline?: new (options: object) => Marker };

const api = '/api/v1/synthetic-vision/tasks';
const terminal = new Set(['CANCELLED','COMPLETED','FAILED','PARTIAL_COMPLETED']);
const modes = [
  { label:'单次在线',value:'SINGLE_LIVE' },{ label:'持续在线',value:'CONTINUOUS_LIVE' },
  { label:'离线录像',value:'ARCHIVE' },
];
const detectors = [{ label:'合成角色匹配',value:'SYNTHETIC_FACE' },{ label:'YOLO 人形检测',value:'PERSON' }];
const actors = [{ label:'橙衣角色 A',value:'amber' },{ label:'蓝衣角色 B',value:'navy' }];
const statusText:Record<string,string>={
  CANCELLED:'已停止',CANCELLING:'正在停止',COMPLETED:'已完成',FAILED:'失败',PARTIAL_COMPLETED:'部分完成',
  PAUSED:'已暂停',RUNNING:'运行中',SCHEDULED:'已调度',
};
const verdictText:Record<string,string>={ HIT:'命中',MISS:'未命中',ERROR:'采集或检测失败',OFFLINE:'机位离线' };
const tasks = ref<Task[]>([]);
const template = ref<Mode>('SINGLE_LIVE');
const detector = ref<Detector>('SYNTHETIC_FACE');
const subject = ref('amber');
const seconds = ref(5);
const channelIds=ref<string[]>([]);
const channelOptions=ref<{label:string;value:string}[]>([]);
async function refreshChannels() {
  try {
    const rows=await requestClient.get<{channelId:string;name?:string}[]>(`${api}/channels`,{suppressGlobalError:true});
    if(!disposed) channelOptions.value=rows.map(row=>({label:`${row.name??'合成机位'} · ${row.channelId.slice(-6)}`,value:row.channelId}));
  } catch { /* All registered fixture sources remain the default. */ }
}
const duration = ref(90);
const begin = ref('');
const end = ref('');
const selected = ref('');
const current = ref<Task>();
const rows = ref<TaskObservation[]>([]);
const batch = ref<Batch>();
const inspectedBatch = ref('');
const rounds=ref<ScanRound[]>([]);
const focus = ref<TaskObservation>();
const still = ref('');
const clip = ref('');
const busy = ref(false);
const issue = ref('');
const notice = ref('');
const mediaError = ref('');
const mapWarning = ref('');
const mapBooting = ref(false);
const satelliteWarning = ref('');
const satelliteLoading = ref(false);
let satelliteTimer:ReturnType<typeof setInterval>|undefined;
const routeWarning = ref(false);
const pendingPaths = ref(0);
const drawnPaths = ref(0);
const host = ref<HTMLElement>();
const satellite = ref(false);
const autoFollow = ref(true);
const hasCoordinate = computed(() => !!focus.value && !!mapPosition(focus.value));
const interactive = computed(() => current.value?.result?.template !== 'ARCHIVE'
  && current.value?.name !== '演练 · 录像检测' && satellite.value);
const percent = computed(() => {
  const t = current.value;
  if (!t) return 0;
  if (t.mode === 'FIXED_RATE' && t.plannedCount > 0) {
    return Math.round(100 * (t.successful + t.failed + t.missed + t.cancelled) / t.plannedCount);
  }
  return t.progressTotal ? Math.round(100*t.progressCurrent/t.progressTotal) : t.state === 'COMPLETED' ? 100 : 0;
});
const phases=computed(() => current.value?.result?.detector==='SYNTHETIC_FACE'
  && current.value?.result?.template==='CONTINUOUS_LIVE' ? trackingPhases(rows.value,rounds.value):[]);
const isLost=computed(()=>phases.value.at(-1)?.phase==='LOST');
const phaseNames=(kind: string)=>({LOCKED:'目标锁定',LOST:'离开视野',REACQUIRED:'重新命中'})[kind]??'命中';
const timeline=computed(()=>[
  ...rows.value.map(event=>({ key:event.eventId, at:Date.parse(event.occurredAt), event,
    label:phaseNames(phases.value.find(p=>p.eventId===event.eventId)?.phase??'') })),
  ...phases.value.filter(p=>p.phase==='LOST').map(p=>({key:`lost-${p.at}`,at:p.at,event:undefined,label:phaseNames(p.phase)})),
].sort((a,b)=>a.at-b.at));
const liveOffer = computed(() => {
  const event=focus.value;
  const t=current.value;
  if(!event || !t || isLost.value || t.result?.template==='ARCHIVE' || !autoFollow.value || t.lastExecutionId!==event.executionId
    || t.state==='CANCELLED' || t.state==='CANCELLING') return;
  return `${api}/${t.id}/events/${event.eventId}/preview`;
});
const focusLabel = computed(() => {
  const t = current.value;
  if (!t) return '等待任务';
  const activePhase=phases.value.at(-1);
  if(activePhase?.phase==='LOST') return '已离开视野 · 等待新命中';
  if(activePhase?.eventId && focus.value?.eventId===activePhase.eventId && activePhase.phase==='REACQUIRED') return '重新命中';
  if (t.result?.outcome === 'NO_INPUT') return '无符合条件的机位或录像';
  if (!batch.value) return terminal.has(t.state) ? (statusText[t.state] ?? t.state) : '扫描中';
  if (batch.value.results.some(r => r.verdict === 'HIT')) {
    return t.result?.detector==='SYNTHETIC_FACE' && t.result?.template!=='ARCHIVE' ? '目标已锁定' : '本轮已有命中';
  }
  if (batch.value.results.some(r => r.verdict === 'ERROR' || r.verdict === 'OFFLINE')) return '本轮证据不完整';
  return '本轮无命中';
});

let map:Surface|undefined;
let sdk:MapSdk|undefined;
let routeWork: ReturnType<typeof createRouteWork> | undefined;
let markerShapes: Marker[]=[];
let walkingLines=new Map<string,Marker>();
let layers: { satellite: MapLayer; labels: MapLayer } | undefined;
let hasFit=false;
let timer:ReturnType<typeof setInterval>|undefined;
let disposed=false;
let generation=0;
let loading=false;
let mediaGeneration=0;

let rendered='';
let priorSatellite=false;
let autoCentered='';
let requestKey='';
let lastRequestSignature='';
let lastScheduledStart='';
const date = (s:string) => new Date(s).toLocaleString('zh-CN',{hour12:false});

function wipeMedia() {
  mediaGeneration++;
  if(still.value) URL.revokeObjectURL(still.value);
  if(clip.value) URL.revokeObjectURL(clip.value);
  still.value='';
  clip.value='';
  mediaError.value='';
}
async function show(event:TaskObservation, follow=false) {
  focus.value=event;
  if (!follow) autoFollow.value=false;
  wipeMedia();
  const seq=mediaGeneration;
  const results = await Promise.allSettled([
    event.still ? evidence(event.still) : Promise.resolve(''),
    event.clip ? evidence(event.clip) : Promise.resolve(''),
  ]);
  for (const [idx,result] of results.entries()) {
    if(result.status==='rejected') {
      if(seq===mediaGeneration) mediaError.value='部分原始证据无法加载';
      continue;
    }
    if(seq!==mediaGeneration || disposed) { if(result.value) URL.revokeObjectURL(result.value); continue; }
    if(idx===0) still.value=result.value;
    else clip.value=result.value;
  }
}
function seek(event:Event) {
  const video = event.currentTarget as HTMLVideoElement;
  const target = (focus.value?.clipOffsetMs ?? 0)/1000;
  video.currentTime=Math.max(0,Math.min(target,Math.max(0,video.duration-.1)));
}
async function selectTask(id:string) {
  generation++;
  selected.value=id;
  current.value=undefined;
  inspectedBatch.value='';
  rounds.value=[];
  batch.value=undefined;
  rows.value=[];
  focus.value=undefined;
  autoFollow.value=true;
  autoCentered='';
  hasFit=false;
  wipeMedia();
  await refresh();
}
async function refresh() {
  if (loading || disposed) return;
  loading=true;
  const guarded=generation;
  const id=selected.value;
  try {
    const list=await requestClient.get<{items:Task[]}>(api,{ suppressGlobalError:true });
    if (disposed || guarded!==generation) return;
    tasks.value=list.items;
    if (!id) return;
    const [status, events] = await Promise.all([
      requestClient.get<Task>(`${api}/${id}`,{ suppressGlobalError:true }),
      requestClient.get<TaskObservation[]>(`${api}/${id}/events`,{params:{size:200},suppressGlobalError:true}),
    ]);
    if (disposed || guarded!==generation) return;
    current.value=status;
    rows.value=focusEvents(events,id);
    const last=rows.value.at(-1);
    if (last && (!focus.value || (autoFollow.value && last.eventId!==focus.value.eventId))) void show(last,true);
    if(status.lastExecutionId && status.lastExecutionId!==inspectedBatch.value && status.result) {
      try {
        const latest=await requestClient.get<Batch>(`${api}/${id}/batch/${status.lastExecutionId}`,{suppressGlobalError:true});
        if (disposed || guarded!==generation) return;
        inspectedBatch.value=status.lastExecutionId;
        batch.value=latest;
        if(status.result?.template==='CONTINUOUS_LIVE' && status.result?.detector==='SYNTHETIC_FACE') {
          const ticks=await requestClient.get<ScanRound[]>(`${api}/${id}/rounds`,{params:{size:200},suppressGlobalError:true});
          if(!disposed && guarded===generation) rounds.value=ticks;
        }
      } catch { /* A running attempt may not have committed a batch yet. */ }
    }
  } catch { if(guarded===generation && !disposed) issue.value='任务服务暂不可用'; }
  finally {
    loading=false;
    if (generation!==guarded && !disposed) void refresh();
  }
}
async function create() {
  if (busy.value) return;
  issue.value='';
  notice.value='';
  const data: Record<string,unknown>={template:template.value,detector:detector.value};
  if(detector.value==='SYNTHETIC_FACE') data.subject=subject.value;
  if(channelIds.value.length) data.channelIds=[...channelIds.value].sort();
  if(template.value==='ARCHIVE') {
    if (!begin.value || !end.value || new Date(begin.value) >= new Date(end.value) || new Date(end.value).getTime() > Date.now()) {
      issue.value='请选择有效的过去录像时段';return;
    }
    data.begin=new Date(begin.value).toISOString();
    data.end=new Date(end.value).toISOString();
  }
  if(template.value==='CONTINUOUS_LIVE') Object.assign(data,{periodSeconds:seconds.value,durationSeconds:duration.value});
  const signature=JSON.stringify(data);
  if(signature!==lastRequestSignature || !requestKey) {
    requestKey=crypto.randomUUID();
    lastRequestSignature=signature;
    lastScheduledStart=new Date(Date.now()+1_000).toISOString();
  }
  if(template.value==='CONTINUOUS_LIVE') data.scheduledStart=lastScheduledStart;
  busy.value=true;
  try {
    const accepted=await requestClient.post<{id:string}>(api,data,{headers:{'Idempotency-Key':requestKey},suppressGlobalError:true});
    requestKey='';
    satellite.value=template.value==='SINGLE_LIVE';
    await selectTask(accepted.id);
  } catch { issue.value='未能创建任务，请检查模板参数或稍后重试'; }
  finally { busy.value=false; }
}
async function action(kind:'fixture'|'stop') {
  if (busy.value) return;
  busy.value=true;
  issue.value='';
  try {
    if(kind==='fixture') {
      await requestClient.post(`${api}/fixture`,{},{suppressGlobalError:true});
      notice.value='合成媒体正在启动。准备完成后再发起任务；启动媒体不会自动识别。';
    } else {
      await requestClient.post(`${api}/${selected.value}/stop`,{},{suppressGlobalError:true});
      await refresh();
    }
  } catch { issue.value=kind==='fixture'?'无法启动合成演练媒体':'任务已变化或停止失败，请刷新后重试'; }
  finally { busy.value=false; }
}
async function initMap() {
  if(mapBooting.value || map || disposed) return;
  mapBooting.value=true;
  mapWarning.value='';
  try {
    const config=await requestClient.get<{webKey:string}>('/api/v1/device-map',{suppressGlobalError:true});
    if(!config.webKey) {mapWarning.value='该环境未配置高德地图 JS Key。';return;}
    sdk=await loadSdk(config.webKey) as MapSdk;
    if(!host.value || disposed) return;
    map=new sdk.Map(host.value,{viewMode:'2D',zoom:4});
    const planner=createWalkingPlanner(sdk,10_000);
    routeWork=createRouteWork(segment=>planner(segment.start,segment.end), renderRoutes);
    if(sdk.ToolBar) map.addControl(new sdk.ToolBar({position:'RT'}));
    if(sdk.Scale) map.addControl(new sdk.Scale({position:'LB'}));
    draw();
  } catch {
    if(!disposed) {
      map?.destroy();
      map=undefined;
      mapWarning.value='高德地图没加载成功。可以重试，或先看事件与原录像。';
    }
  } finally {
    if(!disposed) mapBooting.value=false;
  }
}

function renderRoutes(entries:SegmentState[]) {
  if(!map || disposed) return;
  routeWarning.value=entries.some(e=>e.state==='failed');
  pendingPaths.value=entries.filter(e=>e.state==='pending').length;
  const wanted=new Map<string,SegmentState>(entries.filter(e=>e.state==='ready')
    .map(e=>[`${e.segment.key}:${e.segment.start}:${e.segment.end}`,e] as const));
  for(const [key,line] of walkingLines) {
    if(!wanted.has(key)) { map.remove(line);walkingLines.delete(key); }
  }
  if(sdk?.Polyline) {
    for(const [key,item] of wanted) {
      if(item.state!=='ready' || walkingLines.has(key)) continue;
      const line=new sdk.Polyline({path:item.path,strokeColor:'#e11d48',strokeOpacity:0.95,
        strokeWeight:5,strokeStyle:'dashed',showDir:true,zIndex:50});
      map.add(line);
      walkingLines.set(key,line);
    }
  } else if(wanted.size) routeWarning.value=true;
  drawnPaths.value=walkingLines.size;
}

function fitMap() {
  if(map && markerShapes.length) map.setFitView([...markerShapes,...walkingLines.values()],false,[48,48,48,48],17);
}

function clearSatelliteTimer() {
  if(satelliteTimer) clearInterval(satelliteTimer);
  satelliteTimer=undefined;
  satelliteLoading.value=false;
}

function switchLayers() {
  if(!map || !sdk || priorSatellite===satellite.value) return;
  priorSatellite=satellite.value;
  clearSatelliteTimer();
  if(!satellite.value) {
    layers?.satellite.setMap?.(null);
    layers?.labels.setMap?.(null);
    return;
  }
  satelliteWarning.value='';
  if(!sdk.TileLayer.Satellite || !sdk.TileLayer.RoadNet) {
    satelliteWarning.value='卫星图层暂未就绪，当前保留高德路网底图。';
    priorSatellite=false;
    satellite.value=false;
    return;
  }
  layers??={satellite:new sdk.TileLayer.Satellite({zIndex:10}),labels:new sdk.TileLayer.RoadNet({zIndex:11})};
  if(!layers.satellite.setMap || !layers.labels.setMap || !layers.satellite.setOpacity) {
    satelliteWarning.value='卫星图层暂未就绪，当前保留高德路网底图。';
    priorSatellite=false;
    satellite.value=false;
    return;
  }
  // Warm imagery without replacing or visually mixing the current vector map.
  layers.satellite.setOpacity(0.001);
  layers.satellite.setMap(map);
  satelliteLoading.value=true;
  const start=performance.now();
  satelliteTimer=setInterval(()=>{
    if(disposed || !host.value || !map) {clearSatelliteTimer();return;}
    if(satelliteCoverage(host.value)>=.875) {
      layers?.satellite.setOpacity?.(1);
      layers?.labels.setMap?.(map);
      clearSatelliteTimer();
    } else if(performance.now()-start>=18_000) {
      satellite.value=false;
      satelliteWarning.value='卫星底图加载不完整，已保留矢量地图。可点卫星视图重试。';
      clearSatelliteTimer();
    }
  },220);
}
function pinContent(event:TaskObservation) {
  const node=document.createElement('span');
  node.className=event.eventId===focus.value?.eventId?'task-event-pin active':'task-event-pin';
  node.title=`${event.channelId} · ${date(event.occurredAt)}`;
  node.setAttribute('aria-label',node.title);
  return node;
}
function draw() {
  if (!map || !sdk) return;
  switchLayers();
  const signature=JSON.stringify(rows.value.map(r=>[r.eventId,r.position]));
  const fingerprint=JSON.stringify([signature,focus.value?.eventId]);
  if(fingerprint!==rendered) {
    rendered=fingerprint;
    for (const marker of markerShapes) map.remove(marker);
    markerShapes=[];
    for(const event of rows.value) {
      const position=mapPosition(event);
      if(!position) continue;
      const mark=new sdk.Marker({position,anchor:'center',content:pinContent(event),zIndex:event.eventId===focus.value?.eventId?200:110});
      mark.on('click',()=>void show(event));
      map.add(mark);
      markerShapes.push(mark);
    }
    const pos=focus.value && mapPosition(focus.value);
    if(!hasFit && markerShapes.length) {
      hasFit=true;
      autoCentered=focus.value?.eventId??'';
      if (markerShapes.length===1 && pos) map.setZoomAndCenter(16,pos);
      else fitMap();
    } else if(pos && focus.value && autoCentered!==focus.value.eventId) {
      autoCentered=focus.value.eventId;
      map.setZoomAndCenter(map.getZoom(),pos);
    }
  }
  routeWork?.sync(eventSegments(rows.value,current.value?.result?.detector).slice(-25));
}
watch([rows,focus,satellite,()=>current.value?.result?.detector],draw);
onMounted(async()=>{
  void refresh();
  void refreshChannels();
  await nextTick();
  void initMap();
  timer=setInterval(()=>void refresh(),2000);
});
onBeforeUnmount(()=>{
  disposed=true;
  routeWork?.sync([]);
  clearSatelliteTimer();
  if(timer) clearInterval(timer);
  wipeMedia();
  map?.destroy();
});
</script>

<template>
  <Page title="视觉任务" description="从模板触发合成检测。地图、证据与回放只读已提交的事件。">
    <div class="task-dashboard">
      <Card title="任务模板" size="small">
        <template #extra><Button size="small" :disabled="busy" @click="action('fixture')">启动合成机位</Button></template>
        <Space wrap>
          <Select v-model:value="template" :options="modes" aria-label="任务模板" />
          <Select v-model:value="detector" :options="detectors" aria-label="检测类型" />
          <Select v-if="detector==='SYNTHETIC_FACE'" v-model:value="subject" :options="actors" aria-label="合成角色" />
          <template v-if="template==='CONTINUOUS_LIVE'">
            <label>间隔（秒） <InputNumber v-model:value="seconds" :min="5" :max="300" /></label>
            <label>时长（秒） <InputNumber v-model:value="duration" :min="5" :max="28800" /></label>
          </template>
          <template v-if="template==='ARCHIVE'">
            <label>开始 <Input v-model:value="begin" type="datetime-local" /></label>
            <label>结束 <Input v-model:value="end" type="datetime-local" /></label>
          </template>
          <Select v-model:value="channelIds" mode="multiple" :options="channelOptions" :max-tag-count="2"
            placeholder="全部授权机位（可限定）" class="min-w-56" @dropdown-visible-change="open=>{ if(open) void refreshChannels(); }" />
          <Button type="primary" :loading="busy" @click="create">发起检测</Button>
        </Space>
        <p class="mt-3 text-sm opacity-70">只处理部署预先绑定的合成机位，无需在地图选点。人形检测不做跨机位身份关联。</p>
        <Alert v-if="notice" :message="notice" type="info" show-icon />
        <Alert v-if="issue" :message="issue" type="warning" show-icon />
      </Card>

      <Card title="任务记录" size="small">
        <Space wrap>
          <Select :value="selected || undefined" placeholder="选择任务" class="min-w-52" :options="tasks.map(t=>({
            label:`${t.name} · ${statusText[t.state]??t.state} · ${t.id.slice(-8)}`,value:t.id
          }))" @change="value=>selectTask(String(value))" />
          <Tag v-if="current" :color="terminal.has(current.state)?'default':'processing'">{{statusText[current.state]??current.state}}</Tag>
          <Tag v-if="current" color="red">{{focusLabel}}</Tag>
          <Button v-if="current && !terminal.has(current.state) && current.state!=='CANCELLING'" danger :disabled="busy" @click="action('stop')">停止任务</Button>

        </Space>
        <Progress v-if="current" class="mt-3" :percent="percent" :status="current.state==='FAILED'?'exception':undefined" />
        <Alert v-if="current?.lastFailure" :message="current.lastFailure" type="warning"/>
        <div v-if="batch?.results.length" class="mt-2 flex flex-wrap gap-2">
          <Tag v-for="r in batch.results" :key="r.unitId" :color="r.verdict==='HIT'?'red':r.verdict==='ERROR'?'orange':'default'">
            {{r.channelId.slice(-6)}} · {{verdictText[r.verdict]??r.verdict}}
          </Tag>
        </div>
      </Card>

      <div class="task-observation-grid">
        <Card title="事件地图" size="small" class="overflow-hidden">
          <template #extra>
            <Space wrap>
              <Button size="small" :disabled="mapBooting || !!mapWarning" @click="fitMap">全部命中</Button>
              <Button size="small" :disabled="mapBooting || !!mapWarning" :type="satellite?'primary':'default'"
                @click="satellite=!satellite">卫星视图</Button>
            </Space>
          </template>
          <div class="mb-2"><Tag color="volcano">高德规划路线（非实际行走轨迹）</Tag></div>
          <p v-if="mapBooting" role="status" class="mb-2 text-sm opacity-75">正在连接高德地图…</p>
          <Alert v-if="mapWarning" :message="mapWarning" type="warning">
            <template #action><Button size="small" @click="initMap">重试地图</Button></template>
          </Alert>
          <Alert v-else-if="routeWarning" message="部分高德路线不可用，未用直线替代。" type="warning">
            <template #action><Button size="small" :disabled="pendingPaths>0" @click="routeWork?.retry()">重试缺失路段</Button></template>
          </Alert>
          <p v-if="satelliteLoading" role="status" class="mb-2 text-sm opacity-75">正在加载卫星底图，当前保留矢量地图…</p>
          <p v-if="satelliteWarning" class="mb-2 text-sm opacity-75">{{satelliteWarning}}</p>
          <div class="task-map-shell" :class="{ satellite }">
            <!-- Vue must not rewrite the provider-owned classes after the SDK mounts. -->
            <div ref="host" class="task-map"></div>
            <div v-if="interactive && !satelliteLoading && hasCoordinate && !mapWarning && !isLost && autoFollow" class="task-reticle" aria-hidden="true"></div>
          </div>
          <p v-if="drawnPaths>0" data-testid="planned-routes" :data-segments="drawnPaths" class="mt-2 text-sm opacity-75">
            已绘制 {{drawnPaths}} 段高德步行规划
          </p>
          <p v-if="pendingPaths>0" class="mt-2 text-sm opacity-70">正在获取高德步行路线…</p>
          <p v-if="focus && !hasCoordinate" class="mt-2 text-sm opacity-70">该事件没有有效的事发时坐标，可查看原始证据。</p>
        </Card>
        <Card title="命中证据" size="small">
          <div v-if="focus" class="space-y-3">
            <div class="flex flex-wrap gap-2"><Tag :color="isLost?'default':'red'">{{isLost?'最近一次命中（非实时）':'命中'}}</Tag><span>{{date(focus.occurredAt)}}</span></div>
            <div class="text-xs opacity-75">通道 {{focus.channelId}} · 设备 {{focus.deviceId}}</div>
            <div v-if="still" class="task-snapshot">
              <img :src="still" alt="事件原始截图" />
              <span class="task-box" :style="{left:`${focus.box.x/640*100}%`,top:`${focus.box.y/360*100}%`,
                width:`${focus.box.width/640*100}%`,height:`${focus.box.height/360*100}%`}"></span>
            </div>
            <FacePreview v-if="liveOffer" :key="liveOffer" :offer-url="liveOffer" />
            <video v-if="clip" :key="clip" :src="clip" class="w-full rounded" controls playsinline preload="metadata" @loadedmetadata="seek"></video>
            <p v-if="clip" class="text-xs opacity-70">原始画面 · 已定位到事件时间</p>
            <Alert v-if="mediaError" :message="mediaError" type="warning"/>
            <p v-if="!still && !clip && !mediaError">正在加载原始证据…</p>
          </div>
          <Empty v-else description="还没有可展示的命中事件"/>
        </Card>
      </div>

      <Card title="命中时间轴" size="small">
        <div v-if="rows.length" class="task-timeline">
          <template v-for="tick in timeline" :key="tick.key">
            <button v-if="tick.event" type="button" class="task-tick"
              :class="{ selected:focus?.eventId===tick.event.eventId }" @click="show(tick.event)">
              <strong>{{tick.label}} · {{date(tick.event.occurredAt)}}</strong>
              <small>通道 {{tick.event.channelId.slice(-6)}} · {{mapPosition(tick.event)?'已定位':'位置缺失'}}</small>
            </button>
            <div v-else class="task-tick"><strong>{{tick.label}}</strong><small>{{new Date(tick.at).toLocaleTimeString()}}</small></div>
          </template>
        </div>
        <Empty v-else description="只展示此任务保存的命中"/>
      </Card>
    </div>
  </Page>
</template>

<style scoped>
.task-dashboard { display:grid; gap:16px; }
.task-observation-grid { display:grid; grid-template-columns:minmax(0, 1.65fr) minmax(275px, 1fr); gap:16px; }
/* AMap tiles live in an absolutely positioned 0-width layer. Tailwind's global img max-width
   otherwise clamps these decoded 256 px tiles to zero. Keep this scoped to the provider tile DOM. */
.task-map :deep(.amap-layer-tile img) { max-width:none !important; max-height:none !important; }
.task-map-shell { position:relative; min-height:420px; }
.task-map { height:420px; background:linear-gradient(125deg,#172333,#29394a); border-radius:8px; }
.task-reticle { position:absolute; z-index:220; pointer-events:none; left:50%; top:50%; width:48px; height:48px;
  margin:-24px; border:1px solid #ef4444; border-radius:50%; box-shadow:0 0 14px #ef444480; }
.task-reticle::after { content:''; position:absolute; left:100%; top:50%; width:min(14vw,120px); border-top:1px dashed #ef4444; }
.task-snapshot { position:relative; aspect-ratio:16/9; overflow:hidden; border-radius:7px; }
.task-snapshot img { width:100%; height:100%; object-fit:contain; }
.task-box { position:absolute; border:2px solid #ef4444; box-shadow:0 0 9px #ef4444aa; }
.task-timeline { display:flex; gap:10px; overflow-x:auto; padding:4px; }
.task-tick { display:grid; flex:none; gap:4px; text-align:left; border:1px solid #d1d5db70;
  border-radius:8px; padding:8px 12px; cursor:pointer; }
.task-tick.selected { border-color:#ef4444; box-shadow:inset 0 2px #ef4444; }
:global(.task-event-pin) { display:block; width:13px; height:13px; border-radius:50%; background:#ef4444;
  border:2px solid white; box-shadow:0 0 0 3px #ef444452; cursor:pointer; }
:global(.task-event-pin.active) { width:18px; height:18px; box-shadow:0 0 0 6px #ef44446d; }
@media (max-width:960px) {
  .task-observation-grid { grid-template-columns:1fr; }
}
</style>
