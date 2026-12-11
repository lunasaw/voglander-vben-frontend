<script setup lang="ts">
import type { HitReplayGrant } from './hit-replay';

import { onBeforeUnmount, ref, watch } from 'vue';
import { useAccessStore } from '@vben/stores';

import { getReplayCapability, getReplayLocator } from './hit-replay-api';
import PluginHitReplay from './PluginHitReplay.vue';

const props=defineProps<{taskId:string;eventId:string;eventCursor:string}>();
const auth=useAccessStore();
const grant=ref<HitReplayGrant|null>(null);
const checking=ref(false);
let request:AbortController|undefined;

watch([()=>props.taskId,()=>props.eventId,()=>props.eventCursor,()=>auth.accessToken],async()=>{
  request?.abort();
  grant.value=null;
  checking.value=false;
  if(!auth.accessToken||props.taskId.startsWith('vplan_'))return;
  const current=new AbortController();
  request=current;
  checking.value=true;
  try {
    const cap=await getReplayCapability(props.taskId,current.signal);
    if(!cap?.available||current.signal.aborted)return;
    const received=await getReplayLocator(props,current.signal);
    if(!current.signal.aborted)grant.value=received;
  }catch{
    // An unavailable clip never suppresses a separately authorized event.
  }finally{
    if(!current.signal.aborted)checking.value=false;
  }
},{immediate:true,flush:'sync'});
onBeforeUnmount(()=>request?.abort());
</script>

<template>
  <p v-if="checking" role="status" class="text-xs text-muted-foreground">正在核对录像授权…</p>
  <PluginHitReplay v-else :task-id="taskId" :event-id="eventId" :grant="grant" />
</template>
