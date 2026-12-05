<script lang="ts" setup>
import { onMounted, onUnmounted, ref, watch } from 'vue';
import { useAppConfig } from '@vben/hooks';
import { useAccessStore } from '@vben/stores';

type Session = { expiresAt: number; id: string; state: 'negotiating' | 'ready' };
type Reply<T> = { code: number; data: T; msg?: string };

const props = defineProps<{ channelId: string; deviceId: string }>();
const access = useAccessStore();
const { apiURL } = useAppConfig(import.meta.env, import.meta.env.PROD);
const base = `${(apiURL || '').replace(/\/$/, '')}/api/v1/live/talk`;
const available = ref(false);
const phase = ref<'connecting' | 'idle' | 'talking'>('idle');
const notice = ref('');
let generation = 0;
let capabilityEpoch = 0;
let disposed = false;
let mic: MediaStream | undefined;
let context: AudioContext | undefined;
let worklet: AudioWorkletNode | undefined;
let session: string | undefined;
let uploads = false;
let failures = 0;
let pending: AbortController | undefined;

function headers(contentType?: string) {
  const result: Record<string, string> = {};
  if (access.accessToken) result.Authorization = `Bearer ${access.accessToken}`;
  if (contentType) result['Content-Type'] = contentType;
  return result;
}

async function json<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(base + path, { ...options, credentials: 'same-origin' });
  const result = (await response.json().catch(() => null)) as Reply<T> | null;
  if (!response.ok || result?.code !== 0)
    throw new Error(result?.msg || '喊话请求未完成');
  return result.data;
}

function release(id: string) {
  void fetch(`${base}/${encodeURIComponent(id)}`, {
    method: 'DELETE', headers: headers(), keepalive: true, credentials: 'same-origin',
  }).catch(() => {});
}

function stop(reason = '') {
  generation++;
  phase.value = 'idle';
  if (reason) notice.value = reason;
  if (session) release(session);
  session = undefined;
  pending?.abort();
  pending = undefined;
  uploads = false;
  worklet?.port.postMessage(false);
  worklet?.disconnect();
  worklet = undefined;
  mic?.getTracks().forEach((track) => track.stop());
  mic = undefined;
  if (context && context.state !== 'closed') void context.close().catch(() => {});
  context = undefined;
}

async function updateCapability() {
  const epoch = ++capabilityEpoch;
  stop();
  available.value = false;
  notice.value = '';
  try {
    const params = new URLSearchParams({ deviceId: props.deviceId, channelId: props.channelId });
    const supported = await json<boolean>(`/capability?${params}`, {
      headers: headers(), signal: AbortSignal.timeout(4000),
    });
    if (epoch === capabilityEpoch && !disposed) available.value = supported;
  } catch {
    // Unsupported or unavailable never requests microphone access.
  }
}

async function upload(data: ArrayBuffer, id: string, epoch: number) {
  if (uploads || phase.value !== 'talking' || generation !== epoch) return;
  uploads = true;
  const request = new AbortController();
  pending = request;
  try {
    const response = await fetch(`${base}/${encodeURIComponent(id)}/audio`, {
      body: data, method: 'POST', headers: headers('application/octet-stream'),
      credentials: 'same-origin', signal: AbortSignal.any([request.signal, AbortSignal.timeout(1100)]),
    });
    if (generation !== epoch) return;
    if (response.ok) failures = 0;
    else if (response.status === 429 && ++failures < 3) return;
    else stop('音频连接已中断，请松开后重试。');
  } catch {
    if (generation === epoch) stop('音频连接已中断，请松开后重试。');
  } finally {
    if (generation === epoch) {
      uploads = false;
      if (pending === request) pending = undefined;
    }
  }
}

async function start() {
  if (!available.value || phase.value !== 'idle') return;
  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia || !window.AudioWorkletNode) {
    notice.value = '需要 HTTPS 和支持麦克风的浏览器。';
    return;
  }
  const epoch = ++generation;
  phase.value = 'connecting';
  notice.value = '';
  failures = 0;
  const stateNow = () => generation === epoch && !disposed;
  try {
    const audioContext = new AudioContext();
    context = audioContext;
    await audioContext.resume();
    if (!stateNow()) return;
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
      video: false,
    });
    if (!stateNow()) {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }
    mic = stream;
    stream.getAudioTracks().forEach((track) => {
      track.addEventListener('ended', () => {
        if (stateNow()) stop('麦克风已断开。');
      }, { once: true });
    });
    await audioContext.audioWorklet.addModule(`${import.meta.env.BASE_URL}gb-talk-capture.js`);
    if (!stateNow()) return;
    const node = new AudioWorkletNode(audioContext, 'gb-talk-capture');
    worklet = node;
    node.onprocessorerror = () => { if (stateNow()) stop('麦克风处理已停止。'); };
    // Start processing only after SIP negotiation confirms the device receives audio.
    audioContext.createMediaStreamSource(stream).connect(node).connect(audioContext.destination);
    let state = await json<Session>('', {
      method: 'POST', headers: headers('application/json'),
      body: JSON.stringify({ deviceId: props.deviceId, channelId: props.channelId }),
      signal: AbortSignal.timeout(6000),
    });
    const id = state.id;
    if (!stateNow()) {
      release(id);
      return;
    }
    session = id;
    const until = performance.now() + 8000;
    while (state.state === 'negotiating' && stateNow() && performance.now() < until) {
      await new Promise((resolve) => setTimeout(resolve, 180));
      if (!stateNow()) return;
      state = await json<Session>(`/${encodeURIComponent(id)}`, {
        headers: headers(), signal: AbortSignal.timeout(1800),
      });
    }
    if (!stateNow()) return;
    if (state.state !== 'ready') throw new Error('设备未及时确认音频。');
    node.port.onmessage = ({ data }: MessageEvent<ArrayBuffer>) => void upload(data, id, epoch);
    phase.value = 'talking';
    node.port.postMessage(true);
  } catch (error) {
    if (stateNow()) stop(error instanceof Error && error.name === 'NotAllowedError'
      ? '麦克风权限未开启。允许后再按住说话。'
      : error instanceof Error ? error.message : '无法启动喊话。');
  }
}

function pointerStart(event: PointerEvent) {
  if (event.button !== 0 || !event.isPrimary) return;
  (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  void start();
}

function end() { if (phase.value !== 'idle') stop(); }
function visibility() { if (document.hidden) end(); }

onMounted(() => {
  void updateCapability();
  window.addEventListener('blur', end);
  window.addEventListener('pagehide', end);
  window.addEventListener('offline', end);
  document.addEventListener('visibilitychange', visibility);
});
onUnmounted(() => {
  disposed = true;
  stop();
  window.removeEventListener('blur', end);
  window.removeEventListener('pagehide', end);
  window.removeEventListener('offline', end);
  document.removeEventListener('visibilitychange', visibility);
});
watch(() => [props.deviceId, props.channelId], updateCapability);
</script>

<template>
  <div v-if="available" class="mt-3 flex flex-wrap items-center gap-3 rounded-md border p-3">
    <button
      class="touch-none select-none rounded-md border bg-background px-4 py-2 text-sm font-medium focus-visible:outline focus-visible:outline-2"
      :class="{ 'border-red-600 text-red-600': phase === 'talking' }"
      type="button"
      :aria-pressed="phase === 'talking'"
      @pointerdown="pointerStart"
      @pointerup="end"
      @pointercancel="end"
      @lostpointercapture="end"
      @blur="end"
      @keydown.space.prevent="!$event.repeat && start()"
      @keyup.space.prevent="end"
      @keydown.enter.prevent="!$event.repeat && start()"
      @keyup.enter.prevent="end"
    >
      {{ phase === 'talking' ? '正在喊话，松开停止' : phase === 'connecting' ? '正在连接，松开取消' : '按住说话' }}
    </button>
    <span role="status" class="text-sm text-muted-foreground">{{ notice || '单向喊话，不保存音频' }}</span>
  </div>
</template>
