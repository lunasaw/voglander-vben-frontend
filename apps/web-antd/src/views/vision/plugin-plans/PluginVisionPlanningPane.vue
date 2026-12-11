<script setup lang="ts">
import type { VisionPluginEvent } from '../plugin-events/event-feed';

import { computed, ref, watch } from 'vue';
import { Page } from '@vben/common-ui';
import { useAccessStore } from '@vben/stores';

import CollectionRegionPicker from '#/views/image/collection/components/CollectionRegionPicker.vue';

import PluginTaskEvents from '../plugin-events/PluginTaskEvents.vue';
import PluginEvidencePanel from '../plugin-events/PluginEvidencePanel.vue';
import { chooseLiveEventScope } from './plan-api';
import PluginPlanWorkbench from './PluginPlanWorkbench.vue';

/** This prop can only be set by a future authorized runtime adapter. Do not bind route/user input. */
const props=defineProps<{ authorizedExecutionTaskId?: string }>();
const auth=useAccessStore();
const selected=ref<VisionPluginEvent>();
const sourceToken=ref(auth.accessToken);
const scope=computed(()=>{
  if(!props.authorizedExecutionTaskId||!auth.accessToken||auth.accessToken!==sourceToken.value)return;
  return chooseLiveEventScope({
    taskId:props.authorizedExecutionTaskId,
    eventId:selected.value?.eventId,
    eventCursor:selected.value?.cursor,
  },false);
});
watch(()=>props.authorizedExecutionTaskId,()=>{
  selected.value=undefined;
  sourceToken.value=auth.accessToken;
},{flush:'sync'});
watch(()=>auth.accessToken,()=>{ selected.value=undefined; },{flush:'sync'});
</script>

<template>
  <Page auto-content-height content-class="bg-card">
    <PluginPlanWorkbench :execution-scope="scope">
      <template #region="{ selection, setSelection }">
        <CollectionRegionPicker :model-value="selection" @update:model-value="setSelection" />
      </template>
      <template #events="{ taskId }">
        <PluginTaskEvents
          :key="taskId"
          :task-id="taskId"
          @select-event="selected=$event"
          @scope-unavailable="selected=undefined"
        />
      </template>
      <template #replay="{ taskId,eventId,eventCursor }">
        <PluginEvidencePanel :key="taskId+':'+eventCursor" :task-id="taskId" :event-id="eventId" :event-cursor="eventCursor" />
      </template>
    </PluginPlanWorkbench>
  </Page>
</template>
