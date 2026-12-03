<script lang="ts" setup>
import type { DeviceRecordItem, DeviceRecordRange } from '#/api/device';

import { onBeforeUnmount, ref, watch } from 'vue';
import { Alert, Button, Modal, Spin } from 'ant-design-vue';

import {
  liveKeepalive, liveStart, liveStop, negotiateDeviceWebRtc,
  queryChannelRecordings, startChannelPlayback,
} from '#/api/device';

import CloudRecordingPanel from './cloud-recording-panel.vue';
import { playerError, recordInterval } from './stream-policy';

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
let playback: DeviceRecordRange | undefined;
let streamId: string | undefined;
let peer: RTCPeerConnection | undefined;
let operation: AbortController | undefined;
let search: AbortController | undefined;
let lease: ReturnType<typeof setInterval> | undefined;
let firstFrame: ReturnType<typeof setTimeout> | undefined;
let playing = false;

function reset() {
  operation?.abort();
  operation = undefined;
  clearInterval(lease);
  clearTimeout(firstFrame);
  peer?.close();
  peer = undefined;
  const id = streamId;
  streamId = undefined;
  if (id) void liveStop(id).catch(() => {});
  if (video.value) video.value.srcObject = null;
  playing = false;
}

function fail(text: string) {
  reset();
  status.value = '';
  error.value = text;
}

async function connect(range?: DeviceRecordRange) {
  reset();
  playback = range;
  error.value = '';
  status.value = '正在等待设备和媒体服务';
  const request = new AbortController();
  operation = request;
  let stage: 'frame' | 'sdp' | 'session' = 'session';
  try {
    const result = range
      ? await startChannelPlayback(range)
      : await liveStart({ deviceId: props.deviceId, channelId: props.channelId }, 30_000);
    if (!result?.streamId) throw new Error('服务器未返回播放会话');
    if (request.signal.aborted) {
      await liveStop(result.streamId).catch(() => {});
      return;
    }
    const id = result.streamId;
    streamId = id;
    lease = setInterval(() => {
      void liveKeepalive(id).catch(() => {
        if (!request.signal.aborted) fail('会话续约失败，请重新连接。');
      });
    }, 10_000);
    stage = 'sdp';
    status.value = '正在建立 WebRTC 连接';
    const rtc = new RTCPeerConnection();
    peer = rtc;
    rtc.addTransceiver('video', { direction: 'recvonly' });
    rtc.addTransceiver('audio', { direction: 'recvonly' });
    rtc.ontrack = (event) => {
      if (video.value && event.track.kind === 'video' && !request.signal.aborted) {
        video.value.srcObject = event.streams[0] ?? new MediaStream([event.track]);
      }
    };
    rtc.onconnectionstatechange = () => {
      if (rtc.connectionState === 'failed' && !request.signal.aborted) {
        fail('媒体连接中断，请重新连接并检查 RTC 网络端口。');
      }
    };
    await rtc.setLocalDescription(await rtc.createOffer());
    const answer = await negotiateDeviceWebRtc(id, rtc.localDescription?.sdp ?? '', request.signal);
    if (request.signal.aborted) return;
    await rtc.setRemoteDescription({ type: 'answer', sdp: answer });
    if (request.signal.aborted) return;
    stage = 'frame';
    if (!playing) {
      status.value = '已连接，等待视频首帧';
      firstFrame = setTimeout(() => {
        if (!request.signal.aborted && !playing) fail(playerError('frame', null));
      }, 12_000);
    }
  } catch (e) {
    if (!request.signal.aborted) fail(playerError(stage, e));
  }
}

function onPlaying() {
  playing = true;
  clearTimeout(firstFrame);
  status.value = '正在播放';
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
  void connect({
    deviceId: props.deviceId, channelId: props.channelId,
    startTime: record.startTime, endTime: record.endTime,
  });
}

watch(tab, (value) => {
  reset();
  error.value = '';
  status.value = '';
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
      <label>开始 <input v-model="start" required type="datetime-local" /></label>
      <label>结束 <input v-model="end" required type="datetime-local" /></label>
      <Button :loading="searching" html-type="submit">查询录像</Button>
    </form>
    <p v-if="tab === 'records'">按设备所在地时间查询，单次最多 24 小时。</p>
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
    <CloudRecordingPanel v-if="tab === 'cloud'" :device-id="deviceId" :channel-id="channelId" />
    <video v-show="tab !== 'cloud'" ref="video" autoplay muted playsinline controls aria-label="通道视频" @playing="onPlaying"></video>
    <div v-if="tab !== 'cloud'" class="stream-tools">
      <Alert v-if="error" type="error" :message="error" show-icon />
      <span v-else-if="status" role="status"><Spin v-if="status !== '正在播放'" size="small" /> {{ status }}</span>
      <Button v-if="error" @click="connect(playback)">重新连接</Button>
      <Button v-else-if="status" @click="reset(); status = ''">停止</Button>
      <Button v-else-if="tab === 'live'" @click="connect()">开始点播</Button>
    </div>
  </Modal>
</template>

<style scoped>
.stream-tools { display: flex; align-items: center; gap: .75rem; flex-wrap: wrap; margin: .65rem 0; }
.record-list { max-height: 12rem; overflow: auto; }
.record-list li { padding: .2rem 0; }
video { width: 100%; display: block; background: #0b111a; aspect-ratio: 16 / 9; }
input { border: 1px solid #8888; padding: .25rem; border-radius: .25rem; }
</style>
