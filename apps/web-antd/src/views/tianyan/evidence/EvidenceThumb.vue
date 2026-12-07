<script lang="ts" setup>
import { onBeforeUnmount, ref, watch } from 'vue';

import { evidenceMediaUrl, tianyan } from '../api';

const props = defineProps<{ alt: string; evidenceId: string }>();
const img = ref('');
let ctl: AbortController | undefined;
watch(
  () => props.evidenceId,
  async (id) => {
    ctl?.abort();
    const request = new AbortController();
    ctl = request;
    img.value = '';
    try {
      const evidence = await tianyan.evidence(id, 'IMAGE', request.signal);
      if (request.signal.aborted || !evidence.mediaUrl) return;
      img.value = evidenceMediaUrl(evidence.mediaUrl);
    } catch {
      /* Omit unavailable thumbnail rather than using unrelated media. */
    }
  },
  { immediate: true },
);
onBeforeUnmount(() => ctl?.abort());
</script>

<template>
  <img
    v-if="img"
    :src="img"
    :alt="alt"
    referrerpolicy="no-referrer"
    loading="lazy"
    @error="img = ''"
  />
  <span v-else class="ty-thumb-empty">截图暂不可用</span>
</template>
<style scoped>
img,
.ty-thumb-empty {
  display: block;
  width: 100%;
  height: 72px;
  object-fit: cover;
  background: #172533;
  color: #c4ced7;
  font-size: 11px;
}
.ty-thumb-empty {
  display: grid;
  place-items: center;
}
</style>
