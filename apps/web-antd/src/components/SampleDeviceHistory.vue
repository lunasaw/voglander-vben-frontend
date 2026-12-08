<script setup lang="ts">
import type { SampleDeviceDetails } from './sample-device-history';

import { Button, Empty, Modal, Tag } from 'ant-design-vue';

import { sampleEventLabel } from './sample-device-history';

defineProps<{ sample: null | SampleDeviceDetails }>();
defineEmits<{ close: [] }>();

const localTime = new Intl.DateTimeFormat('zh-CN', {
  dateStyle: 'medium',
  timeStyle: 'medium',
});
</script>

<template>
  <Modal
    :open="!!sample"
    :title="sample?.name"
    :mask-closable="false"
    @cancel="$emit('close')"
  >
    <div v-if="sample">
      <div class="flex flex-wrap items-center gap-2">
        <Tag color="purple">模拟设备</Tag>
        <Tag>{{ sample.protocol }}</Tag>
        <Tag>模拟离线</Tag>
      </div>
      <p class="my-3 text-sm text-muted-foreground">
        {{ sample.deviceId }} · 以下是只读示例历史，不是设备真实上报。
      </p>
      <h3 class="mb-3 text-sm font-semibold">历史事件</h3>
      <ol v-if="sample.history.length" class="space-y-3 border-l pl-4" aria-label="模拟历史事件">
        <li v-for="(event, index) in sample.history" :key="`${event.at}:${event.kind}:${index}`">
          <div class="flex flex-wrap items-center justify-between gap-x-3">
            <span class="text-sm font-medium">{{ sampleEventLabel(event.kind) }}</span>
            <time :datetime="event.at" class="text-xs text-muted-foreground">
              {{ localTime.format(new Date(event.at)) }}
            </time>
          </div>
          <p class="mt-1 text-sm text-muted-foreground">{{ event.summary }}</p>
        </li>
      </ol>
      <Empty v-else description="暂无示例历史事件" />
    </div>
    <template #footer>
      <Button @click="$emit('close')">关闭</Button>
    </template>
  </Modal>
</template>
