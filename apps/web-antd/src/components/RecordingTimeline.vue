<script lang="ts" setup>
import type { RecordingTimeline, TimelineWindow } from './recording-timeline';

import { computed } from 'vue';

const props = defineProps<{
  data: RecordingTimeline;
  window: TimelineWindow;
}>();
const bars = computed(() => {
  if (!props.data.complete) return [];
  const { from, to } = props.window;
  return props.data.gaps.map((gap) => {
    const left = (Math.max(from, Date.parse(gap.from)) - from) / (to - from);
    const right = (Math.min(to, Date.parse(gap.to)) - from) / (to - from);
    return { ...gap, left: `${left * 100}%`, width: `${(right - left) * 100}%` };
  });
});

function time(value: number | string) {
  return new Date(value).toLocaleString();
}
</script>

<template>
  <section class="my-3 rounded-md border p-3" aria-label="云端录像时间轴">
    <h4 class="mb-1 font-medium">录像覆盖</h4>
    <p v-if="!data.complete">当前结果不能确认完整覆盖，请缩短时段后重试。未标记区域不代表有录像。</p>
    <template v-else>
      <div class="timeline-track" aria-hidden="true">
        <div
          v-for="gap in bars" :key="gap.from" class="timeline-gap"
          :style="{ left: gap.left, width: gap.width }"
        ></div>
      </div>
      <div class="flex flex-wrap justify-between gap-2 py-1 text-xs">
        <span>{{ time(window.from) }}</span><span>{{ time(window.to) }}</span>
      </div>
      <ul v-if="bars.length" class="max-h-32 list-disc overflow-auto pl-5 text-sm">
        <li v-for="gap in bars" :key="gap.from">
          无可用录像：{{ time(gap.from) }} 至 {{ time(gap.to) }}
        </li>
      </ul>
      <p v-else class="text-sm">未发现超过 1 秒的录像缺口。</p>
    </template>
  </section>
</template>

<style scoped>
.timeline-track {
  position: relative;
  height: 0.75rem;
  overflow: hidden;
  background: hsl(var(--primary) / 35%);
  border-radius: 0.25rem;
}
.timeline-gap {
  position: absolute;
  inset-block: 0;
  background: repeating-linear-gradient(135deg, #d97706 0 3px, #92400e 3px 6px);
}
</style>
