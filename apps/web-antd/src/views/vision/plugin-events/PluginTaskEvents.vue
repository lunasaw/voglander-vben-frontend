<script setup lang="ts">
import type { VisionEventState, VisionPluginEvent } from './event-feed';

import { onBeforeUnmount, ref, watch } from 'vue';

import { visionEventTransport } from './event-api';
import { createEventFeed, validTaskId } from './event-feed';

const props = defineProps<{ taskId: string }>();
const emit=defineEmits<{ selectEvent:[event:VisionPluginEvent]; scopeUnavailable:[] }>();
const state = ref<VisionEventState>({ phase: 'loading', events: [] });
const phaseMessage: Record<VisionEventState['phase'], string> = {
  denied: '当前账号没有查看此任务事件的权限。',
  disabled: '当前部署未开启插件任务事件。',
  invalid: '事件响应不符合约定，已停止展示。可重试。',
  live: '正在接收事件',
  loading: '正在读取任务事件…',
  retrying: '连接中断，正在重试。已确认事件仍可查看。',
};
const formatter = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit',
});
let active: ReturnType<typeof createEventFeed> | undefined;

function start(taskId: string) {
  active?.stop();
  if (!validTaskId(taskId) || taskId.startsWith('vplan_')) {
    state.value = { phase: 'invalid', events: [] };
    return;
  }
  state.value = { phase: 'loading', events: [] };
  active = createEventFeed(visionEventTransport(taskId), (value) => {
    state.value = value;
    if(['denied','disabled','invalid'].includes(value.phase))emit('scopeUnavailable');
  });
  void active.run();
}

watch(() => props.taskId, start, { immediate: true });
onBeforeUnmount(() => active?.stop());
</script>

<template>
  <div class="plugin-events-layout" data-testid="plugin-task-events">
    <section class="event-map-view" aria-label="命中事件地图">
      <header class="px-4 pt-4">
        <h2 class="text-base font-semibold">命中事件地图</h2>
      </header>
      <div class="flex flex-1 items-center justify-center p-4 text-center text-sm text-muted-foreground">
        当前事件接口不包含可信的机位坐标。命中仍可在事件列表查看。
      </div>
    </section>

    <section aria-label="命中事件列表" class="event-stream-view">
      <header class="flex flex-wrap items-start justify-between gap-2 pb-3">
        <div class="min-w-0">
          <h2 class="text-base font-semibold">命中事件</h2>
          <p class="mt-1 text-xs text-muted-foreground" role="status">
            {{ phaseMessage[state.phase] }}
          </p>
        </div>
        <button
          v-if="state.phase === 'invalid' || state.phase === 'retrying'"
          class="event-retry"
          type="button"
          @click="start(taskId)"
        >重新连接</button>
      </header>

      <p v-if="state.phase === 'live' && !state.events.length" class="py-3 text-sm text-muted-foreground">
        暂无命中事件。
      </p>

      <ol v-if="state.events.length" class="event-stream" aria-label="最近命中（最多 100 条）">
        <li v-for="item in state.events" :key="item.cursor" class="event-row">
          <button class="event-select text-sm font-medium" type="button" @click="emit('selectEvent',item)">
            {{ item.detectionType }}
          </button>
          <time class="text-xs tabular-nums text-muted-foreground" :datetime="new Date(item.acceptedAtMs).toISOString()">
            {{ formatter.format(item.acceptedAtMs) }} · 入库
          </time>
        </li>
      </ol>
    </section>
  </div>
</template>

<style scoped>
.plugin-events-layout {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(240px, 330px);
  gap: 16px;
}
.event-map-view {
  display: flex;
  min-height: min(48vh, 380px);
  min-width: 0;
  flex-direction: column;
  border: 1px solid hsl(var(--border));
  border-radius: 8px;
  background: hsl(var(--muted) / 0.35);
}
.event-stream-view { min-width: 0; }
.event-stream {
  max-height: min(65vh, 600px);
  overflow: auto;
  list-style: none;
  padding-inline-start: 0;
}
.event-row {
  border-top: 1px solid hsl(var(--border));
  padding: 9px 0;
  overflow-wrap: anywhere;
}
.event-retry {
  color: hsl(var(--primary));
  padding: 4px 7px;
  border-radius: 6px;
}
.event-select { text-align:start; }
.event-select:focus-visible,
.event-retry:focus-visible { outline: 2px solid hsl(var(--ring)); }
@media (max-width: 700px) {
  .plugin-events-layout { grid-template-columns: minmax(0, 1fr); }
  .event-map-view { min-height: 150px; }
}
</style>
