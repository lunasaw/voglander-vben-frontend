<script setup lang="ts">
import { ref } from 'vue';

import { Alert, Select } from 'ant-design-vue';

import CloudRecordingPanel from '../media/onvif/cloud-recording-panel.vue';

defineProps<{
  canOperate: boolean;
  owned: boolean;
}>();

const profile = ref<'main' | 'sub'>('main');
const profiles = [
  { label: '模拟主码流', value: 'main' },
  { label: '模拟辅码流', value: 'sub' },
];
</script>

<template>
  <section aria-label="验收云端录制和回放">
    <template v-if="owned">
      <label class="mb-3 flex flex-wrap items-center gap-2">
        录像测试码流
        <Select
          v-model:value="profile"
          :options="profiles"
          aria-label="录像测试码流"
          class="w-40"
        />
      </label>
      <CloudRecordingPanel :can-operate="canOperate" :profile="profile" lab-fixture />
    </template>
    <Alert
      v-else
      message="启动自己的 ONVIF Lab Server 后即可验收录像与回放。"
      show-icon
      type="info"
    />
  </section>
</template>
