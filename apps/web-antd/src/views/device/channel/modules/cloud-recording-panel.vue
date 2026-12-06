<script setup lang="ts">
import type { RecordingClip, RecordingTimeline as Timeline, TimelineWindow } from '#/components/recording-timeline';

import { computed, onBeforeUnmount, ref } from 'vue';

import { useAppConfig } from '@vben/hooks';

import { Alert, Button, Checkbox } from 'ant-design-vue';

import { requestClient } from '#/api/request';
import RecordingTimeline from '#/components/RecordingTimeline.vue';
import { fallbackTimeline, isTimelineUnavailable, recordingGapAt, recordingGapBetween } from '#/components/recording-timeline';

const props=defineProps<{channelId:string;deviceId:string}>();
const api='/api/v1/cloud-recordings';
const { apiURL }=useAppConfig(import.meta.env,import.meta.env.PROD);
const hours=(time:number)=>{
  const d=new Date(time);
  return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,16);
};
const from=ref(hours(Date.now()-3600000));
const to=ref(hours(Date.now()+60000));
const timeline=ref<Timeline>();
const queried=ref<TimelineWindow>();
const clips=computed(() => timeline.value?.segments);
const busy=ref(false);
const error=ref('');
const playing=ref('');
const source=ref('');
const seekAt=ref('');
const continuePlayback=ref(true);
const playlist=computed(() =>
  (clips.value ?? []).slice(0,200).reverse());
let offsetSeconds=0;
let work:AbortController|undefined;
let media:AbortController|undefined;
function time(value:string){return new Date(value).toLocaleString();}
async function list(){
  work?.abort();
  const op=new AbortController();
  work=op;
  error.value='';
  busy.value=true;
  try{
    const a=new Date(from.value).getTime();
    const b=new Date(to.value).getTime();
    if(!Number.isFinite(a)||!Number.isFinite(b)||b<=a||b-a>7*86_400_000){
      error.value='请选择不超过 7 天的有效时段。';
      return;
    }
    const options = {
      params:{deviceId:props.deviceId,channelId:props.channelId,from:a,to:b},
      signal:op.signal,suppressGlobalError:true,
    };
    timeline.value = undefined;
    queried.value = undefined;
    const value = await requestClient.get<Timeline>(api+'/timeline', options)
      .catch(async (cause: unknown) => {
        if (op.signal.aborted || !isTimelineUnavailable(cause)) throw cause;
        return fallbackTimeline(await requestClient.get<RecordingClip[]>(api+'/list', options));
      });
    if(!op.signal.aborted){
      timeline.value=value;
      queried.value={from:a,to:b};
    }
  }catch{if(!op.signal.aborted)error.value='云录像查询不可用。请确认本站点已启用云录像及点播权限。';}
  finally{if(!op.signal.aborted)busy.value=false;}
}
async function play(clip:RecordingClip, offset=0){
  offsetSeconds=offset;
  media?.abort();
  const op=new AbortController();
  media=op;
  error.value='';
  source.value='';
  playing.value=clip.key;
  try{
    const result=await requestClient.post<{ticket:string}>(api+'/grant',
      {deviceId:props.deviceId,channelId:props.channelId,key:clip.key},
      {signal:op.signal,suppressGlobalError:true});
    if(op.signal.aborted)return;
    const url=new URL(apiURL.replace(/\/$/,'')+api+'/file/'+encodeURIComponent(clip.key),window.location.origin);
    url.searchParams.set('ticket',result.ticket);
    source.value=url.href;
  }catch{if(!op.signal.aborted){playing.value='';error.value='录像已移除或无法取得播放凭证。';}}
}
function seek(){
  const target=new Date(seekAt.value).getTime();
  if(!Number.isFinite(target)){
    error.value='请选择要跳转的时间。';
    return;
  }
  if (recordingGapAt(timeline.value,target)) {
    error.value='所选时间位于录像缺口，没有可播放的录像。';
    return;
  }
  // Adjacent files can overlap at whole-second resolution. Prefer the newer file.
  const clip=clips.value?.slice(0,200).find(({closedAt,startedAt}) =>
    Date.parse(startedAt)<=target && target<Date.parse(closedAt));
  if(!clip){
    error.value='所选时间没有已完成的录像。';
    return;
  }
  void play(clip,(target-Date.parse(clip.startedAt))/1000);
}
function videoLoaded(event:Event){
  const video=event.currentTarget as HTMLVideoElement;
  if(offsetSeconds>0){
    // Filesystem close time may be later than the final media frame.
    if(offsetSeconds>=video.duration){
      video.pause();
      error.value='所选时间已超出该片段的实际播放时长。';
      return;
    }
    video.currentTime=offsetSeconds;
  }
  offsetSeconds=0;
}
function playNext(){
  if(!continuePlayback.value)return;
  const index=playlist.value.findIndex(({key})=>key===playing.value);
  const next=index<0?undefined:playlist.value[index+1];
  if (next && recordingGapBetween(timeline.value,playlist.value[index],next)) {
    error.value='后续片段前存在录像缺口，已暂停连续播放。请选择下一个录像片段。';
    return;
  }
  if(next)void play(next);
}
onBeforeUnmount(()=>{work?.abort(); media?.abort();});
</script>

<template>
  <section aria-label="云端录像">
    <p>云端保存本通道已结束的录制片段。本机时间用于查询；录制中的片段要等分段或停止后才会显示。</p>
    <form class="cloud-tools" @submit.prevent="list">
      <label>开始 <input v-model="from" required type="datetime-local" /></label>
      <label>结束 <input v-model="to" required type="datetime-local" /></label>
      <Button html-type="submit" :loading="busy">查询云录像</Button>
    </form>
    <Alert v-if="error" :message="error" type="error" show-icon />
    <RecordingTimeline v-if="timeline && queried" :data="timeline" :window="queried" />
    <template v-if="clips">
      <p v-if="clips.length>200">仅显示最近 200 个片段，请缩短查询时段。</p>
      <form v-if="clips.length" class="cloud-tools" @submit.prevent="seek">
        <label>录像时间 <input v-model="seekAt" required step="1" type="datetime-local" /></label>
        <Button html-type="submit">跳转到录像时间</Button>
        <Checkbox v-model:checked="continuePlayback">按时间继续播放后续片段</Checkbox>
      </form>
      <ul v-if="clips.length" class="cloud-clips">
        <li v-for="clip in clips.slice(0,200)" :key="clip.key">
          {{ time(clip.startedAt) }} → {{ time(clip.closedAt) }}
          <Button size="small" :type="clip.key===playing?'primary':'default'" @click="play(clip)">播放云录像</Button>
        </li>
      </ul>
      <p v-else>这个时段没有已完成的云录像。</p>
    </template>
    <video v-if="source" :key="source" :src="source" aria-label="云端录像视频" referrerpolicy="no-referrer"
      autoplay muted playsinline controls
      @loadedmetadata="videoLoaded" @ended="playNext" @error="error='录像播放失败。可重新打开该片段取得新凭证。'"></video>
  </section>
</template>

<style scoped>
.cloud-tools{display:flex;flex-wrap:wrap;align-items:center;gap:.75rem;margin:.65rem 0}
.cloud-clips{max-height:12rem;overflow:auto}
.cloud-clips li{padding:.25rem 0}
video{display:block;width:100%;aspect-ratio:16/9;background:hsl(var(--background-deep))}
</style>
