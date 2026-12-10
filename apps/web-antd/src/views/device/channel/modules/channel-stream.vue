<script lang="ts" setup>
import type { DeviceRecordItem, DeviceRecordRange } from '#/api/device';

import type { PlaybackStage } from './live-recovery';

import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { Alert, Button, Modal, Spin } from 'ant-design-vue';

import {
  getDevicePage, liveKeepalive, liveStart, liveStop, negotiateDeviceWebRtc,
  queryChannelRecordings, startChannelPlayback,
} from '#/api/device';

import CloudRecordingPanel from './cloud-recording-panel.vue';
import { createLiveRecovery, createLiveStallMonitor, diagnosePlayback } from './live-recovery';
import { createPlaybackTrace } from './playback-trace';
import { playbackSeekRange, recordInterval, recordingDuration } from './stream-policy';

const props = defineProps<{ channelId: string; deviceId: string; title: string }>();
const emit = defineEmits<{ close: [] }>();
const video = ref<HTMLVideoElement>();
const tab = ref<'cloud' | 'live' | 'records'>('live');
const status = ref('');
const error = ref('');
const searchError = ref('');
const start = ref('');
const end = ref('');
const records = ref<DeviceRecordItem[]>();
const searching = ref(false);
const selectedRecording = ref<DeviceRecordRange>();
const seekOffset = ref(0);
const seekDuration = computed(() => selectedRecording.value
  ? recordingDuration(selectedRecording.value.startTime, selectedRecording.value.endTime) : 0);
const seekPreview = computed(() => selectedRecording.value && seekDuration.value > 0
  ? playbackSeekRange(selectedRecording.value.startTime, selectedRecording.value.endTime, seekOffset.value).startTime
  : '');
let playback: DeviceRecordRange | undefined;
let streamId: string | undefined;
let peer: RTCPeerConnection | undefined;
let operation: AbortController | undefined;
let search: AbortController | undefined;
let lease: ReturnType<typeof setInterval> | undefined;
let firstFrame: ReturnType<typeof setTimeout> | undefined;
let stall: ReturnType<typeof setInterval> | undefined;
let retry: ReturnType<typeof setTimeout> | undefined;
let playing = false;
const sessionWork = { live: Promise.resolve(), recording: Promise.resolve() };
const retrying = ref(false);
const recovery = createLiveRecovery();

function enqueue<T>(kind: keyof typeof sessionWork, work: () => Promise<T>) {
  // Live reuses channel-level IDs. A selected archive has its own ID and
  // can start while obsolete live work drains. Serialize all archive work.
  const previous = kind === 'recording'
    ? sessionWork.recording
    : Promise.all([sessionWork.live, sessionWork.recording]);
  const task = previous.then(work);
  sessionWork[kind] = task.then(() => {}, () => {});
  return task;
}

function reset() {
  operation?.abort();
  operation = undefined;
  clearInterval(lease);
  clearInterval(stall);
  clearTimeout(firstFrame);
  clearTimeout(retry);
  retrying.value = false;
  peer?.close();
  peer = undefined;
  const id = streamId;
  streamId = undefined;
  if (id) void enqueue(playback ? 'recording' : 'live', () => liveStop(id)).catch(() => {});
  if (video.value) video.value.srcObject = null;
  playing = false;
}

function stop() {
  reset();
  recovery.reset();
  status.value = '';
  error.value = '';
}

function fail(diagnosis: ReturnType<typeof diagnosePlayback>) {
  reset();
  status.value = '';
  error.value = diagnosis.text;
  if (tab.value !== 'live' || !diagnosis.retry) return;
  const next = recovery.next();
  if (!next) {
    error.value += ' 自动重连已停止，可手动重试。';
    return;
  }
  retrying.value = true;
  status.value = `准备自动重连（${next.attempt}/${next.maxAttempts}）`;
  retry = setTimeout(() => { void connect(undefined, true); }, next.delay);
}

async function connect(range?: DeviceRecordRange, recover = false) {
  reset();
  playback = range;
  error.value = '';
  status.value = '正在等待设备和媒体服务';
  const request = new AbortController();
  operation = request;
  const trace = range ? createPlaybackTrace(request.signal) : undefined;
  let stage: PlaybackStage = 'session';
  try {
    const id = await enqueue(range ? 'recording' : 'live', async () => {
      if (request.signal.aborted) return;
      // Don't abort session acquisition itself: if it completes after a close, we
      // must release its reference. Stop/acquire are ordered for reusable stream IDs.
      trace?.mark('request-start');
      const result = range
        ? await startChannelPlayback(range)
        : await liveStart({ deviceId: props.deviceId, channelId: props.channelId, ...(recover && { recover: true }) }, 30_000, true);
      if (!result?.streamId) throw new Error('服务器未返回播放会话');
      if (request.signal.aborted) {
        await liveStop(result.streamId).catch(() => {});
        return;
      }
      streamId = result.streamId;
      return streamId;
    });
    if (!id || request.signal.aborted) return;
    trace?.mark('session-ready');
    let leasePending = false;
    lease = setInterval(() => {
      if (leasePending) return;
      leasePending = true;
      void liveKeepalive(id)
        .then((ok) => {
          if (!ok && !request.signal.aborted) fail(diagnosePlayback('lease'));
        })
        .catch((e) => {
          if (!request.signal.aborted) fail(diagnosePlayback('lease', e));
        })
        .finally(() => { leasePending = false; });
    }, 10_000);
    stage = 'sdp';
    status.value = '正在建立 WebRTC 连接';
    if (typeof RTCPeerConnection === 'undefined') {
      fail({ retry: false, text: '浏览器不支持 WebRTC，请使用支持 WebRTC 的浏览器。' });
      return;
    }
    const rtc = new RTCPeerConnection();
    peer = rtc;
    rtc.addTransceiver('video', { direction: 'recvonly' });
    rtc.addTransceiver('audio', { direction: 'recvonly' });
    rtc.ontrack = (event) => {
      if (video.value && event.track.kind === 'video' && !request.signal.aborted) {
        video.value.srcObject = event.streams[0] ?? new MediaStream([event.track]);
        trace?.watchFrame(video.value);
      }
    };
    if (trace) {
      rtc.oniceconnectionstatechange = () => {
        if (['connected', 'completed'].includes(rtc.iceConnectionState)) trace.mark('ice-connected');
      };
    }
    rtc.onconnectionstatechange = () => {
      if (rtc.connectionState === 'failed' && !request.signal.aborted) {
        fail(diagnosePlayback('rtc'));
      }
    };
    await rtc.setLocalDescription(await rtc.createOffer());
    if (request.signal.aborted) return;
    const answer = await negotiateDeviceWebRtc(id, rtc.localDescription?.sdp ?? '', request.signal);
    if (request.signal.aborted) return;
    trace?.mark('sdp-answer');
    await rtc.setRemoteDescription({ type: 'answer', sdp: answer });
    if (request.signal.aborted) return;
    if (!playing) {
      status.value = '已连接，等待视频首帧';
      firstFrame = setTimeout(() => {
        if (!request.signal.aborted && !playing) fail(diagnosePlayback('frame'));
      }, 12_000);
    }
    if (!range) {
      const monitor = createLiveStallMonitor();
      stall = setInterval(() => {
        const media = video.value;
        if (!media || request.signal.aborted) return;
        if (monitor(media.currentTime, playing && !media.paused && !document.hidden)) {
          fail(diagnosePlayback('frame'));
        }
      }, 1000);
    }
  } catch (e) {
    if (request.signal.aborted) return;
    let diagnosis = diagnosePlayback(stage, e);
    if (!range && stage === 'session' && diagnosis.retry) {
      // Read the current server-side registration promptly, not the stale table row.
      const devices = await getDevicePage({ page: 1, size: 1 },
        { deviceId: props.deviceId }, request.signal).catch(() => undefined);
      if (request.signal.aborted) return;
      if (devices?.items.some(({ deviceId, status }) => deviceId === props.deviceId && status === 0)) {
        diagnosis = diagnosePlayback('session', { code: 710015 });
      }
    }
    fail(diagnosis);
  }
}

function onPlaying() {
  if (!operation || !video.value?.videoWidth) return;
  playing = true;
  if (tab.value === 'live') recovery.playing();
  clearTimeout(firstFrame);
  status.value = '正在播放';
}

function onVideoError() {
  if (operation && video.value?.srcObject) fail(diagnosePlayback('frame'));
}

function onEnded() {
  if (operation && tab.value === 'live') fail(diagnosePlayback('rtc'));
}

function retryManually() {
  recovery.reset();
  void connect(playback);
}

async function findRecords() {
  search?.abort();
  searchError.value = '';
  records.value = undefined;
  const request = new AbortController();
  search = request;
  searching.value = true;
  try {
    const range = recordInterval(start.value, end.value);
    const items = await queryChannelRecordings({
      ...range, deviceId: props.deviceId, channelId: props.channelId,
    }, request.signal);
    if (!request.signal.aborted) records.value = items;
  } catch (e) {
    if (!request.signal.aborted) searchError.value = e instanceof Error ? e.message : '录像查询失败';
  } finally {
    if (search === request) searching.value = false;
  }
}

function playRecording(record: DeviceRecordItem) {
  seekOffset.value = 0;
  selectedRecording.value = {
    deviceId: props.deviceId, channelId: props.channelId,
    startTime: record.startTime, endTime: record.endTime,
  };
  void connect(selectedRecording.value);
}

function jumpToRecordingPoint() {
  const selection = selectedRecording.value;
  if (!selection || seekDuration.value <= 1) return;
  const range = playbackSeekRange(selection.startTime, selection.endTime, seekOffset.value);
  // Reopen the actual interval rather than issuing an unconfirmed in-dialog SIP INFO.
  // connect() destroys the old player and serializes release before the new INVITE.
  void connect({ ...selection, ...range });
}

watch(tab, (value) => {
  stop();
  selectedRecording.value = undefined;
  seekOffset.value = 0;
  if (value === 'live') {
    search?.abort();
    searching.value = false;
    void connect();
  }
});
onBeforeUnmount(() => { reset(); search?.abort(); });
void connect();
</script>

<template>
  <Modal :open="true" :title="title" :width="880" :footer="null" @cancel="emit('close')">
    <div class="stream-tools">
      <Button :type="tab === 'live' ? 'primary' : 'default'" @click="tab = 'live'">实时画面</Button>
      <Button :type="tab === 'records' ? 'primary' : 'default'" @click="tab = 'records'">录像回放</Button>
      <Button :type="tab === 'cloud' ? 'primary' : 'default'" @click="tab = 'cloud'">云端录像</Button>
    </div>
    <form v-if="tab === 'records'" class="stream-tools" @submit.prevent="findRecords">
      <label>开始 <input v-model="start" required step="1" type="datetime-local" /></label>
      <label>结束 <input v-model="end" required step="1" type="datetime-local" /></label>
      <Button :loading="searching" html-type="submit">查询录像</Button>
    </form>
    <p v-if="tab === 'records'">按设备所在地时间查询，精确到秒，单次最多 24 小时。</p>
    <Alert v-if="tab === 'records' && searchError" :message="searchError" type="error" show-icon />
    <template v-if="tab === 'records' && records">
      <ul v-if="records.length" class="record-list">
        <li v-for="(record, i) in records" :key="i">
          {{ record.startTime }} → {{ record.endTime }}
          <Button size="small" @click="playRecording(record)">播放此段</Button>
        </li>
      </ul>
      <p v-else>设备在此时间范围内没有录像。</p>
    </template>
    <form v-if="tab === 'records' && seekDuration > 1" class="record-seek" @submit.prevent="jumpToRecordingPoint">
      <label for="recording-seek">录像定位</label>
      <input id="recording-seek" v-model.number="seekOffset" type="range" min="0" :max="seekDuration - 1" step="1" />
      <output for="recording-seek">{{ seekPreview.replace('T', ' ') }}</output>
      <Button html-type="submit" size="small">从此处播放</Button>
      <p>定位会重新打开这段设备录像，不会切回实时画面。</p>
    </form>
    <CloudRecordingPanel v-if="tab === 'cloud'" :device-id="deviceId" :channel-id="channelId" />
    <video v-show="tab !== 'cloud'" ref="video" autoplay muted playsinline controls aria-label="通道视频" @playing="onPlaying" @error="onVideoError" @ended="onEnded"></video>
    <div v-if="tab !== 'cloud'" class="stream-tools">
      <Alert v-if="error" :type="retrying ? 'warning' : 'error'" :message="error" show-icon />
      <span v-if="status" role="status"><Spin v-if="status !== '正在播放'" size="small" /> {{ status }}</span>
      <Button v-if="retrying" @click="stop">取消重连</Button>
      <Button v-else-if="error" @click="retryManually">重新连接</Button>
      <Button v-else-if="status" @click="stop">停止</Button>
      <Button v-else-if="tab === 'live'" @click="connect()">开始点播</Button>
    </div>
  </Modal>
</template>

<style scoped>
.stream-tools { display: flex; align-items: center; gap: .75rem; flex-wrap: wrap; margin: .65rem 0; }
.record-list { max-height: 12rem; overflow: auto; }
.record-list li { padding: .2rem 0; }
.record-seek { display: flex; align-items: center; flex-wrap: wrap; gap: .5rem .75rem; margin: .75rem 0; }
.record-seek input { flex: 1 1 12rem; padding: 0; }
.record-seek output { font-variant-numeric: tabular-nums; }
.record-seek p { flex: 1 0 100%; margin: 0; color: var(--color-muted-foreground); }
video { width: 100%; display: block; background: #0b111a; aspect-ratio: 16 / 9; }
input { border: 1px solid #8888; padding: .25rem; border-radius: .25rem; }
</style>
