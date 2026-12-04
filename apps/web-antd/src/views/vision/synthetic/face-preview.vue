<script setup lang="ts">
import type { FixtureCamera } from './face-map-route';

import { onBeforeUnmount, ref, watch } from 'vue';
import { Button } from 'ant-design-vue';

import { requestClient } from '#/api/request';

const props=defineProps<{camera?:FixtureCamera;run?:string;offerUrl?:string}>();
const video=ref<HTMLVideoElement>();
const status=ref('正在连接机位直播');
const failed=ref(false);
let peer:RTCPeerConnection|undefined;
let pending:AbortController|undefined;
let timer:ReturnType<typeof setTimeout>|undefined;

function close(){
  pending?.abort();
  clearTimeout(timer);
  peer?.close();
  peer=undefined;
  if(video.value) video.value.srcObject=null;
}
function fail(){
  close();
  failed.value=true;
  status.value='机位直播暂不可用。仍可查看抓拍或回放。';
}
function playing(){
  clearTimeout(timer);
  status.value='机位直播中 · 非事件时刻';
}
async function connect(){
  close();
  failed.value=false;
  status.value='正在连接机位直播';
  const operation=new AbortController();
  pending=operation;
  const signal=operation.signal;
  timer=setTimeout(fail,12_000);
  try{
    const rtc=new RTCPeerConnection();
    peer=rtc;
    rtc.addTransceiver('video',{direction:'recvonly'});
    rtc.ontrack=(event)=>{
      if(!signal.aborted&&video.value&&event.track.kind==='video'){
        video.value.srcObject=event.streams[0]??new MediaStream([event.track]);
      }
    };
    rtc.onconnectionstatechange=()=>{
      if(!signal.aborted&&rtc.connectionState==='failed') fail();
    };
    await rtc.setLocalDescription(await rtc.createOffer());
    if(signal.aborted)return;
    const data=await requestClient.post<{sdp:string}>(
      props.offerUrl ?? `/api/v1/synthetic-vision/face/${props.run}/live/${props.camera}`,
      {sdp:rtc.localDescription?.sdp},{signal,suppressGlobalError:true});
    if(!signal.aborted) await rtc.setRemoteDescription({type:'answer',sdp:data.sdp});
  }catch{if(!signal.aborted)fail();}
}
watch(()=>[props.run,props.camera,props.offerUrl,video.value],()=>{if(video.value)void connect();},{flush:'post',immediate:true});
onBeforeUnmount(close);
</script>

<template>
  <section class="face-live" aria-label="对应机位直播">
    <div role="status">{{ status }} <Button v-if="failed" size="small" @click="connect">重连</Button></div>
    <video ref="video" v-show="!failed" controls autoplay muted playsinline @playing="playing"></video>
  </section>
</template>
<style scoped>
.face-live video{display:block;width:100%;background:#102234;border-radius:7px;aspect-ratio:16/9;margin-top:6px}
</style>
