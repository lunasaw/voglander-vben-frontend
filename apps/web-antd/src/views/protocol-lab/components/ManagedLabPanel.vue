<script setup lang="ts">
import type { ProtocolLabApi } from '#/api/protocol-lab';
import type { ManagedAction } from '#/api/protocol-lab-managed';
import type { LabEvent } from '#/composables/useSseEvents';

import type { ManagedSipEvent } from '../managed-lab';

import { computed, onBeforeUnmount, onMounted, ref } from 'vue';

import { useAppConfig } from '@vben/hooks';
import { useAccessStore } from '@vben/stores';

import { Alert, Card } from 'ant-design-vue';

import { managedLab } from '#/api/protocol-lab-managed';
import PtzControl from '#/components/PtzControl.vue';
import FlvPlayer from '#/views/media/media-player/players/FlvPlayer.vue';

import { managedEventTime, mergeManagedTimeline } from '../managed-lab';
import SipTimeline from './SipTimeline.vue';

const { config } = defineProps<{ config: ProtocolLabApi.LabConfig }>();
const busy = ref('');
const message = ref('');
const error = ref('');
const timelineState = ref('正在连接');
const previewState = ref('未开始');
const playRequested = ref(false);
const playerKey = ref(0);
const access = useAccessStore();
const { apiURL } = useAppConfig(import.meta.env, import.meta.env.PROD);
const mediaUrl = computed(() => {
  const url = new URL(`${(apiURL || '').replace(/\/$/, '')}/api/v1/lab/client/platform/media.flv`, window.location.origin);
  return url.origin === window.location.origin ? url.href : undefined;
});
const previewHeaders = computed(() =>
  access.accessToken ? { Authorization: `Bearer ${access.accessToken}` } : undefined,
);
const events = ref<ManagedSipEvent[]>([]);
const ctl = new AbortController();
let after = 0;
let polling = false;
let playRetries = 0;
let timelineTimer: ReturnType<typeof setTimeout> | undefined;
let playTimer: ReturnType<typeof setTimeout> | undefined;

const deviceActions = {
  register: '注册内置设备',
  catalog: '上报模拟目录',
  info: '上报设备信息',
  keepalive: '发送心跳',
  unregister: '注销设备',
} as const;
const platformActions = {
  CATALOG: '查询目录',
  INFO: '查询设备信息',
  STATUS: '查询设备状态',
  PLAY: '开始点播',
  STOP: '停止点播',
} as const;
const inspectionActions = {
  POSITION_QUERY: '查询移动位置',
  CONFIG_BASIC_QUERY: '查询基础配置（只读）',
  REBOOT: '重启内置模拟设备',
  GUARD_ARM: '布防',
  GUARD_DISARM: '撤防',
} as const;
const recordingActions = {
  RECORD_START: '开始录像',
  RECORD_STOP: '停止录像',
  RECORD_QUERY: '查询录像',
} as const;
const presetActions = {
  PRESET_QUERY: '查询预置位',
  PRESET_SET_1: '设置预置位 1',
  PRESET_CALL_1: '调用预置位 1',
  PRESET_DELETE_1: '删除预置位 1',
} as const;
const advancedGroups = [
  { title: '设备控制与查询', actions: inspectionActions, hint: '仅操作内置模拟设备；隔离模式不提供语音广播。' },
  { title: '录像控制', actions: recordingActions, hint: '查询窗口固定为最近 10 分钟，结果以 SIP 响应为准。' },
  { title: '预置位', actions: presetActions, hint: '验证台只允许使用预置位 1。' },
];
const ptzLabels = {
  PTZ_DOWN: '云台下移', PTZ_DOWN_LEFT: '云台左下', PTZ_DOWN_RIGHT: '云台右下',
  PTZ_LEFT: '云台左转', PTZ_RIGHT: '云台右转', PTZ_STOP: '停止云台',
  PTZ_UP: '云台上移', PTZ_UP_LEFT: '云台左上', PTZ_UP_RIGHT: '云台右上',
  PTZ_ZOOM_IN: '云台放大', PTZ_ZOOM_OUT: '云台缩小',
} as const;
const actionLabels: Record<ManagedAction, string> = {
  ...platformActions, ...inspectionActions, ...recordingActions, ...presetActions, ...ptzLabels,
};

const sipEvents = computed<LabEvent[]>(() =>
  events.value.map((event) => ({
    data: event.fields,
    dir: event.direction === 'PLATFORM_TO_DEVICE' ? 'in' : 'out',
    seq: event.seq,
    topic: event.topic,
    ts: managedEventTime(event.at),
  })),
);
const deviceEvents = computed(() => sipEvents.value.filter((event) => event.dir === 'in'));
const platformEvents = computed(() => sipEvents.value.filter((event) => event.dir === 'out'));

async function refreshTimeline() {
  if (polling || ctl.signal.aborted) return;
  polling = true;
  try {
    const page = await managedLab.timeline(after, ctl.signal);
    if (ctl.signal.aborted) return;
    if (!Array.isArray(page.items) || !Number.isSafeInteger(page.nextAfter))
      throw new Error('Invalid timeline');
    events.value = mergeManagedTimeline(events.value, page.items, page.reset);
    after = page.nextAfter;
    timelineState.value = '已连接';
  } catch {
    if (!ctl.signal.aborted) timelineState.value = '未连接，正在重试';
  } finally {
    polling = false;
    if (!ctl.signal.aborted) {
      clearTimeout(timelineTimer);
      timelineTimer = setTimeout(refreshTimeline, 1500);
    }
  }
}
function closePreview(label: string) {
  playRequested.value = false;
  clearTimeout(playTimer);
  previewState.value = label;
}
function startPreview() {
  clearTimeout(playTimer);
  if (!mediaUrl.value || !previewHeaders.value) {
    closePreview('播放需要有效登录和同源媒体接口');
    return;
  }
  playRetries = 0;
  playRequested.value = true;
  playerKey.value++;
  previewState.value = '等待 HTTP-FLV 首帧';
}
function playerReady() {
  playRetries = 0;
  previewState.value = '已解码 · HTTP-FLV';
}
function playerError(info: { code?: number }) {
  if (!playRequested.value || ctl.signal.aborted) return;
  clearTimeout(playTimer);
  if (info.code === 401 || info.code === 403 || playRetries >= 5) {
    closePreview('媒体不可用，可手动重试');
    return;
  }
  previewState.value = '媒体连接中断，正在重连';
  playTimer = setTimeout(() => {
    playRetries++;
    playerKey.value++;
  }, Math.min(1000 * 2 ** playRetries, 5000));
}
function sendPtz({ command }: { command: string }) {
  const action = `PTZ_${command}`;
  if (Object.hasOwn(ptzLabels, action)) return runPlatform(action as ManagedAction);
}
async function run(label: string, work: () => Promise<unknown>) {
  if (busy.value) return;
  busy.value = label;
  message.value = '';
  error.value = '';
  try {
    await work();
    if (!ctl.signal.aborted) {
      message.value = label + '：请求已受理，请以 SIP 时间线为准。';
      void refreshTimeline();
    }
  } catch {
    if (!ctl.signal.aborted) error.value = label + '失败，请检查内置验证台状态。';
  } finally {
    busy.value = '';
  }
}
function runDevice(action: keyof typeof deviceActions) {
  return run(deviceActions[action], async () => {
    await managedLab.device(action, ctl.signal);
    if (action === 'unregister') closePreview('设备已请求注销');
  });
}
function runPlatform(action: ManagedAction) {
  return run(actionLabels[action], async () => {
    const reply = await managedLab.command(action, ctl.signal);
    if (reply.accepted !== true) throw new Error('Command rejected');
    if (ctl.signal.aborted) return;
    if (action === 'STOP') closePreview('已请求停止');
    if (action === 'PLAY') startPreview();
  });
}

onMounted(refreshTimeline);
onBeforeUnmount(() => {
  ctl.abort();
  clearTimeout(timelineTimer);
  closePreview('已关闭');
});
</script>

<template>
  <section aria-label="内置 GB28181 协议验证台" data-testid="managed-gb-lab">
    <Alert show-icon type="info" message="内置 GB28181 协议验证台"
      description="只操作本机隔离的模拟设备和媒体。协议操作是否完成，以实际 SIP 事件为准。" class="mb-4" />

    <div class="lab-grid">
      <Card title="模拟设备 · 上行">
        <p class="mb-2">模拟设备 {{ config.clientId }} · {{ config.transport }}</p>
        <div class="command-row">
          <button v-for="(label, action) in deviceActions" :key="action" :disabled="Boolean(busy)"
            type="button" :data-testid="'managed-device-' + action" @click="runDevice(action)">{{ label }}</button>
        </div>
        <h3 class="mt-4 font-semibold">设备收到 · 平台下行</h3>
        <SipTimeline :events="deviceEvents" show-protocol-fields />
      </Card>
      <Card title="验证平台 · 下行">
        <div class="command-row">
          <button v-for="(label, action) in platformActions" :key="action" :disabled="Boolean(busy)"
            type="button" :data-testid="'managed-platform-' + action.toLowerCase()" @click="runPlatform(action)">{{ label }}</button>
        </div>
        <div class="mt-3" data-testid="managed-ptz">
          <h3 class="font-semibold">云台控制</h3>
          <PtzControl :device-id="config.clientId" :disabled="Boolean(busy)" @command="sendPtz" />
        </div>
        <div class="preview" data-testid="managed-preview">
          <strong>实时点播 · 内置 HTTP-FLV</strong>
          <p role="status">{{ previewState }}</p>
          <FlvPlayer v-if="playRequested && mediaUrl && previewHeaders" :key="playerKey"
            :url="mediaUrl" format="httpFlv" :preview-headers="previewHeaders"
            :managed-recovery="true" :height="260" autoplay
            @player-ready="playerReady" @player-error="playerError"
            @format-not-supported="closePreview('当前浏览器不支持 HTTP-FLV')" />
        </div>
        <details class="advanced" open>
          <summary class="font-semibold">更多协议操作</summary>
          <section v-for="group in advancedGroups" :key="group.title" class="mt-3" :aria-label="group.title">
            <h3 class="font-semibold">{{ group.title }}</h3>
            <p class="text-muted-foreground">{{ group.hint }}</p>
            <div class="command-row">
              <button v-for="(label, action) in group.actions" :key="action" :disabled="Boolean(busy)"
                type="button" :data-testid="'managed-platform-' + action.toLowerCase()"
                @click="runPlatform(action)">{{ label }}</button>
            </div>
          </section>
        </details>
        <h3 class="mt-4 font-semibold">平台收到 · 设备上行</h3>
        <SipTimeline :events="platformEvents" show-protocol-fields />
      </Card>
    </div>
    <div class="mt-3 flex flex-wrap items-center gap-3">
      <span role="status" data-testid="managed-timeline-status">SIP 时间线：{{ timelineState }}</span>
      <button class="timeline-clear" type="button" @click="events = []">清空显示</button>
      <span v-if="message" role="status">{{ message }}</span>
      <span v-if="error" role="alert">{{ error }}</span>
    </div>
  </section>
</template>

<style scoped>
.lab-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; }
.command-row { display: flex; flex-wrap: wrap; gap: 8px; }
.command-row button, .timeline-clear { border: 1px solid hsl(var(--border)); border-radius: 6px; padding: 5px 10px; }
.command-row button:disabled { opacity: .5; }
.advanced, .preview { margin-top: 12px; padding: 8px; border: 1px solid hsl(var(--border)); border-radius: 6px; }
@media (max-width: 900px) { .lab-grid { grid-template-columns: 1fr; } }
</style>
