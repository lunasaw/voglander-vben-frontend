<script setup lang="ts">
import type { SampleDeviceDetails } from './sample-device-history';

import { Button, Modal, Tag } from 'ant-design-vue';

import SampleDeviceTimeline from './SampleDeviceTimeline.vue';

defineProps<{ sample: null | SampleDeviceDetails }>();
defineEmits<{ close: [] }>();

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
      <SampleDeviceTimeline :history="sample.history" />
    </div>
    <template #footer>
      <Button @click="$emit('close')">关闭</Button>
    </template>
  </Modal>
</template>
