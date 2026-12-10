<script setup lang="ts">
import type { SampleHistoryEvent } from './sample-device-history';

import { Empty } from 'ant-design-vue';

import { sampleEventLabel } from './sample-device-history';

defineProps<{ history: SampleHistoryEvent[]; startup?: boolean }>();

const localTime = new Intl.DateTimeFormat('zh-CN', {
  dateStyle: 'medium',
  timeStyle: 'medium',
});
</script>

<template>
  <section>
    <p v-if="startup" class="mb-3 text-sm text-muted-foreground">
      启动示例，历史只读。
    </p>
    <h3 class="mb-3 text-sm font-semibold">历史事件</h3>
    <ol
      v-if="history.length"
      class="space-y-3 border-l pl-4"
      :aria-label="startup ? '历史事件' : '模拟历史事件'"
    >
      <li v-for="(event, index) in history" :key="`${event.at}:${event.kind}:${index}`">
        <div class="flex flex-wrap items-center justify-between gap-x-3">
          <span class="text-sm font-medium">{{ sampleEventLabel(event.kind) }}</span>
          <time :datetime="event.at" class="text-xs text-muted-foreground">
            {{ localTime.format(new Date(event.at)) }}
          </time>
        </div>
        <p class="mt-1 text-sm text-muted-foreground">{{ event.summary }}</p>
      </li>
    </ol>
    <Empty v-else :description="startup ? '暂无历史事件' : '暂无示例历史事件'" />
  </section>
</template>
