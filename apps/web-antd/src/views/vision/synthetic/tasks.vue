<script setup lang="ts">
import { computed, defineAsyncComponent, onBeforeUnmount, ref, watch } from 'vue';
import { useAppConfig } from '@vben/hooks';
import { useAccessStore } from '@vben/stores';

import { createPlanApi, planWorkspaceAvailable } from '../plugin-plans/plan-api';

const LegacyVisionTasks=defineAsyncComponent(()=>import('./LegacyVisionTasks.vue'));
const PluginVisionPlanningPane=defineAsyncComponent(()=>import('../plugin-plans/PluginVisionPlanningPane.vue'));
const {apiURL}=useAppConfig(import.meta.env,import.meta.env.PROD);
const auth=useAccessStore();
const api=createPlanApi(apiURL||'',()=>auth.accessToken);
const ready=ref(false);
const mode=ref<'legacy'|'plugin'>('legacy');
const pluginActive=computed(()=>mode.value==='plugin'&&ready.value);
let check:AbortController|undefined;

watch(()=>auth.accessToken,async(token)=>{
  check?.abort();
  ready.value=false;
  mode.value='legacy';
  if(!token)return;
  const current=new AbortController();
  check=current;
  try {
    const result=await api.capabilities(current.signal);
    if(!current.signal.aborted&&auth.accessToken===token)ready.value=planWorkspaceAvailable(result);
  }catch {
    // Missing/unauthorized API never adds a second product mode.
  }
},{immediate:true});
onBeforeUnmount(()=>check?.abort());
</script>

<template>
  <div class="vision-route">
    <nav v-if="ready" aria-label="视觉任务模式" class="vision-mode">
      <button type="button" :aria-pressed="!pluginActive" @click="mode='legacy'">合成演练</button>
      <button type="button" :aria-pressed="pluginActive" @click="mode='plugin'">Python 任务计划</button>
    </nav>
    <PluginVisionPlanningPane v-if="pluginActive" />
    <LegacyVisionTasks v-else />
  </div>
</template>

<style scoped>
.vision-mode { display:flex;flex-wrap:wrap;gap:6px;padding:9px 16px;background:hsl(var(--background));border-bottom:1px solid hsl(var(--border)); }
.vision-mode button { padding:5px 9px;border-radius:6px; }
.vision-mode button[aria-pressed='true'] { background:hsl(var(--accent));color:hsl(var(--foreground));font-weight:600; }
.vision-mode button:focus-visible { outline:2px solid hsl(var(--ring)); }
.vision-route { display:flex;min-height:100%;min-width:0;flex-direction:column; }
</style>
