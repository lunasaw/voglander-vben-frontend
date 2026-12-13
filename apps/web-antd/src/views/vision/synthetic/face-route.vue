<script setup lang="ts">
import type { FixtureCamera } from './face-map-route';

import type { AMapSdk, Marker, Point, Surface } from '#/views/device/map/amap';

import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';

import { Page } from '@vben/common-ui';

import { Alert, Button, Card, Empty, Input, Modal, Space, Tag } from 'ant-design-vue';

import { requestClient } from '#/api/request';
import { loadSdk, toMapPoint } from '#/views/device/map/amap';

import { createWalkingPlanner, walkSegments } from './event-walking-route';
import type { WalkingSdk } from './event-walking-route';
import { CAMERAS, observedRoute, ZONES } from './face-map-route';
import FacePreview from './face-preview.vue';
import { evidence, time } from './workspace';

interface Subject { id: string; label: string; reference: string }
interface Recorded {
  id: number; at: number; elapsed: number; mediaOffset?: null | number; camera?: FixtureCamera; kind: string;
  evidence?: string; box?: null | number[]; score?: number;
}
interface Run {
  id: string; subject: string; status: 'complete' | 'failed' | 'running'; error?: string;
  events?: Recorded[]; recordings?: Partial<Record<FixtureCamera,string>>;
}
interface Roster { actors: Subject[]; runs: Run[]; ready: boolean; model: string; period: number; lockedPeriod?: number }
interface Device {
  deviceId: string; raw?: null | Point; coordinateSystem: string;
}
interface Overview { webKey: string; bindings: Record<string,string>; devices: Device[] }

const router=useRouter();
const hasMissionConsole=router.hasRoute('VisionTasks');
const PREFIX='/api/v1/synthetic-vision/face';
const MAP='/api/v1/device-map';
const ACTIONS: Record<string,string> = { locked:'目标锁定', lost:'目标丢失', reacquired:'重新命中',
  unavailable:'机位异常', uncertain:'待确认', match:'同一角色', different:'不同角色', empty:'未看到脸', failed:'抓拍失败' };
const roster=ref<Roster>();
const names=ref<Record<string,string>>({});
const selected=ref('');
const filter=ref('');
const actionFailure=ref('');
const statusFailure=ref('');
const failure=computed(()=>actionFailure.value || statusFailure.value);
const mapAlert=ref('');
const missingMapKey=ref(false);
const routingUnavailable=ref(false);
const job=ref<Run>();
const runId=ref('');
const busy=ref(false);
const view=ref<HTMLElement>();
const active=ref<Recorded>();
const photo=ref('');
const photoError=ref(false);
const mediaMode=ref<'live'|'record'>('live');
const clip=ref('');
const clipError=ref(false);
const pinned=ref(false);
const isLive=computed(()=>job.value?.status==='running');
const clipId=computed(()=>active.value?.camera&&job.value?.recordings?.[active.value.camera]);
let clipEpoch=0;
function clearClip(){
  clipEpoch++;
  if(clip.value) URL.revokeObjectURL(clip.value);
  clip.value='';
  clipError.value=false;
}
async function replay(){
  clearClip();
  mediaMode.value='record';
  const key=clipId.value;
  if(!key){clipError.value=true;return;}
  const guard=clipEpoch;
  try{
    const url=await evidence(key);
    if(guard===clipEpoch&&serving)clip.value=url;
    else URL.revokeObjectURL(url);
  }catch{if(guard===clipEpoch)clipError.value=true;}
}
function playbackAnchor(){return active.value?.mediaOffset??active.value?.elapsed??0;}
function cueClip(event:Event){
  const video=event.currentTarget as HTMLVideoElement;
  video.currentTime=Math.max(0,playbackAnchor()-4);
}
function stopClip(event:Event){
  const video=event.currentTarget as HTMLVideoElement;
  if(video.currentTime>=playbackAnchor()+6&&!video.paused) video.pause();
}
function backToLive(){
  pinned.value=false;
  mediaMode.value='live';
  clearClip();
  const point=progress.value.filter(e=>['locked','lost','reacquired'].includes(e.kind)).at(-1);
  if(point)void selectEvent(point);
}
const modal=ref(false);
const satellite=ref(false);
const ready=ref(false);
const zoneFilter=ref<''|FixtureCamera>('');
const overview=ref<Overview>();
const pts=ref<Record<string,Point>>({});
let map:Surface|undefined;
type GeoSdk = AMapSdk & WalkingSdk & {
  Polygon: new (options: object) => Marker;
  Polyline?: new (options: object) => Marker;
};
let sdk:GeoSdk|undefined;
let labels:Marker[]=[];
let planWalk:ReturnType<typeof createWalkingPlanner>|undefined;
let routeVersion=0;
const streets=new Map<string,{line?:Marker; unavailable?:boolean}>();
const historical=new Map<number,Marker>();
const observedPoints=new Map<number,Point>();
const requestedPins=new Set<number>();
const routeHit=(e:Recorded)=>['locked','reacquired'].includes(e.kind);
let timer:ReturnType<typeof setInterval>|undefined;
let serving=true;
let reading=false;
let photoEpoch=0;
let mapEpoch=0;
let loaded=false;
const refs= new Map<string,string>();
const converted=new Map<string,Point>();
const latest=ref('');
const suspects=computed(()=>(roster.value?.actors??[]).filter(a=>term(a.id).includes(term(filter.value))||term(a.label).includes(term(filter.value))));
function term(s:string){return s.trim().toLowerCase();}
const progress=computed(()=>(job.value?.events??[]).filter(e=>['locked','lost','reacquired','unavailable','uncertain'].includes(e.kind)));
const observations=computed(()=>(job.value?.events??[]).filter(e=>e.camera&&(!zoneFilter.value||e.camera===zoneFilter.value)));
const phase=computed(()=>progress.value.at(-1)?.kind??(job.value?.status==='running'?'scanning':'idle'));
const running=computed(()=>busy.value|| job.value?.status==='running');
const phaseText=computed(()=>({ idle:'等待搜索',scanning:'扫描机位',locked:'目标已锁定',lost:'目标丢失',
  reacquired:'另一机位重新命中',unavailable:'机位暂不可用',uncertain:'需要复核' })[phase.value]??phase.value);

async function updateRoster(s:Roster) {
  roster.value=s;
  selected.value ||= s.actors[0]?.id??'';
  const images:Record<string,string>={};
  for(const role of s.actors){
    if(!refs.has(role.reference)){
      try{
        const src=await evidence(role.reference);
        if(!serving){URL.revokeObjectURL(src);return;}
        refs.set(role.reference,src);
      }catch{continue;}
    }
    images[role.id]=refs.get(role.reference)!;
  }
  names.value=images;
}
async function status(){
  if(reading)return;
  reading=true;
  const target=runId.value;
  try{
    if(!roster.value) await updateRoster(await requestClient.get<Roster>(PREFIX,{suppressGlobalError:true}));
    if(runId.value!==target||!serving)return;
    if(target){
      const result=await requestClient.get<Run>(`${PREFIX}/${target}`,{suppressGlobalError:true});
      if(runId.value!==target||!serving)return;
      statusFailure.value=result.status==='failed' ? result.error??'任务未完成' : '';
      job.value=result;
      for(const known of result.events??[]){
        if(routeHit(known)&&!observedPoints.has(known.id)) void locate(known,false);
      }
      const last=(result.events??[]).filter(x=>x.kind==='locked'||x.kind==='lost'||x.kind==='reacquired').at(-1);
      if(last&&latest.value!==String(last.id)){
        latest.value=String(last.id);
        if(pinned.value)return;
        if(last.evidence){
          void selectEvent(last);
        } else {
          clearEvidence();
          active.value=last;
        }
      }
    }else statusFailure.value='';
  }catch{
    if(serving&&runId.value===target)statusFailure.value='演练服务未启用或任务已经过期。';
  }
  finally{reading=false;}
}
async function prepare(){
  busy.value=true;actionFailure.value='';statusFailure.value='';
  try{
    await updateRoster(await requestClient.post<Roster>(`${PREFIX}/prepare`,{}));
  }catch{actionFailure.value='无法登记固定合成样本，请检查模型、素材和证据存储。';}
  finally{busy.value=false;}
}
async function start(){
  busy.value=true;actionFailure.value='';statusFailure.value='';
  try{
    const r=await requestClient.post<{id:string}>(`${PREFIX}/search`,{subject:selected.value});
    runId.value=r.id;
    sessionStorage.setItem('vog-face-run',r.id);
    job.value={id:r.id,subject:selected.value,status:'running',events:[]};
    latest.value='';
    pinned.value=false;
    mediaMode.value='live';
    clearEvidence();
    active.value=undefined;
    historical.forEach(marker=>map?.remove(marker));
    historical.clear();
    clearPlannedRoute();
    observedPoints.clear();
    requestedPins.clear();
    await status();
  }catch{actionFailure.value='任务创建失败，请稍后重试。';}
  finally{busy.value=false;}
}

function pin(text:string,match:boolean){
  const el=document.createElement('span');
  el.className=match?'face-map-pin face-map-hit':'face-map-pin';
  el.textContent=text;
  return el;
}
async function baseMap(){
  try{
    overview.value=await requestClient.get<Overview>(MAP,{suppressGlobalError:true});
    missingMapKey.value=!overview.value.webKey?.trim();
    if(missingMapKey.value)return;
    await nextTick();
    sdk=await loadSdk(overview.value.webKey) as GeoSdk;
    if(!view.value||!serving)return;
    planWalk=createWalkingPlanner(sdk);
    map=new sdk.Map(view.value,{zoom:16,viewMode:'2D',mapStyle:'amap://styles/darkblue',resizeEnable:true});
    map.on('complete',()=>{ready.value=true;});
    if(sdk.Scale)map.addControl(new sdk.Scale({position:'LB'}));
    await refreshZones();
    for(const prior of progress.value.filter(routeHit)) void locate(prior,false);
    if(active.value?.camera) void locate(active.value);
  }catch{mapAlert.value='设备地图不可用；请检查高德代理及五台演练机位的国标设备绑定。';}
}
async function canonical(point: null | Point, datum:string):Promise<null | Point>{
  if(!point||!sdk)return null;
  const key=datum+':'+point.join(',');
  const existing=converted.get(key);
  if(existing)return existing;
  for(let retry=0;retry<3 && serving;retry++){
    const actual=await toMapPoint(sdk,point,datum);
    if(actual){converted.set(key,actual);return actual;}
    if(datum==='UNKNOWN')break;
  }
  return null;
}
async function refreshZones(){
  if(!map||!sdk||!overview.value)return;
  const current={...pts.value};
  for(const zone of CAMERAS){
    const d=overview.value.devices.find(x=>x.deviceId===overview.value?.bindings[zone]);
    if(!d)continue;
    const p=await canonical(d.raw??null,d.coordinateSystem);
    if(p)current[zone]=p;
  }
  if(!map||!sdk||!serving)return;
  pts.value=current;
  labels.forEach(marker=>map?.remove(marker));
  labels=[];
  for(const zone of CAMERAS){
    const pos=current[zone];
    if(!pos)continue;
    const [x,y]=pos;
    const dx=.00022,dy=.00017;
    if(sdk.Polygon){
      const region=new sdk.Polygon({path:[[x-dx,y-dy],[x+dx,y-dy],[x+dx,y+dy],[x-dx,y+dy]],
        strokeColor:zone==='north'?'#42c6fb':'#c2b1ff',strokeOpacity:.92,strokeWeight:2,
        fillColor:zone==='north'?'#379bd3':'#8463e9',fillOpacity:.25,zIndex:200});
      map.add(region);labels.push(region);
    }
    const label=new sdk.Marker({position:pos,anchor:'bottom-center', content:pin(ZONES[zone],false),zIndex:500});
    label.on('click',()=>{zoneFilter.value=zone;});
    map.add(label);labels.push(label);
  }
  if(!loaded&&labels.length){map.setFitView(labels,false,[95,90,95,90],17);loaded=true;}
  if(!labels.length)mapAlert.value='演练区域尚无国标坐标上报；不会画默认假点。';
}
function imagery(){
  if(!map||!sdk)return;
  satellite.value=!satellite.value;
  map.setLayers(satellite.value?[new sdk.TileLayer.Satellite(),new sdk.TileLayer.RoadNet()]:[new sdk.TileLayer()]);
}
function refreshRoutePins(){
  for(const item of observedRoute(progress.value,observedPoints)){
    const event=progress.value.find(e=>e.id===item.id);
    const marker=historical.get(item.id);
    if(!event?.camera||!marker)continue;
    const label=pin(`${String(item.order).padStart(2,'0')} · ${ZONES[event.camera]} · +${Math.floor(event.mediaOffset??event.elapsed)}s`,true);
    label.dataset.routeOrder=String(item.order);
    if(item.heading!==null){
      const arrow=document.createElement('span');
      arrow.className='fixture-route-heading';
      arrow.style.transform=`rotate(${item.heading}deg)`;
      arrow.textContent='➜';
      arrow.setAttribute('aria-label','下一已见机位方向（非实际行走路线）');
      label.append(arrow);
    }
    marker.setContent(label);
  }
}
function clearPlannedRoute(){
  routeVersion++;
  for(const segment of streets.values()) if(segment.line) map?.remove(segment.line);
  streets.clear();
  routingUnavailable.value=false;
}
function refreshPlannedRoute(){
  if(!map||!sdk||!planWalk)return;
  const version=routeVersion;
  for(const leg of walkSegments(progress.value,observedPoints)){
    if(streets.has(leg.key))continue;
    streets.set(leg.key,{});
    void planWalk(leg.start,leg.end).then(path=>{
      if(version!==routeVersion||!serving||!map||!sdk)return;
      if(!path||!sdk.Polyline){
        streets.set(leg.key,{unavailable:true});
        routingUnavailable.value=true;
        return;
      }
      const line=new sdk.Polyline({path,strokeColor:'#fa456a',strokeOpacity:.85,strokeWeight:4,
        strokeStyle:'dashed',lineJoin:'round',zIndex:450});
      map.add(line);
      streets.set(leg.key,{line});
    });
  }
}
async function locate(e:Recorded,focus=true){
  if(!map||!sdk||!e.camera)return;
  const task=runId.value;
  const seq=focus?++mapEpoch:mapEpoch;
  if(!focus&&requestedPins.has(e.id))return;
  if(!focus)requestedPins.add(e.id);
  try{
    let real=observedPoints.get(e.id);
    if(!real){
      const location=await requestClient.get<null|Device>(`${MAP}/position-at`,{
        params:{source:e.camera,millis:Math.floor(e.at*1000)},suppressGlobalError:true,
      });
      real=(location&&await canonical(location.raw??null,location.coordinateSystem))??undefined;
    }
    if(task!==runId.value||!map||!serving)return;
    if(!real){
      if(focus&&seq===mapEpoch)mapAlert.value='没有此时刻的设备位置，已保留截图但不伪造点位。';
      return;
    }
    if(focus&&seq===mapEpoch)mapAlert.value='';
    if(routeHit(e)&&!historical.has(e.id)){
      const marker=new sdk.Marker({position:real,anchor:'bottom-center',zIndex:2000,content:pin(ZONES[e.camera],true)});
      marker.on('click',()=>{void selectEvent(e,true);});
      map.add(marker);
      historical.set(e.id,marker);
      observedPoints.set(e.id,real);
      refreshRoutePins();
      refreshPlannedRoute();
    }
    if(focus&&seq===mapEpoch)map.setZoomAndCenter(Math.max(17,map.getZoom()),real);
  }catch{if(focus&&seq===mapEpoch)mapAlert.value='历史机位坐标不可用。';}
  finally{if(!focus&&task===runId.value)requestedPins.delete(e.id);}
}
function fitRoute(){
  const observed=[...historical.values()];
  if(observed.length)map?.setFitView(observed,false,[80,80,80,80],17);
}
function clearEvidence(){
  clearClip();
  photoEpoch++;
  mapEpoch++;
  if(photo.value)URL.revokeObjectURL(photo.value);
  photo.value='';
  photoError.value=false;
}
async function selectEvent(e:Recorded, replayEvent=false){
  clearEvidence();
  active.value=e;
  if(replayEvent){pinned.value=true;void replay();}
  else mediaMode.value='live';
  const guard=photoEpoch;
  if(e.evidence){
    void locate(e);
    try{
      const uri=await evidence(e.evidence);
      if(guard===photoEpoch&&serving)photo.value=uri;
      else URL.revokeObjectURL(uri);
    }catch{if(guard===photoEpoch)photoError.value=true;}
  }
}
onMounted(()=>{
  runId.value=sessionStorage.getItem('vog-face-run')??'';
  void baseMap();
  void status();
  timer=setInterval(()=>{void status();},900);
});
onBeforeUnmount(()=>{
  serving=false;
  clearInterval(timer);
  clearEvidence();
  refs.forEach(uri=>URL.revokeObjectURL(uri));
  clearPlannedRoute();
  map?.destroy();map=undefined;
});
</script>

<template>
  <Page title="天眼演练" description="选定一张已登记的合成人脸；按真实观测时间在地图上锁定、丢失、重新命中。">
    <div class="face-shell">
      <Alert type="info" show-icon message="这里是独立的五机位合成演练。任务模板、进度和历史证据统一在视觉任务工作台查看。">
        <template v-if="hasMissionConsole" #action>
          <Button type="primary" size="small" @click="router.push({name:'VisionTasks'})">打开天眼工作台</Button>
        </template>
      </Alert>
      <Alert v-if="failure" type="error" show-icon :message="failure" />
      <Card>
        <div class="face-search">
          <div class="face-actor">
            <Input v-model:value="filter" placeholder="检索演练角色名 / 代号" aria-label="搜索人脸" />
            <button v-for="actor in suspects" :key="actor.id" type="button" :disabled="running"
              :class="['actor',{'actor-picked':selected===actor.id}]" @click="selected=actor.id">
              <img v-if="names[actor.id]" :src="names[actor.id]" :alt="actor.label" />
              <span>{{ actor.label }}</span>
            </button>
          </div>
          <Space>
            <Button v-if="!roster?.actors.length" :disabled="!roster?.ready" :loading="busy" @click="prepare">登记合成样本</Button>
            <Button type="primary" :disabled="!selected" :loading="running" @click="start">开始人脸检索</Button>
          </Space>
        </div>
      </Card>
      <div class="face-console">
        <Card title="区域与观测路线">
          <template #extra><Tag :color="phase==='lost'?'orange':phase==='locked'||phase==='reacquired'?'red':'blue'" data-testid="face-phase">{{ phaseText }}</Tag></template>
          <div class="map-top">
            <Space wrap>
              <Button size="small" :disabled="!ready" @click="imagery">{{ satellite?'矢量底图':'卫星底图' }}</Button>
              <Button size="small" :disabled="!ready || !progress.length" @click="fitRoute">查看已见路线</Button>
              <Button size="small" @click="zoneFilter=''">所有区域</Button>
              <Button v-for="camera in CAMERAS" :key="camera" size="small"
                :type="zoneFilter===camera?'primary':'default'" @click="zoneFilter=camera">{{ ZONES[camera].slice(0,3) }}</Button>
            </Space>
            <small>常规 {{ roster?.period??5 }} 秒 · 命中机位 {{ roster?.lockedPeriod??1 }} 秒</small>
          </div>
          <div v-if="mapAlert || routingUnavailable" class="map-alerts">
            <Alert v-if="mapAlert" type="warning" show-icon :message="mapAlert" />
            <Alert v-if="routingUnavailable" type="warning" show-icon message="部分高德步行规划不可用，只显示已确认命中点。" />
          </div>
          <div class="face-map-frame" :class="{ 'map-without-key': missingMapKey }">
            <div v-if="missingMapKey" role="status" class="face-map map-placeholder">
              <div>
                <p class="font-medium">地图待配置</p>
                <p class="text-sm text-muted-foreground">配置高德 JS Key 后可查看底图，演练事件和回放仍可使用。</p>
              </div>
            </div>
            <div v-else ref="view" class="face-map" aria-label="演练区域地图"></div>
            <div v-if="ready&&running&&phase!=='reacquired'" class="face-sweep" aria-hidden="true"></div>
          </div>
          <p class="face-caption">红色编号为已确认命中。红色虚线为高德步行规划路线，不是实际行走轨迹。<br />事件时间轴 · 点击命中节点回放</p>
          <div class="face-route-flow" role="group" aria-label="事件时间轴">
            <button v-for="e in progress.filter(r=>['locked','lost','reacquired'].includes(r.kind))"
              :key="e.id" type="button" :class="['route-step',e.kind]" :data-kind="e.kind"
              @click="selectEvent(e,true)">
              <span>{{ time(e.at) }} · +{{ Math.floor(e.mediaOffset??e.elapsed) }}s</span><strong>{{ ACTIONS[e.kind] }}</strong><small>{{ e.camera?ZONES[e.camera]:'盲区 · 不绘位置' }}</small>
            </button>
            <span v-if="!progress.some(e=>e.kind==='locked')">等待第一条可确认的机位观测。</span>
          </div>
        </Card>
        <Card title="摄像头证据">
          <template #extra><Tag v-if="active?.camera" color="red">{{ ZONES[active.camera] }}</Tag></template>
          <div v-if="photo && active" class="evidence-frame">
            <img :src="photo" alt="高德命中点对应原始机位截图" />
            <div v-if="active.box?.length===4" class="face-bbox" :style="{
              left:`${active.box[0]! * 100}%`, top:`${active.box[1]! * 100}%`,
              width:`${(active.box[2]! - active.box[0]!) * 100}%`,height:`${(active.box[3]! - active.box[1]!) * 100}%`,
            }"><span>脸部匹配</span></div>
          </div>
          <Empty v-else :description="photoError?'抓拍已过期':active?.kind==='lost'?'盲区没有观测证据':'点击地图点位或时间线，查看原始抓拍'" />
          <p v-if="active" class="face-caption">{{ time(active.at) }} · 演练 +{{ Math.floor(active.mediaOffset??active.elapsed) }}s<span v-if="active.score"> · 相似度 {{ active.score.toFixed(3) }}</span></p>
          <Button v-if="photo" @click="modal=true">打开原始截图</Button>
          <Button v-if="pinned && isLive && !active?.evidence" size="small" @click="backToLive">返回实时观测</Button>
          <div v-if="active?.evidence" class="face-media">
            <Space>
              <Button v-if="isLive" size="small" :type="mediaMode==='live'?'primary':'default'" @click="backToLive">机位直播</Button>
              <Button size="small" :type="mediaMode==='record'?'primary':'default'" @click="replay">事件附近回放</Button>
            </Space>
            <FacePreview v-if="isLive && mediaMode==='live' && active.camera" :key="`${runId}/${active.camera}`" :run="runId" :camera="active.camera" />
            <template v-else-if="mediaMode==='record'">
              <div role="status">{{ clipError?'这条事件没有可播放的录像。':clip?'机位历史回放 · 命中前 4 秒至后 6 秒':'正在加载事件录像' }}</div>
              <video v-if="clip" :key="clip" :src="clip" controls autoplay muted playsinline preload="metadata"
                @loadedmetadata="cueClip" @timeupdate="stopClip" @error="clipError=true"></video>
            </template>
            <p v-else>本次直播已结束，可查看事件回放。</p>
          </div>
        </Card>
      </div>
      <Card title="逐机位检测记录">
        <p>常规：{{ roster?.period ?? 5 }} 秒 / 机位 · 锁定：命中机位 {{ roster?.lockedPeriod ?? 1 }} 秒 / 次</p>
        <Empty v-if="!observations.length" description="任务开始后这里会显示每轮机位结果。" />
        <div v-for="e in [...observations].reverse()" :key="e.id" class="face-observation">
          <span>+{{ e.elapsed }}s · {{ e.camera?ZONES[e.camera]:'' }}</span>
          <Tag :color="e.kind==='match'?'red':e.kind==='different'?'default':'blue'">{{ ACTIONS[e.kind]||e.kind }}</Tag>
          <Button size="small" :disabled="!e.evidence" @click="selectEvent(e)">查看证据</Button>
        </div>
      </Card>
    </div>
    <Modal :open="modal" :footer="null" width="760px" title="原始摄像头截图" @cancel="modal=false">
      <img v-if="photo" :src="photo" alt="未叠加检测框的原始抓拍" class="raw-shot" />
    </Modal>
  </Page>
</template>

<style>
.face-map-pin{display:block;padding:5px 9px;border-radius:6px;border:1px solid #66b5ee;background:#192f45;color:#d6efff;white-space:nowrap}
.face-map-hit{border-color:#ff728c;background:#6c1732;box-shadow:0 0 20px #ff386e9b;color:white}
:deep(.fixture-route-heading){display:inline-block;margin-inline-start:8px;color:#ff738e;text-shadow:0 0 10px #ff385f;font-size:16px}
</style>
<style scoped>
.face-shell{display:grid;gap:14px}.face-search,.face-actor,.map-top{display:flex;flex-wrap:wrap;align-items:center;gap:9px;justify-content:space-between}
.face-actor{justify-content:flex-start}.face-actor :deep(.ant-input){width:210px}
.actor{display:flex;align-items:center;gap:7px;padding:6px 10px;border:1px solid hsl(var(--border));border-radius:8px}
.actor-picked{border-color:hsl(var(--primary));background:hsl(var(--primary)/.09)}
.actor img{width:37px;height:44px;object-fit:cover;border-radius:4px}
.face-console{display:grid;grid-template-columns:minmax(0,1.95fr) minmax(280px,1fr);gap:14px}
.face-map-frame{position:relative;overflow:hidden;border-radius:8px;margin-top:10px;background:#0c1b29}
.face-map{height:clamp(340px,48vh,570px)}
.map-alerts{display:grid;gap:8px;margin-block-start:10px}
.map-without-key{background:hsl(var(--muted));color:hsl(var(--foreground))}
.map-placeholder{display:grid;place-items:center;padding:20px;text-align:center}
.face-sweep{position:absolute;inset:0 auto 0 0;width:15%;background:linear-gradient(90deg,transparent,#68c5ff30);border-right:1px solid #73c0f5;
  animation:face-scan 2.5s linear infinite;pointer-events:none;z-index:2200}
@keyframes face-scan{from{transform:translateX(-100%)}to{transform:translateX(670%)}}
.face-route-flow{display:flex;flex-wrap:wrap;gap:9px;margin-top:12px;align-items:center}
.route-step{display:grid;flex:1;min-width:120px;text-align:left;gap:4px;padding:9px;border-radius:8px;border:1px solid hsl(var(--border))}
.route-step.locked,.route-step.reacquired{border-color:#dc5069;color:#c73c5a}
.route-step.lost{border-style:dashed;color:#8e6533}
.route-step span,.route-step small,.face-caption,.map-top small{opacity:.72;font-size:12px}
.face-media{display:grid;gap:8px;margin-top:12px}
.face-media video{display:block;width:100%;max-height:340px;background:#102234;border-radius:7px}
.evidence-frame{position:relative;width:100%;background:#102234;border-radius:7px;overflow:hidden}
.evidence-frame img,.raw-shot{display:block;width:100%;border-radius:7px}
.face-bbox{position:absolute;border:2px solid #ff426d}.face-bbox span{position:absolute;bottom:100%;left:-2px;padding:0 3px;font-size:12px;background:#b32148;color:white;white-space:nowrap}
.face-observation{display:grid;grid-template-columns:1fr 90px 85px;align-items:center;gap:6px;padding:7px;border-bottom:1px solid hsl(var(--border))}
@media(max-width:950px){.face-console{grid-template-columns:1fr}}
@media(prefers-reduced-motion:reduce){.face-sweep{animation:none}}
:deep(.fixture-route-heading){display:inline-block;margin-inline-start:8px;color:#ff738e;text-shadow:0 0 10px #ff385f;font-size:16px}
</style>
