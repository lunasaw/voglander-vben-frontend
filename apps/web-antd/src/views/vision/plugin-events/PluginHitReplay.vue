<script setup lang="ts">
import type { HitReplayGrant } from './hit-replay';

import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { useAccessStore } from '@vben/stores';

import { loadReplayClip, resolveHitReplay, validSeekTarget } from './hit-replay';

const props = defineProps<{ eventId: string; grant?: HitReplayGrant | null; taskId: string }>();
const access = useAccessStore();
const expired = ref(false);
const candidate = computed(() => !expired.value && access.accessToken
  ? resolveHitReplay(props.grant,props.taskId,props.eventId,window.location.origin)
  : undefined);
const phase = ref<'idle' | 'loading' | 'ready' | 'playing' | 'paused' | 'error'>('idle');
const reason = ref('');
const mediaUrl = ref<string>();
const player = ref<HTMLVideoElement>();
const epoch = ref(0);
let request: AbortController | undefined;
let grantDeadline: ReturnType<typeof setTimeout> | undefined;
let decodeDeadline: ReturnType<typeof setTimeout> | undefined;

function reset() {
  epoch.value++;
  request?.abort();
  request = undefined;
  if (decodeDeadline) clearTimeout(decodeDeadline);
  decodeDeadline = undefined;
  const element = player.value;
  if (element) {
    element.pause();
    element.removeAttribute('src');
    element.load();
  }
  if (mediaUrl.value) URL.revokeObjectURL(mediaUrl.value);
  mediaUrl.value = undefined;
  reason.value = '';
  phase.value = 'idle';
}

function fail(message: string) {
  reset();
  reason.value = message;
  phase.value = 'error';
}

watch([() => props.taskId,() => props.eventId,() => props.grant,() => access.accessToken],() => {
  reset();
  if (grantDeadline) clearTimeout(grantDeadline);
  const until = props.grant?.expiresAtMs;
  expired.value = until !== undefined && until <= Date.now();
  if (until !== undefined && !expired.value && Number.isSafeInteger(until)) {
    const expire = () => { expired.value = true; reset(); };
    grantDeadline = setTimeout(expire,Math.min(120_000,until-Date.now()));
  }
},{flush:'sync',immediate:true});
onBeforeUnmount(() => {
  if (grantDeadline) clearTimeout(grantDeadline);
  reset();
});

async function seekHit() {
  const target = candidate.value;
  const token = access.accessToken;
  if (!target || !token || phase.value === 'loading') return;
  reset();
  const generation = epoch.value;
  phase.value = 'loading';
  request = new AbortController();
  try {
    const signal = AbortSignal.any([request.signal,AbortSignal.timeout(15_000)]);
    const clip = await loadReplayClip(target.url,signal,token);
    if (generation !== epoch.value || !candidate.value) return;
    mediaUrl.value = URL.createObjectURL(clip);
    decodeDeadline = setTimeout(() => {
      if (generation === epoch.value) fail('录像未能定位到命中帧。');
    },8_000);
  } catch {
    if (generation === epoch.value) fail('录像暂时无法读取；事件仍可查看。');
  }
}

function current(event: Event) {
  const element = player.value;
  return element && Number(element.dataset.replayEpoch) === epoch.value &&
    event.currentTarget === element && mediaUrl.value && candidate.value ? element : undefined;
}

function metadata(event: Event) {
  const element = current(event);
  const target = candidate.value;
  if (!element || !target || phase.value !== 'loading') return;
  if (!validSeekTarget(target.offsetSeconds,element.duration)) {
    fail('命中时间超出录像范围，无法回看。');
    return;
  }
  element.currentTime = target.offsetSeconds;
}

function finishSeek(event: Event) {
  const element = current(event);
  const target = candidate.value;
  if (!element || !target || phase.value !== 'loading' || element.seeking ||
      element.readyState < 2 || !validSeekTarget(target.offsetSeconds,element.duration) ||
      Math.abs(element.currentTime - target.offsetSeconds) > 0.05) return;
  if (decodeDeadline) clearTimeout(decodeDeadline);
  decodeDeadline = undefined;
  phase.value = 'ready';
}

async function resume() {
  const element = player.value;
  if (!element || !['ready','paused'].includes(phase.value) || !candidate.value) return;
  const generation = epoch.value;
  try {
    await element.play();
    if (generation === epoch.value) phase.value = 'playing';
  } catch {
    if (generation === epoch.value) fail('无法开始播放；事件仍可查看。');
  }
}

function mediaError(event: Event) {
  if (current(event)) fail('无法解码录像；事件仍可查看。');
}
</script>

<template>
  <section aria-label="命中事件回看" class="replay-section">
    <h3 class="text-sm font-semibold">命中事件回看</h3>
    <p v-if="!candidate" class="text-xs text-muted-foreground">无可回看的授权录像。</p>
    <template v-else>
      <div class="replay-actions">
        <button class="replay-button" type="button" :disabled="phase === 'loading'" @click="seekHit">
          {{ phase === 'loading' ? '正在定位…' : '跳到命中帧' }}
        </button>
        <button v-if="phase === 'ready' || phase === 'paused'" class="replay-button" type="button" @click="resume">
          {{ phase === 'ready' ? '从命中帧播放' : '继续播放' }}
        </button>
      </div>
      <p v-if="phase === 'ready'" role="status" class="text-xs text-muted-foreground">已定位到命中帧，录像已暂停。</p>
      <p v-if="reason" role="status" class="text-xs text-muted-foreground">{{ reason }}</p>
      <video
        v-if="mediaUrl"
        v-show="phase === 'ready' || phase === 'playing' || phase === 'paused'"
        :key="epoch"
        ref="player"
        :data-replay-epoch="epoch"
        :src="mediaUrl"
        :controls="phase !== 'loading'"
        aria-label="授权录像"
        class="replay-video"
        playsinline
        preload="auto"
        @loadeddata="finishSeek"
        @loadedmetadata="metadata"
        @seeked="finishSeek"
        @pause="current($event) && phase === 'playing' && (phase = 'paused')"
        @play="current($event) && (phase === 'ready' || phase === 'paused') && (phase = 'playing')"
        @error="mediaError"
      ></video>
    </template>
  </section>
</template>

<style scoped>
.replay-section { display: grid; gap: 6px; padding: 8px 0; }
.replay-actions { display: flex; flex-wrap: wrap; gap: 6px; }
.replay-button { padding: 4px 8px; border: 1px solid hsl(var(--border)); border-radius: 6px; color: hsl(var(--primary)); }
.replay-button:focus-visible { outline: 2px solid hsl(var(--ring)); }
.replay-button:disabled { opacity: .65; }
.replay-video { display: block; max-width: 100%; width: 100%; border-radius: 8px; background: hsl(var(--background)); }
</style>
