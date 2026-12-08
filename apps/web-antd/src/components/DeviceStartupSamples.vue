<script setup lang="ts">
import type { SampleDeviceDetails, SampleProtocol } from './sample-device-history';

import { onBeforeUnmount, onMounted, ref } from 'vue';

import { useAccessStore } from '@vben/stores';

import { baseRequestClient } from '#/api/request';

import { loadDeviceStartupSamples } from './device-startup-samples';
import SampleDeviceHistory from './SampleDeviceHistory.vue';

const props = defineProps<{ protocol: SampleProtocol }>();
const access = useAccessStore();
const samples = ref<Awaited<ReturnType<typeof loadDeviceStartupSamples>>>([]);
const selected = ref<null | SampleDeviceDetails>(null);
const request = new AbortController();

onMounted(async () => {
  const result = await loadDeviceStartupSamples(
    props.protocol,
    access.accessToken,
    // No global notification or forced reauthentication for this optional request.
    (url, config) => baseRequestClient.get(url, config),
    request.signal,
  );
  if (!request.signal.aborted) samples.value = result;
});
onBeforeUnmount(() => request.abort());
</script>

<template>
  <section
    v-if="samples.length"
    :aria-label="`启动示例 · ${protocol}`"
    class="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border bg-card px-3 py-2"
  >
    <h3 class="text-sm font-medium">启动示例</h3>
    <span class="text-xs text-muted-foreground">模拟 · 不参与设备统计</span>
    <ul class="flex flex-wrap gap-2">
      <li v-for="sample in samples" :key="sample.deviceId">
        <button
          type="button"
          aria-haspopup="dialog"
          class="rounded-md border px-2 py-1 text-left text-xs hover:bg-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
          @click="selected = sample"
        >
          {{ sample.name }} <span class="text-muted-foreground">· 模拟离线</span>
        </button>
      </li>
    </ul>
    <SampleDeviceHistory :sample="selected" @close="selected = null" />
  </section>
</template>
