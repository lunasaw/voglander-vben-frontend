<script setup lang="ts">
import type { AMapSdk, MapLayer, Marker, Surface } from '#/views/device/map/amap';
import type { ScanRound, TaskObservation } from './task-timeline';
import type { SegmentState } from './route-work';
import type { WalkingSdk } from './event-walking-route';

import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';

import { Page } from '@vben/common-ui';
import { Alert, Button, Input, InputNumber, Progress, Select, Tag } from 'ant-design-vue';

import { requestClient } from '#/api/request';
import { loadSdk } from '#/views/device/map/amap';

import { createWalkingPlanner } from './event-walking-route';
import FacePreview from './face-preview.vue';
import { missionModes, missionSignal, progressPercent } from './mission-state';
import { baseLayerCoverage, MIN_TILE_COVERAGE } from './map-coverage';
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
interface EventPage { items: TaskObservation[]; before: string | null }
interface Batch {
  results: {unitId:string;deviceId:string;channelId:string;verdict:string}[];
}
type MapSdk = AMapSdk & WalkingSdk & { Polyline?: new (options: object) => Marker };

const api = '/api/v1/synthetic-vision/tasks';
const route = useRoute();
const terminal = new Set(['CANCELLED','COMPLETED','FAILED','PARTIAL_COMPLETED']);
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
const channelOptions=ref<{label:string;name?:string;value:string}[]>([]);
async function refreshChannels() {
  try {
    const rows=await requestClient.get<{channelId:string;name?:string}[]>(`${api}/channels`,{suppressGlobalError:true});
    if(!disposed) channelOptions.value=rows.map(row=>({label:`${row.name??'合成机位'} · ${row.channelId.slice(-6)}`,name:row.name,value:row.channelId}));
  } catch { /* All registered fixture sources remain the default. */ }
}
const duration = ref(90);
const begin = ref('');
const end = ref('');
const selected = ref('');
const current = ref<Task>();
const rows = ref<TaskObservation[]>([]);
const timelineHost = ref<HTMLElement>();
const eventLimit=200;
const olderCursor=ref<string | null>(null);
const olderLoading=ref(false);
const olderError=ref(false);
const legacyHistory=ref(false);
let recentEvents: TaskObservation[]=[];
let recentCursor: string | null=null;
let extendedHistory=false;
let olderVersion=0;
const batch = ref<Batch>();
const inspectedBatch = ref('');
const rounds=ref<ScanRound[]>([]);
const focus = ref<TaskObservation>();
const still = ref('');
const stillSize = ref<{ height:number; width:number }>();
const clip = ref('');
const busy = ref(false);
const issue = ref('');
const notice = ref('');
const mediaError = ref('');
const mapWarning = ref('');
const mapBooting = ref(false);
const satelliteWarning = ref('');
const satelliteState = ref<'loading'|'ready'|'idle'>('idle');
const roadState = ref<'loading'|'ready'|'unavailable'>('loading');
let roadTimer: ReturnType<typeof setInterval> | undefined;
let satelliteTimer:ReturnType<typeof setInterval>|undefined;
const routeWarning = ref(false);
const pendingPaths = ref(0);
const drawnPaths = ref(0);
const host = ref<HTMLElement>();
const satellite = ref(true);
const composer = ref(false);
const lastSynced = ref(0);
const serviceIssue = ref(false);
const mediaLoading = ref(false);
const evidenceMode = ref<'event'|'live'>('event');
const modeInfo = computed(() => missionModes.find(mode=>mode.value===template.value)!);
const autoFollow = ref(true);
const hasCoordinate = computed(() => !!focus.value && !!mapPosition(focus.value));
const running = computed(() => !!current.value && ['RUNNING','SCHEDULED'].includes(current.value.state));
const eventCameras = computed(() => new Set(rows.value.map(event=>event.channelId)).size);
const canStop = computed(() => !!current.value && !terminal.has(current.value.state) && current.value.state!=='CANCELLING');
const percent = computed(() => {
  const t = current.value;
  if (!t) return 0;
  if (t.mode === 'FIXED_RATE' && t.plannedCount > 0) {
    return progressPercent(t.successful + t.failed + t.missed + t.cancelled, t.plannedCount);
  }
  return t.progressTotal ? progressPercent(t.progressCurrent, t.progressTotal) : t.state === 'COMPLETED' ? 100 : 0;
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
  if(!event || event.deviceId.startsWith('onvif-') || !t || serviceIssue.value || isLost.value || t.result?.template==='ARCHIVE' || !autoFollow.value || t.lastExecutionId!==event.executionId
    || t.state==='CANCELLED' || t.state==='CANCELLING') return;
  return `${api}/${t.id}/events/${event.eventId}/preview`;
});
const signal = computed(() => missionSignal({
  archive: current.value?.result?.template==='ARCHIVE',
  batch: batch.value?.results.map(result=>result.verdict),
  failed: current.value?.state==='FAILED',
  lost: isLost.value,
  noInput: current.value?.result?.outcome==='NO_INPUT',
  phase: phases.value.at(-1)?.eventId===focus.value?.eventId && focus.value?.executionId===current.value?.lastExecutionId
    ? phases.value.at(-1)?.phase : undefined,
  running: running.value && !serviceIssue.value,
  synthetic: current.value?.result?.detector==='SYNTHETIC_FACE',
}));
const cameraName=(channel:string) => channelOptions.value.find(option=>option.value===channel)?.name ?? `机位 ${channel.slice(-6)}`;
const shortTime = (at:number) => new Date(at).toLocaleTimeString('zh-CN',{hour12:false});
const focusIndex = computed(() => rows.value.findIndex(event=>event.eventId===focus.value?.eventId));
const isLock = computed(() => running.value && autoFollow.value && !serviceIssue.value && !!liveOffer.value
  && current.value?.result?.template==='CONTINUOUS_LIVE' && current.value?.result?.detector==='SYNTHETIC_FACE');
function stepEvidence(direction:number) {
  const next=rows.value[focusIndex.value+direction];
  if(next) void show(next);
}
watch(() => focus.value?.eventId, async () => {
  await nextTick();
  const host=timelineHost.value;
  const active=host?.querySelector<HTMLElement>('.task-tick.selected');
  if (!host || !active) return;
  const box=host.getBoundingClientRect();
  const button=active.getBoundingClientRect();
  if(button.left<box.left || button.right>box.right) host.scrollLeft+=button.left-box.left;
});
function resumeFollow() {
  autoFollow.value=true;
  extendedHistory=false;
  olderVersion++;
  olderLoading.value=false;
  olderError.value=false;
  olderCursor.value=recentCursor;
  rows.value=recentEvents;
  const last=rows.value.at(-1);
  if (last && last.eventId!==focus.value?.eventId) void show(last,true);
}
watch(liveOffer,(offer,prior)=> {
  if(!offer) evidenceMode.value='event';
  else if(!prior && current.value?.result?.template==='CONTINUOUS_LIVE') evidenceMode.value='live';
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
  stillSize.value=undefined;
  clip.value='';
  mediaError.value='';
  mediaLoading.value=false;
}
async function show(event:TaskObservation, follow=false) {
  focus.value=event;
  if (!follow) autoFollow.value=false;
  wipeMedia();
  const seq=mediaGeneration;
  mediaLoading.value=!!(event.still || event.clip);
  const fetchEvidence = async (path: string, target: typeof still) => {
    try {
      const url=await evidence(path);
      if(seq!==mediaGeneration || disposed) { URL.revokeObjectURL(url); return; }
      target.value=url;
    } catch {
      if(seq===mediaGeneration && !disposed) mediaError.value='部分原始证据无法加载';
    }
  };
  await Promise.all([
    event.still && fetchEvidence(event.still,still),
    event.clip && fetchEvidence(event.clip,clip),
  ]);
  if(seq===mediaGeneration && !disposed) mediaLoading.value=false;
}

function seek(event:Event) {
  const video = event.currentTarget as HTMLVideoElement;
  const target = (focus.value?.clipOffsetMs ?? 0)/1000;
  if (Number.isFinite(video.duration)) video.currentTime=Math.max(0,Math.min(target,Math.max(0,video.duration-.1)));
}

function readStillSize(event:Event) {
  const image = event.currentTarget as HTMLImageElement;
  if (image.src===still.value && image.naturalWidth && image.naturalHeight) {
    stillSize.value={height:image.naturalHeight,width:image.naturalWidth};
  }
}
async function selectTask(id:string) {
  generation++;
  selected.value=id;
  current.value=undefined;
  inspectedBatch.value='';
  evidenceMode.value='event';
  rounds.value=[];
  batch.value=undefined;
  rows.value=[];
  recentEvents=[];
  recentCursor=null;
  olderCursor.value=null;
  olderLoading.value=false;
  olderError.value=false;
  legacyHistory.value=false;
  extendedHistory=false;
  focus.value=undefined;
  autoFollow.value=true;
  autoCentered='';
  hasFit=false;
  wipeMedia();
  await refresh();
}
async function recentPage(id: string): Promise<EventPage & { legacy?: boolean }> {
  try {
    return await requestClient.get<EventPage>(`${api}/${id}/event-page`,{params:{size:eventLimit},suppressGlobalError:true});
  } catch (error) {
    // Safe rolling deployments: the old API reports the oldest chunk only.
    const status=(error as { response?: { status?: number }; status?: number })?.response?.status
      ?? (error as { status?: number })?.status;
    if (status!==404) throw error;
    const items=await requestClient.get<TaskObservation[]>(`${api}/${id}/events`,{params:{size:eventLimit},suppressGlobalError:true});
    return {items,before:null,legacy:true};
  }
}
async function loadOlder() {
  const cursor=olderCursor.value;
  const id=selected.value;
  const version=generation;
  if(!cursor || !id || olderLoading.value) return;
  const attempt=++olderVersion;
  olderLoading.value=true;
  olderError.value=false;
  autoFollow.value=false;
  extendedHistory=true;
  const timeline=timelineHost.value;
  const anchor=timeline?.querySelector<HTMLElement>('button.task-tick');
  const priorLeft=anchor?.getBoundingClientRect().left;
  try {
    const page=await requestClient.get<EventPage>(`${api}/${id}/event-page`,{
      params:{size:eventLimit,before:cursor},suppressGlobalError:true,
    });
    if(disposed || version!==generation || attempt!==olderVersion) return;
    rows.value=focusEvents([...page.items,...rows.value],id);
    olderCursor.value=page.before;
    await nextTick();
    if (timeline && anchor?.isConnected && priorLeft!==undefined) {
      timeline.scrollLeft+=anchor.getBoundingClientRect().left-priorLeft;
    }
  } catch { if(version===generation && attempt===olderVersion && !disposed) olderError.value=true; }
  finally { if(version===generation && attempt===olderVersion && !disposed) olderLoading.value=false; }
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
    if (!id) {
      const requestedTask=route.query.task;
      const defaultTask=list.items[0];
      if(typeof requestedTask==='string' && /^[A-Za-z0-9_-]{1,128}$/.test(requestedTask)) void selectTask(requestedTask);
      else if(defaultTask) void selectTask(defaultTask.id);
      else composer.value=true;
      serviceIssue.value=false;
      return;
    }
    const [status, page] = await Promise.all([
      requestClient.get<Task>(`${api}/${id}`,{ suppressGlobalError:true }),
      recentPage(id),
    ]);
    if (disposed || guarded!==generation) return;
    current.value=status;
    serviceIssue.value=false;
    lastSynced.value=Date.now();
    recentEvents=focusEvents(page.items,id);
    recentCursor=page.before;
    legacyHistory.value=!!page.legacy && recentEvents.length>=eventLimit;
    const keepManual = !autoFollow.value && !!focus.value
      && !recentEvents.some(event=>event.eventId===focus.value?.eventId);
    if(extendedHistory || keepManual) {
      rows.value=focusEvents([...rows.value,...recentEvents],id);
    } else {
      rows.value=recentEvents;
      olderCursor.value=recentCursor;
    }
    const last=recentEvents.at(-1);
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
  } catch { if(guarded===generation && !disposed) serviceIssue.value=true; }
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
    composer.value=false;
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
    // Explicitly use the official raster road layer. That gives us independently verifiable
    // image coverage instead of inferring paint from the vector SDK's lifecycle event.
    map=new sdk.Map(host.value,{viewMode:'2D',zoom:4,resizeEnable:true,layers:[new sdk.TileLayer()]});
    monitorRoad();
    const planner=createWalkingPlanner(sdk,10_000);
    routeWork=createRouteWork(segment=>planner(segment.start,segment.end), renderRoutes);
    if(sdk.ToolBar) map.addControl(new sdk.ToolBar({position:'RT'}));
    if(sdk.Scale) map.addControl(new sdk.Scale({position:'LB'}));
    draw();
  } catch {
    if(!disposed) {
      resetMap();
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
  if(map && markerShapes.length) map.setFitView([...markerShapes,...walkingLines.values()],true,[48,48,48,48],17);
}

function monitorRoad() {
  if (roadTimer) clearInterval(roadTimer);
  roadState.value='loading';
  let uncoveredAt=performance.now();
  roadTimer=setInterval(() => {
    if (!host.value || !map) return;
    if (baseLayerCoverage(host.value,'road')>=MIN_TILE_COVERAGE) {
      uncoveredAt=0;
      roadState.value='ready';
      return;
    }
    if (!uncoveredAt) uncoveredAt=performance.now();
    roadState.value=performance.now()-uncoveredAt>=12_000?'unavailable':'loading';
  },500);
}

function clearSatelliteTimer() {
  if(satelliteTimer) clearInterval(satelliteTimer);
  satelliteTimer=undefined;
  satelliteState.value='idle';
}

function resetMap() {
  routeWork?.sync([]);
  routeWork=undefined;
  if (roadTimer) clearInterval(roadTimer);
  roadTimer=undefined;
  clearSatelliteTimer();
  map?.destroy();
  map=undefined;
  markerShapes=[];
  walkingLines.clear();
  layers=undefined;
  rendered='';
  drawnPaths.value=0;
  pendingPaths.value=0;
  routeWarning.value=false;
  autoCentered='';
  priorSatellite=false;
  hasFit=false;
}

function retryMap() {
  resetMap();
  void initMap();
}

function switchLayers() {
  if(!map || !sdk || priorSatellite===satellite.value) return;
  // Warm the viewport we will actually show, not the initial country-level overview.
  if(satellite.value && !markerShapes.length) return;
  priorSatellite=satellite.value;
  clearSatelliteTimer();
  if(!satellite.value) {
    layers?.satellite.setMap?.(null);
    layers?.labels.setMap?.(null);
    return;
  }
  satelliteWarning.value='';
  const fallback=() => {
    clearSatelliteTimer();
    satellite.value=false;
    satelliteWarning.value='卫星底图未能完整显示。可以重试，事件和录像不受影响。';
  };
  if(!sdk.TileLayer.Satellite || !sdk.TileLayer.RoadNet) { fallback(); return; }
  layers??={satellite:new sdk.TileLayer.Satellite({zIndex:10}),labels:new sdk.TileLayer.RoadNet({zIndex:11})};
  if(!layers.satellite.setMap || !layers.labels.setMap || !layers.satellite.setOpacity) { fallback(); return; }
  layers.satellite.setOpacity(0.001);
  layers.satellite.setMap(map);
  const active=layers;
  satelliteState.value='loading';
  let uncoveredAt=performance.now();
  satelliteTimer=setInterval(()=>{
    if(disposed || !host.value || !map) {clearSatelliteTimer();return;}
    if(baseLayerCoverage(host.value,'satellite',true)>=MIN_TILE_COVERAGE) {
      if(satelliteState.value!=='ready') {
        active.satellite.setOpacity?.(1);
        active.labels.setMap?.(map);
      }
      if (baseLayerCoverage(host.value,'satellite')>=MIN_TILE_COVERAGE) {
        satelliteState.value='ready';
        uncoveredAt=0;
        return;
      }
    }
    if (satelliteState.value==='ready') {
      active.satellite.setOpacity?.(.001);
      active.labels.setMap?.(null);
      satelliteState.value='loading';
    }
    if (!uncoveredAt) uncoveredAt=performance.now();
    if(performance.now()-uncoveredAt>=24_000) fallback();
  },350);
}
function pinContent(event:TaskObservation) {
  const node=document.createElement('span');
  const active=event.eventId===focus.value?.eventId;
  node.className=`task-event-pin${active?' active':''}${active && isLock.value?' locked':''}`;
  node.title=`${cameraName(event.channelId)} · ${date(event.occurredAt)}`;
  if (active) {
    const label=document.createElement('span');
    label.className='task-event-tag';
    label.textContent=`${isLock.value?'定位确认':'事件点位'} · ${cameraName(event.channelId)}`;
    node.append(label);
  }
  node.setAttribute('aria-label',node.title);
  return node;
}
function draw() {
  if (!map || !sdk) return;
  const signature=JSON.stringify(rows.value.map(r=>[r.eventId,r.position]));
  const fingerprint=JSON.stringify([signature,focus.value?.eventId,isLock.value]);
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
  switchLayers();
  routeWork?.sync(eventSegments(rows.value,current.value?.result?.detector).slice(-25));
}
watch([rows,focus,satellite,isLock,()=>current.value?.result?.detector],draw);
onMounted(async()=>{
  void refresh();
  void refreshChannels();
  await nextTick();
  void initMap();
  timer=setInterval(()=>void refresh(),2000);
});
onBeforeUnmount(()=>{
  disposed=true;
  if(timer) clearInterval(timer);
  wipeMedia();
  resetMap();
});
</script>

<template>
  <Page>
    <div class="mission-console">
      <header class="mission-header">
        <div>
          <div class="mission-kicker"><span></span> 视频智能 / 事件工作台</div>
          <h1>天眼 · 视觉任务</h1>
          <p>地图定位、机位直播和事发回放，在一个工作台里完成。</p>
        </div>
        <div class="mission-actions">
          <span class="mission-fixture">合成演练环境</span>
          <Button type="primary" :aria-expanded="composer" @click="composer=!composer">{{composer?'收起配置':'+ 新建任务'}}</Button>
        </div>
      </header>

      <section v-if="composer" class="mission-composer mission-panel" aria-label="新建视觉任务">
        <div class="mission-section-title"><h2>选择任务模板</h2><Button size="small" :disabled="busy" @click="action('fixture')">启动合成机位</Button></div>
        <div class="mission-modes" aria-label="任务模板">
          <button v-for="mode in missionModes" :key="mode.value" type="button" :aria-pressed="template===mode.value"
            :class="{chosen:template===mode.value}" @click="template=mode.value">
            <span>模板 {{mode.code}}</span><strong>{{mode.label}}</strong><small>{{mode.note}}</small>
          </button>
        </div>
        <div class="mission-fields">
          <label>检测类型 <Select v-model:value="detector" :options="detectors" aria-label="检测类型" /></label>
          <label v-if="detector==='SYNTHETIC_FACE'">合成角色 <Select v-model:value="subject" :options="actors" aria-label="合成角色" /></label>
          <template v-if="template==='CONTINUOUS_LIVE'">
            <label>间隔（秒） <InputNumber v-model:value="seconds" aria-label="扫描间隔（秒）" :min="5" :max="300" /></label>
            <label>时长（秒） <InputNumber v-model:value="duration" aria-label="任务时长（秒）" :min="5" :max="28800" /></label>
          </template>
          <template v-if="template==='ARCHIVE'">
            <label>开始 <Input v-model:value="begin" aria-label="开始时间" type="datetime-local" /></label>
            <label>结束 <Input v-model:value="end" aria-label="结束时间" type="datetime-local" /></label>
          </template>
          <label class="mission-channel-field">扫描机位
            <Select v-model:value="channelIds" mode="multiple" :options="channelOptions" :max-tag-count="2"
              placeholder="全部授权合成机位" aria-label="扫描机位" @dropdown-visible-change="open=>{ if(open) void refreshChannels(); }" />
          </label>
          <Button type="primary" :loading="busy" @click="create">发起检测</Button>
        </div>
        <p class="mission-hint">{{modeInfo.note}} 人形检测不做跨机位身份关联。</p>
      </section>
      <Alert v-if="notice" :message="notice" type="info" show-icon />
      <Alert v-if="issue" :message="issue" type="warning" show-icon />
      <Alert v-if="serviceIssue" message="任务同步中断，画面保留最后一次同步结果，不代表实时状态。" type="warning" show-icon>
        <template #action><Button size="small" @click="refresh">重试同步</Button></template>
      </Alert>
      <Alert v-if="current?.lastFailure" :message="current.lastFailure" type="warning" show-icon />

      <section class="mission-status mission-panel" aria-label="任务记录与进度">
        <div class="mission-context">
          <div class="mission-eyebrow">活动任务</div>
          <Select :value="selected || undefined" placeholder="选择任务" aria-label="选择任务" :options="tasks.map(t=>({
            label:`${t.name} · ${statusText[t.state]??t.state} · ${t.id.slice(-8)}`,value:t.id
          }))" @change="value=>selectTask(String(value))" />
        </div>
        <div class="mission-metric"><span>{{rows.length>=eventLimit?'已载入命中':'命中事件'}}</span><strong>{{rows.length.toString().padStart(2,'0')}}</strong></div>
        <div class="mission-metric"><span>命中机位</span><strong>{{eventCameras.toString().padStart(2,'0')}}</strong></div>
        <div class="mission-sync">
          <span class="mission-chip" :data-tone="signal.tone"><i aria-hidden="true"></i>{{signal.text}}</span>
          <small v-if="lastSynced">同步于 {{shortTime(lastSynced)}}</small>
        </div>
        <Button v-if="canStop" danger :disabled="busy" @click="action('stop')">停止任务</Button>
        <div v-if="current" class="mission-progress">
          <span>{{statusText[current.state]??current.state}}</span>
          <Progress :percent="percent" size="small" :status="current.state==='FAILED'?'exception':undefined" />
        </div>
      </section>

      <div class="task-observation-grid">
        <section class="mission-panel mission-map-panel" aria-label="事件地图">
          <div class="mission-section-title">
            <div><div class="mission-eyebrow">01 / 空间定位</div><h2>事件地图</h2></div>
            <div class="mission-map-actions">
              <Button size="small" :disabled="mapBooting || !!mapWarning || !rows.length" @click="fitMap">全部命中</Button>
              <Button size="small" :disabled="mapBooting || !!mapWarning || !rows.some(mapPosition)" :aria-pressed="satellite"
                :type="satellite?'primary':'default'" @click="satellite=!satellite">卫星视图</Button>
            </div>
          </div>
          <div class="task-map-shell">
            <!-- The map SDK owns the classes on the inner container after mounting. -->
            <div ref="host" class="task-map"></div>
            <div v-if="mapBooting || mapWarning" class="mission-map-cover">
              <span class="mission-eyebrow">地图服务</span>
              <strong>{{mapBooting?'正在连接高德地图…':'暂时无法加载地图'}}</strong>
              <span v-if="mapWarning">{{mapWarning}}</span>
              <Button v-if="mapWarning" size="small" @click="initMap">重试地图</Button>
            </div>
            <div v-else class="mission-map-badge" data-testid="map-base-status" role="status">
              {{satelliteState==='ready'?'卫星底图 · 高德':
                satelliteState==='loading'?'正在加载卫星底图…':
                roadState==='ready'?'路网底图 · 高德':
                roadState==='loading'?'正在加载路网底图…':'底图不可用 · 仅显示定位图层'}}
            </div>
          </div>
          <div class="mission-map-legend">
            <span><i class="legend-dot"></i>机位命中点</span>
            <span><i class="legend-line"></i>高德规划路线 · 非实际轨迹</span>
            <span v-if="drawnPaths>0" data-testid="planned-routes" :data-segments="drawnPaths">{{drawnPaths}} 段步行规划</span>
          </div>
          <div v-if="pendingPaths>0 || routeWarning || satelliteWarning || (focus && !hasCoordinate) || (!mapWarning && roadState==='unavailable' && satelliteState!=='ready')" class="mission-map-note">
            <span v-if="pendingPaths>0">正在获取高德步行路线…</span>
            <span v-if="routeWarning">部分路段不可用，未用直线替代。 <Button type="link" size="small" :disabled="pendingPaths>0" @click="routeWork?.retry()">重试路段</Button></span>
            <span v-if="!mapWarning && roadState==='unavailable' && satelliteState!=='ready'">
              底图没出画，机位、已规划路线和原始录像仍可查看。
              <Button type="link" size="small" :disabled="mapBooting" @click="retryMap">重试底图</Button>
            </span>
            <span v-if="satelliteWarning">{{satelliteWarning}}</span>
            <span v-if="focus && !hasCoordinate">该事件缺少事发时坐标，原始证据仍可查看。</span>
          </div>
        </section>

        <section class="mission-panel mission-evidence" aria-label="命中证据">
          <div class="mission-section-title">
            <div><div class="mission-eyebrow">02 / 原始画面</div><h2>命中证据</h2></div>
            <span v-if="focus" class="mission-counter">{{focusIndex+1}} / {{rows.length}}</span>
          </div>
          <template v-if="focus">
            <div class="mission-evidence-id">
              <div><h3>{{cameraName(focus.channelId)}}</h3><small>通道尾号 {{focus.channelId.slice(-6)}}</small></div>
              <div><strong>{{shortTime(Date.parse(focus.occurredAt))}}</strong><small>{{isLost && autoFollow?'最近一次命中 · 非实时':'事件发生时间'}}</small></div>
            </div>
            <div v-if="still" class="task-snapshot" :style="stillSize ? {aspectRatio:`${stillSize.width} / ${stillSize.height}`} : undefined">
              <img :src="still" alt="事件原始截图" @load="readStillSize" @error="mediaError='原始截图无法显示'" />
              <span v-if="stillSize" class="task-box" aria-hidden="true" :style="{left:`${focus.box.x/stillSize.width*100}%`,top:`${focus.box.y/stillSize.height*100}%`,
                width:`${focus.box.width/stillSize.width*100}%`,height:`${focus.box.height/stillSize.height*100}%`}"></span>
              <span class="mission-evidence-overlay">事发抓拍</span>
            </div>
            <Alert v-if="mediaError" :message="mediaError" type="warning">
              <template #action><Button size="small" @click="show(focus,autoFollow)">重试证据</Button></template>
            </Alert>
            <div class="mission-evidence-controls">
              <button type="button" :aria-pressed="evidenceMode==='event'" @click="evidenceMode='event'">原始回放</button>
              <button v-if="liveOffer" type="button" :aria-pressed="evidenceMode==='live'" @click="evidenceMode='live'">机位直播</button>
            </div>
            <FacePreview v-if="liveOffer && evidenceMode==='live'" :key="liveOffer" :offer-url="liveOffer" />
            <template v-else>
              <video v-if="clip" :key="clip" :src="clip" class="mission-replay" controls playsinline preload="metadata" @loadedmetadata="seek" @error="mediaError='原始录像无法播放'"></video>
              <p v-if="clip" class="mission-hint">原始画面 · 已定位到事件时间</p>
              <p v-else class="mission-hint" role="status">{{mediaLoading?'正在读取原始录像…':'此事件没有可播放的录像'}}</p>
            </template>
          </template>
          <div v-else class="mission-empty">
            <span class="mission-crosshair" aria-hidden="true">⌖</span>
            <strong>{{running?'等待第一条命中':'暂无命中证据'}}</strong>
            <span>{{current?'只有任务产生并保存的命中才会出现在这里。':'创建任务，或选择历史任务查看证据。'}}</span>
          </div>
        </section>
      </div>

      <section class="mission-timeline-panel mission-panel" aria-label="命中时间轴">
        <div class="mission-section-title">
          <div><div class="mission-eyebrow">03 / 历史记录</div><h2>命中时间轴</h2></div>
          <div v-if="rows.length" class="mission-timeline-actions">
            <Button v-if="olderCursor" size="small" :loading="olderLoading" @click="loadOlder">加载更早事件</Button>
            <Button size="small" :disabled="focusIndex<=0" @click="stepEvidence(-1)">上一条</Button>
            <Button size="small" :disabled="focusIndex>=rows.length-1" @click="stepEvidence(1)">下一条</Button>
            <Button size="small" :type="autoFollow?'primary':'default'" :aria-pressed="autoFollow"
              @click="autoFollow?autoFollow=false:resumeFollow()">{{autoFollow?'跟随最新：开':'跟随最新：关'}}</Button>
          </div>
        </div>
        <div v-if="timeline.length" ref="timelineHost" class="task-timeline">
          <template v-for="tick in timeline" :key="tick.key">
            <button v-if="tick.event" type="button" class="task-tick" :class="{ selected:focus?.eventId===tick.event.eventId }"
              :data-event-id="tick.event.eventId"
              :data-event-kind="tick.label==='目标锁定' || tick.label==='重新命中' ? 'lock' : undefined"
              :aria-pressed="focus?.eventId===tick.event.eventId" @click="show(tick.event)"
              @keydown.left.prevent="stepEvidence(-1)" @keydown.right.prevent="stepEvidence(1)">
              <small><span></span>{{shortTime(tick.at)}} · {{tick.label}}</small>
              <strong>{{cameraName(tick.event.channelId)}}</strong>
              <small>通道 {{tick.event.channelId.slice(-6)}} · {{mapPosition(tick.event)?'已定位':'位置缺失'}}</small>
            </button>
            <div v-else class="task-tick lost"><small><span></span>{{shortTime(tick.at)}}</small><strong>{{tick.label}}</strong><small>没有推测当前位置</small></div>
          </template>
        </div>
        <div v-else class="mission-hint">尚无事件。命中后，点击时间轴可定位机位并播放原始录像。</div>
        <p v-if="olderError" class="mission-hint" role="status">更早事件未能加载，当前回放不受影响。可再试一次。</p>
        <p v-if="legacyHistory" class="mission-hint" role="status">当前服务暂只返回最早一批事件，升级后可浏览完整时间轴。</p>
        <details v-if="batch?.results.length" class="mission-batch">
          <summary>最近一轮机位结果（{{batch.results.length}}）</summary>
          <div class="mission-batch-tags">
            <Tag v-for="r in batch.results" :key="r.unitId" :color="r.verdict==='HIT'?'red':r.verdict==='ERROR'?'orange':'default'">
              {{cameraName(r.channelId)}} · {{verdictText[r.verdict]??r.verdict}}
            </Tag>
          </div>
        </details>
      </section>
    </div>
  </Page>
</template>

<style scoped src="./mission-console.css"></style>
