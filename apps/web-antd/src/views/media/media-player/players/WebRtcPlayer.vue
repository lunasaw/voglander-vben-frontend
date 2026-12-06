<script lang="ts" setup>
import type { BasePlayerEmits, BasePlayerProps } from './BasePlayer.vue';

import { onBeforeUnmount, onMounted, ref } from 'vue';

const props = defineProps<BasePlayerProps>();
const emit = defineEmits<BasePlayerEmits>();
const video = ref<HTMLVideoElement>();
const state = ref('正在连接 WebRTC…');
let peer: RTCPeerConnection | undefined;
let operation: AbortController | undefined;
let timeout: ReturnType<typeof setTimeout> | undefined;
let ready = false;

function destroy() {
  clearTimeout(timeout);
  operation?.abort();
  operation = undefined;
  const old = peer;
  peer = undefined;
  old?.close();
  if (video.value) video.value.srcObject = null;
  ready = false;
}

function fail(message: string, code?: number, retryAfter?: number) {
  destroy();
  state.value = message;
  emit('playerError', { code, message, retryAfter });
}

function onPlaying() {
  if (!ready && video.value && video.value.videoWidth > 0) {
    clearTimeout(timeout);
    ready = true;
    state.value = '';
    emit('playerReady');
  }
}

async function connect() {
  destroy();
  if (!props.previewHeaders?.Authorization || typeof RTCPeerConnection === 'undefined') {
    fail('当前环境无法使用已认证的 WebRTC 预览', typeof RTCPeerConnection === 'undefined' ? 415 : 401);
    return;
  }
  state.value = '正在连接 WebRTC…';
  const request = new AbortController();
  operation = request;
  timeout = setTimeout(() => {
    if (!request.signal.aborted) fail('WebRTC 未收到可播放画面');
  }, 12_000);
  try {
    const rtc = new RTCPeerConnection();
    peer = rtc;
    const incoming = new MediaStream();
    rtc.addTransceiver('video', { direction: 'recvonly' });
    rtc.addTransceiver('audio', { direction: 'recvonly' });
    rtc.ontrack = (event) => {
      if (request.signal.aborted || !video.value) return;
      incoming.addTrack(event.track);
      if (video.value.srcObject !== incoming) video.value.srcObject = incoming;
      if (props.autoplay) void video.value.play().catch(() => {});
    };
    rtc.onconnectionstatechange = () => {
      if (!request.signal.aborted && rtc.connectionState === 'failed') {
        fail('WebRTC 媒体连接失败，请检查节点的网络通告和 RTC 端口');
      }
    };
    await rtc.setLocalDescription(await rtc.createOffer());
    if (request.signal.aborted) return;
    const response = await fetch(props.url, {
      method: 'POST',
      cache: 'no-store',
      headers: { ...props.previewHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ sdp: rtc.localDescription?.sdp }),
      signal: request.signal,
    });
    if (!response.ok) {
      if (!request.signal.aborted) {
        const seconds = Number(response.headers.get('Retry-After'));
        fail('媒体节点拒绝 WebRTC 协商', response.status,
          Number.isFinite(seconds) && seconds > 0 ? seconds : undefined);
      }
      return;
    }
    const result: { code?: number; data?: string } = await response.json();
    if (result.code !== 0 || typeof result.data !== 'string' || !result.data.startsWith('v=0')) {
      throw new Error('媒体节点没有返回有效的 WebRTC SDP');
    }
    if (request.signal.aborted) return;
    await rtc.setRemoteDescription({ type: 'answer', sdp: result.data });
    if (!request.signal.aborted && !ready) state.value = '等待 WebRTC 首帧…';
  } catch (error) {
    if (!request.signal.aborted) {
      fail(error instanceof Error ? error.message : '无法建立 WebRTC 预览');
    }
  }
}

onMounted(() => { void connect(); });
onBeforeUnmount(destroy);
defineExpose({ destroy, refresh: connect });
</script>

<template>
  <div class="rtc-player">
    <video
      ref="video"
      aria-label="流媒体 WebRTC 视频"
      :controls="controls"
      :autoplay="autoplay"
      muted
      playsinline
      @playing="onPlaying"
    ></video>
    <span v-if="state" class="rtc-status" role="status">{{ state }}</span>
  </div>
</template>

<style scoped>
.rtc-player { position: relative; width: 100%; background: #000; }
.rtc-player video { display: block; width: 100%; max-height: 540px; aspect-ratio: 16 / 9; }
.rtc-status { position: absolute; inset: 12px auto auto 12px; padding: 5px 9px; background: #182337; color: #fff; border-radius: 4px; }
</style>
