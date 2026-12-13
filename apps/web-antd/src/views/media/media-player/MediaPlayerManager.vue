<script lang="ts" setup>
import type { ManagedPreviewUrls } from '#/api/media/media-preview';
import type { ZlmMediaApi } from '#/api/media/zlm-media';

import type { ManagedPlayerError } from './composables/managed-playback';

import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { createLiveRecovery, createLiveStallMonitor } from '#/views/device/channel/modules/live-recovery';

import { managedFailure, retryDelay } from './composables/managed-playback';

import { message } from 'ant-design-vue';

import {
  getBestFormat,
  getFormatDisplayName,
  getPlayerForFormat,
} from './composables/usePlayerDetection';
import FlvPlayer from './players/FlvPlayer.vue';
import HlsPlayer from './players/HlsPlayer.vue';
import VideoJsPlayer from './players/VideoJsPlayer.vue';
import WebRtcPlayer from './players/WebRtcPlayer.vue';

interface Props {
  playUrls?: null | ZlmMediaApi.PlayUrls;
  width?: number | string;
  height?: number | string;
  autoplay?: boolean;
  controls?: boolean;
  fluid?: boolean;
  currentFormat?: string;
  previewUrls?: ManagedPreviewUrls;
  previewHeaders?: Record<string, string>;
  recoverPreview?: () => Promise<void>;
  recoverManaged?: boolean;
}

const props = withDefaults(defineProps<Props>(), {
  playUrls: null,
  width: '100%',
  height: 360,
  autoplay: false,
  controls: true,
  fluid: true,
  currentFormat: '',
});

const emit = defineEmits<{
  formatNotSupported: [data: { format: string; message: string }];
}>();

const playerComponents = { VideoJsPlayer, FlvPlayer, HlsPlayer, WebRtcPlayer };
const currentPlayerRef = ref();
const selected = ref(props.currentFormat);
const reload = ref(0);
const statusText = ref('');
const retrying = ref(false);
const halted = ref(false);
const playerRoot = ref<HTMLElement>();
const recovery = createLiveRecovery();
let epoch = 0;
let retry: ReturnType<typeof setTimeout> | undefined;
let watchdog: ReturnType<typeof setInterval> | undefined;

const available = computed<Partial<ZlmMediaApi.PlayUrls>>(() => {
  if (!props.playUrls && !props.previewUrls) return {};
  // Raw ZLM URLs are still displayed/copied by the detail panel, but only
  // the managed URLs may use this browser's bearer token.
  return { ...props.playUrls, webrtc: undefined, ...props.previewUrls };
});
const info = computed(() => {
  const url = available.value[selected.value as keyof ZlmMediaApi.PlayUrls];
  if (url) {
    const playerInfo = getPlayerForFormat(selected.value);
    if (playerInfo.supported)
      return { format: selected.value, url, playerInfo };
  }
  return getBestFormat(available.value);
});
const player = computed(() =>
  info.value
    ? playerComponents[
        info.value.playerInfo.component as keyof typeof playerComponents
      ]
    : undefined,
);
const managedHeaders = computed(() => {
  const row = info.value;
  const expected =
    row && props.previewUrls?.[row.format as keyof ManagedPreviewUrls];
  return expected && row?.url === expected ? props.previewHeaders : undefined;
});

function handleFormatNotSupported(data: { format: string; message: string }) {
  emit('formatNotSupported', data);
}

function playFormat(format: string) {
  const url = available.value[format as keyof ZlmMediaApi.PlayUrls];
  if (!url) return;
  const playerInfo = getPlayerForFormat(format);
  if (!playerInfo.supported) {
    handleFormatNotSupported({
      format,
      message: playerInfo.reason || `无法播放 ${getFormatDisplayName(format)}`,
    });
    return;
  }
  if (info.value?.format === format) {
    void currentPlayerRef.value?.play?.();
  }
  selected.value = format;
}

watch(
  () => props.currentFormat,
  (format) => {
    if (format) playFormat(format);
    else selected.value = '';
  },
);

const managedRecovery = computed(() => !!(
  props.autoplay && managedHeaders.value &&
  (props.recoverManaged || props.recoverPreview) &&
  (info.value?.format === 'webrtc' || info.value?.format === 'httpFlv')
));

function stopWatchdog() {
  clearInterval(watchdog);
}

function cancelRecovery() {
  epoch++;
  clearTimeout(retry);
  stopWatchdog();
  retrying.value = false;
  statusText.value = '';
  recovery.reset();
}

function onPlayerReady() {
  if (!managedRecovery.value || halted.value || retrying.value) return;
  statusText.value = '';
  recovery.playing();
}

watch([managedRecovery, halted, retrying, reload], ([managed, stopped, waiting]) => {
  stopWatchdog();
  if (!managed || stopped || waiting) return;
  const monitor = createLiveStallMonitor();
  watchdog = setInterval(() => {
    const video = playerRoot.value?.querySelector('video');
    if (!video || halted.value) return;
    if (video.ended) {
      handlePlayerError({ message: 'live media ended' });
      return;
    }
    const frames = video.getVideoPlaybackQuality?.();
    const progress = frames ? frames.totalVideoFrames : video.currentTime;
    const observable = !document.hidden && video.videoWidth > 0
      && (!video.paused || video.readyState < HTMLMediaElement.HAVE_FUTURE_DATA);
    if (monitor(progress, observable)) {
      handlePlayerError({ message: 'video stopped decoding' });
    }
  }, 1000);
}, { flush: 'post' });

function handlePlayerError(error: ManagedPlayerError) {
  if (halted.value) return;
  if (!managedRecovery.value) {
    message.error({ content: `播放器错误: ${error.message}`, duration: 5 });
    return;
  }
  if (retrying.value) return;
  stopWatchdog();
  const failure = managedFailure(error);
  const next = failure.retry ? recovery.next() : undefined;
  statusText.value = failure.message;
  if (!next) {
    halted.value = true;
    if (failure.retry) statusText.value += ' 自动重连已停止，可手动重试。';
    return;
  }
  retrying.value = true;
  statusText.value += ` 自动重连（${next.attempt}/${next.maxAttempts}）`;
  const scheduled = epoch;
  // Capacity requires no new source lease. A missing/failed transport can.
  const replace = ![429, 503].includes(error.code ?? 0);
  retry = setTimeout(() => { void reconnect(scheduled, replace); },
    retryDelay(next.delay, error.retryAfter));
}

async function reconnect(scheduled: number, replace = true) {
  if (scheduled !== epoch) return;
  try {
    if (replace) await props.recoverPreview?.();
    if (scheduled !== epoch) return;
    if (!player.value) {
      halted.value = true;
      return;
    }
    halted.value = false;
    retrying.value = false;
    reload.value++;
  } catch (error) {
    if (scheduled !== epoch) return;
    retrying.value = false;
    const result = error as { code?: number; status?: number } | undefined;
    handlePlayerError({ code: result?.status ?? result?.code, message: 'preview reconnect failed' });
  }
}

watch(() => info.value?.format, () => {
  cancelRecovery();
  halted.value = false;
});
watch(() => info.value?.url, () => {
  // Lease renewal changes only the URL; it must not reset the retry budget.
  if (!retrying.value) cancelRecovery();
}, { flush: 'sync' });
onBeforeUnmount(cancelRecovery);

function refreshCurrentPlayer() {
  if (managedRecovery.value) {
    cancelRecovery();
    halted.value = false;
    retrying.value = true;
    statusText.value = '正在重新连接播放器…';
    void reconnect(epoch);
  } else if (currentPlayerRef.value?.refresh) currentPlayerRef.value.refresh();
  else reload.value++;
}

function destroyCurrentPlayer() {
  cancelRecovery();
  halted.value = managedRecovery.value;
  currentPlayerRef.value?.destroy?.();
}

defineExpose({
  playFormat,
  destroy: destroyCurrentPlayer,
  refresh: refreshCurrentPlayer,
  getCurrentPlayer: () => currentPlayerRef.value,
  getCurrentFormat: () => info.value?.format,
});
</script>

<template>
  <div class="media-player-manager">
    <div v-if="player && info" ref="playerRoot" class="player-wrapper">
      <component
        v-if="!halted && !retrying"
        :is="player"
        :key="`${info.format}:${info.url}:${reload}`"
        ref="currentPlayerRef"
        :url="info.url"
        :format="info.format"
        :width="width"
        :height="height"
        :autoplay="autoplay"
        :controls="controls"
        :fluid="fluid"
        :preview-headers="managedHeaders"
        :managed-recovery="managedRecovery"
        @player-ready="onPlayerReady"
        @player-error="handlePlayerError"
        @format-not-supported="handleFormatNotSupported"
      />
    </div>

    <div v-else class="no-player-message">
      <div class="p-8 text-center text-gray-500">
        <p class="mb-2 text-lg">暂无可播放的视频流</p>
        <p class="text-sm">请检查流媒体地址是否正确</p>
      </div>
    </div>
    <div v-if="managedRecovery && statusText" class="bg-black p-2 text-sm text-white" role="status">
      {{ statusText }}
      <button
        v-if="halted"
        type="button"
        class="ml-2 underline"
        @click="refreshCurrentPlayer"
      >重新连接</button>
    </div>
  </div>
</template>

<style scoped>
.media-player-manager {
  position: relative;
  width: 100%;
}
.player-wrapper {
  width: 100%;
  overflow: hidden;
  background: #000;
  border-radius: 8px;
}
</style>
