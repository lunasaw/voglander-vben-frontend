<script lang="ts" setup>
import type { EvidenceKind, EvidenceOpen } from '../api/types';

import { onBeforeUnmount, ref, watch } from 'vue';

import { evidenceMediaUrl, tianyan } from '../api';

const props = defineProps<{ evidenceId?: string; title: string }>();
const thumb = ref('');
const clip = ref('');
const note = ref('');
const busy = ref(false);
const recording = ref<EvidenceOpen>();
let ctl: AbortController;
const status: Record<string, string> = {
  EXPIRED: '证据已过保留期',
  NO_RECORDING: '该时段没有原录像',
  ONLY_IMAGE: '只有截图，暂无原录像',
  PENDING: '证据正在准备',
  UNSEEKABLE: '原录像无法定位到对应时段',
  UNAVAILABLE: '证据暂不可用',
};

async function open(kind: EvidenceKind) {
  if (!props.evidenceId || busy.value) return;
  const request = ctl;
  busy.value = true;
  note.value = '';
  try {
    const value = await tianyan.evidence(
      props.evidenceId,
      kind,
      request.signal,
    );
    if (request.signal.aborted) return;
    const url = evidenceMediaUrl(value.mediaUrl);
    if (kind === 'IMAGE') thumb.value = url;
    else {
      clip.value = url;
      recording.value = url ? value : undefined;
    }
    if (!url)
      note.value = status[value.openStatus] ?? '当前证据不可播放或无权访问';
  } catch {
    if (!request.signal.aborted)
      note.value = '证据请求失败，可在原事件中重试。';
  } finally {
    if (!request.signal.aborted) busy.value = false;
  }
}
function seek(event: Event) {
  const video = event.target as HTMLVideoElement;
  const meta = recording.value;
  const start = Date.parse(meta?.availableFrom ?? '');
  const capture = Date.parse(meta?.captureAt ?? '');
  const offset = (capture - start) / 1000;
  if (Number.isFinite(offset) && offset >= 0 && offset < video.duration)
    video.currentTime = offset;
}
watch(
  () => props.evidenceId,
  () => {
    ctl?.abort();
    ctl = new AbortController();
    thumb.value = '';
    clip.value = '';
    recording.value = undefined;
    busy.value = false;
    note.value = '';
    if (props.evidenceId) void open('IMAGE');
  },
  { immediate: true },
);
onBeforeUnmount(() => ctl?.abort());
</script>

<template>
  <section class="ty-evidence" aria-label="事件证据">
    <p v-if="!evidenceId">这条记录暂无可查看的证据。</p>
    <template v-else>
      <img
        v-if="thumb && !clip"
        :src="thumb"
        :alt="title + '事发截图'"
        data-testid="tianyan-evidence-image"
        referrerpolicy="no-referrer"
        @error="note = '截图暂不可用。'"
      />
      <video
        v-if="clip"
        :key="clip"
        :src="clip"
        controls
        preload="metadata"
        playsinline
        data-testid="tianyan-evidence-media"
        @loadedmetadata="seek"
        @error="note = '原录像播放失败，可以重试。'"
      />
      <button
        type="button"
        data-testid="tianyan-evidence-play"
        :disabled="busy"
        @click="open('RECORDING')"
      >
        打开原录像
      </button>
      <button
        v-if="!thumb && !clip"
        type="button"
        :disabled="busy"
        @click="open('IMAGE')"
      >
        重试截图
      </button>
    </template>
    <p v-if="busy || note" role="status">{{ busy ? '正在加载证据…' : note }}</p>
  </section>
</template>
<style scoped>
.ty-evidence {
  display: grid;
  gap: 7px;
  font-size: 12px;
}
.ty-evidence img,
.ty-evidence video {
  width: 100%;
  max-height: 30dvh;
  aspect-ratio: 16/9;
  object-fit: contain;
  background: #101823;
  border-radius: 8px;
}
.ty-evidence button {
  justify-self: start;
  padding: 4px 8px;
  border: 1px solid hsl(var(--border));
  background: hsl(var(--muted));
  border-radius: 6px;
}
</style>
