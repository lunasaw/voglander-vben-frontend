<script lang="ts" setup>
import type { ManagedPreviewUrls } from '#/api/media/media-preview';
import type { ZlmMediaApi } from '#/api/media/zlm-media';

import { computed, ref, watch } from 'vue';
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

function handlePlayerError(error: { code?: number; message: string }) {
  message.error({ content: `播放器错误: ${error.message}`, duration: 5 });
}

function refreshCurrentPlayer() {
  if (currentPlayerRef.value?.refresh) currentPlayerRef.value.refresh();
  else reload.value++;
}

function destroyCurrentPlayer() {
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
    <div v-if="player && info" class="player-wrapper">
      <component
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
