<script setup lang="ts">
import { onBeforeUnmount, ref } from 'vue';

import { useAppConfig } from '@vben/hooks';

import { Alert, Button } from 'ant-design-vue';

import { requestClient } from '#/api/request';

const props=defineProps<{channelId:string;deviceId:string}>();
const api='/api/v1/cloud-recordings';
const { apiURL }=useAppConfig(import.meta.env,import.meta.env.PROD);
interface Clip {bytes:number;closedAt:string;key:string;startedAt:string}
const hours=(time:number)=>{
  const d=new Date(time);
  return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,16);
};
const from=ref(hours(Date.now()-3600000));
const to=ref(hours(Date.now()+60000));
const clips=ref<Clip[]>();
const busy=ref(false);
const error=ref('');
const playing=ref('');
const source=ref('');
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
    const value=await requestClient.get<Clip[]>(api+'/list',{
      params:{deviceId:props.deviceId,channelId:props.channelId,from:a,to:b},
      signal:op.signal,suppressGlobalError:true,
    });
    if(!op.signal.aborted)clips.value=value;
  }catch{if(!op.signal.aborted)error.value='云录像查询不可用。请确认本站点已启用云录像及点播权限。';}
  finally{if(!op.signal.aborted)busy.value=false;}
}
async function play(clip:Clip){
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
    <template v-if="clips">
      <p v-if="clips.length>200">仅显示最近 200 个片段，请缩短查询时段。</p>
      <ul v-if="clips.length" class="cloud-clips">
        <li v-for="clip in clips.slice(0,200)" :key="clip.key">
          {{ time(clip.startedAt) }} → {{ time(clip.closedAt) }}
          <Button size="small" :type="clip.key===playing?'primary':'default'" @click="play(clip)">播放云录像</Button>
        </li>
      </ul>
      <p v-else>这个时段没有已完成的云录像。</p>
    </template>
    <video v-if="source" :key="source" :src="source" aria-label="云端录像视频" referrerpolicy="no-referrer"
      autoplay muted playsinline controls @error="error='录像播放失败。可重新打开该片段取得新凭证。'"></video>
  </section>
</template>

<style scoped>
.cloud-tools{display:flex;flex-wrap:wrap;align-items:center;gap:.75rem;margin:.65rem 0}
.cloud-clips{max-height:12rem;overflow:auto}
.cloud-clips li{padding:.25rem 0}
video{display:block;width:100%;aspect-ratio:16/9;background:#0b111a}
</style>
