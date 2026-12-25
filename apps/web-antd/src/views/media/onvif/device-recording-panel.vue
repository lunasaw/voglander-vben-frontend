<script lang="ts" setup>
import type { OnvifCredentials, OnvifPreview } from '#/api/media/onvif';
import type {
  DeviceArchive,
  DeviceArchiveWindow,
  DeviceRecordingJob,
} from '#/api/media/onvif-device-recording';

import { computed, onBeforeUnmount, ref, watch } from 'vue';

import { useAppConfig } from '@vben/hooks';
import { useAccessStore } from '@vben/stores';

import { Alert, Button, Empty, Select, Space } from 'ant-design-vue';

import { buildMediaPreviewUrls } from '#/api/media/media-preview';
import {
  deviceRecordingCapabilities,
  deviceRecordingJobs,
  playDeviceArchive,
  searchDeviceArchives,
  setDeviceRecordingJobMode,
  stopDeviceArchive,
} from '#/api/media/onvif-device-recording';

import MediaPlayer from '../media-player/index.vue';

const props = defineProps<{
  active: boolean;
  cameraId: string;
  canOperate: boolean;
  credentials: OnvifCredentials;
}>();

const capabilities = ref<{
  recording: boolean;
  replay: boolean;
  search: boolean;
}>();
const searchWindow = ref<DeviceArchiveWindow>();
const archives = ref<DeviceArchive[]>();
const jobs = ref<DeviceRecordingJob[]>();
const preview = ref<OnvifPreview & { device: string; token: string }>();
const pending = ref('');
const error = ref('');
const status = ref('');
const from = ref(localTime(new Date(Date.now() - 3_600_000)));
const to = ref(localTime(new Date()));
const format = ref('httpFlv');
const access = useAccessStore();
const { apiURL } = useAppConfig(import.meta.env, import.meta.env.PROD);
const previewUrls = computed(
  () => preview.value && buildMediaPreviewUrls(apiURL || '', preview.value),
);
const previewHeaders = computed(() =>
  access.accessToken
    ? { Authorization: `Bearer ${access.accessToken}` }
    : undefined,
);
let epoch = 0;
let timer: ReturnType<typeof setTimeout> | undefined;

function localTime(date: Date) {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000)
    .toISOString()
    .slice(0, 16);
}

function displayTime(value: string) {
  return new Date(value).toLocaleString();
}

async function stop(hideImmediately = false) {
  const instance = preview.value;
  if (!instance) return;
  const requestEpoch = epoch;
  if (hideImmediately) preview.value = undefined;
  try {
    await stopDeviceArchive(instance.device, instance.stream);
    if (instance === preview.value) preview.value = undefined;
    if (timer && !preview.value) clearTimeout(timer);
  } catch {
    if (requestEpoch === epoch && !hideImmediately)
      error.value = '未能确认媒体代理已停止，请重试。';
  }
}

function reset() {
  epoch++;
  void stop(true);
  pending.value = '';
  capabilities.value = undefined;
  searchWindow.value = undefined;
  archives.value = undefined;
  jobs.value = undefined;
  error.value = '';
  status.value = '';
}

watch(
  () => [
    props.active,
    props.cameraId,
    props.credentials.username,
    props.credentials.password,
    props.canOperate,
  ],
  reset,
);
onBeforeUnmount(reset);

async function request(
  kind: 'job' | 'jobs' | 'play' | 'probe' | 'search',
  token = '',
  mode?: 'Active' | 'Idle',
) {
  if (!props.active || !props.canOperate || pending.value) return;
  const requestEpoch = epoch;
  const device = props.cameraId;
  const credentials = { ...props.credentials };
  pending.value = kind;
  error.value = '';
  status.value = '';
  try {
    if (kind === 'probe') {
      const result = await deviceRecordingCapabilities(device, credentials);
      if (requestEpoch === epoch) capabilities.value = result;
    } else if (kind === 'search') {
      const fromDate = new Date(from.value);
      const toDate = new Date(to.value);
      if (
        !Number.isFinite(+fromDate) ||
        !Number.isFinite(+toDate) ||
        +fromDate >= +toDate ||
        +toDate - +fromDate > 31 * 86_400_000
      ) {
        error.value = '请选择有效的时间段，最长 31 天。';
        return;
      }
      await stop(true);
      const window = { from: fromDate.toISOString(), to: toDate.toISOString() };
      archives.value = undefined;
      searchWindow.value = undefined;
      const result = await searchDeviceArchives(device, credentials, window);
      if (requestEpoch === epoch) {
        searchWindow.value = window;
        archives.value = result;
      }
    } else if (kind === 'play' && searchWindow.value) {
      const window = searchWindow.value;
      await stop(true);
      const result = await playDeviceArchive(
        device,
        credentials,
        window,
        token,
      );
      if (requestEpoch !== epoch) {
        void stopDeviceArchive(device, result.stream).catch(() => {});
        return;
      }
      preview.value = { ...result, device, token };
      timer = setTimeout(
        () => {
          void stop(true);
          status.value = '本次录像回放已到期，可重新打开。';
        },
        Math.max(0, result.expiresAt - Date.now()),
      );
    } else if (kind === 'jobs') {
      const result = await deviceRecordingJobs(device, credentials);
      if (requestEpoch === epoch) jobs.value = result;
    } else if (kind === 'job' && mode) {
      const result = await setDeviceRecordingJobMode(
        device,
        credentials,
        token,
        mode,
      );
      if (requestEpoch === epoch) {
        status.value = `设备报告录像任务状态：${result.state}。`;
        jobs.value = jobs.value?.map((job) =>
          job.token === token ? { ...job, mode } : job,
        );
      }
    }
  } catch {
    if (requestEpoch === epoch)
      error.value = {
        job: '无法确认设备已改变录像任务，刷新任务后再试。',
        jobs: '无法读取设备的录像任务。部分设备仅支持查询或回放。',
        play: '未能播放这段设备录像，请检查设备和媒体节点。',
        probe: '读取设备录像能力失败，请检查凭据和设备连通性。',
        search: '设备录像查询失败，请检查设备是否支持录像检索。',
      }[kind];
  } finally {
    if (requestEpoch === epoch) pending.value = '';
  }
}
</script>

<template>
  <section
    v-if="active && canOperate"
    class="space-y-3 rounded-lg border p-4"
    aria-label="设备录像"
  >
    <header class="flex flex-wrap items-center justify-between gap-2">
      <div>
        <h3 class="text-base font-semibold">设备录像</h3>
        <p class="text-muted-foreground text-sm">
          直接查询摄像头归档，与平台云端录像分开。
        </p>
      </div>
      <Button
        :disabled="!!pending"
        :loading="pending === 'probe'"
        @click="request('probe')"
      >
        检查设备能力
      </Button>
    </header>
    <Alert v-if="error" type="warning" show-icon :message="error" />
    <Alert v-if="status" type="info" show-icon :message="status" />
    <Alert
      v-if="capabilities && (!capabilities.search || !capabilities.replay)"
      type="info"
      show-icon
      :message="`设备声明：${capabilities.search ? '支持' : '不支持'}时间段查询，${capabilities.replay ? '支持' : '不支持'}回放。`"
    />
    <template v-if="capabilities?.search">
      <div class="flex flex-wrap items-end gap-3">
        <label class="grid gap-1 text-sm">
          开始时间（本地）
          <input
            v-model="from"
            type="datetime-local"
            class="bg-background rounded border px-2 py-1"
            :disabled="!!pending"
          />
        </label>
        <label class="grid gap-1 text-sm">
          结束时间（本地）
          <input
            v-model="to"
            type="datetime-local"
            class="bg-background rounded border px-2 py-1"
            :disabled="!!pending"
          />
        </label>
        <Button
          type="primary"
          :disabled="!!pending"
          :loading="pending === 'search'"
          @click="request('search')"
        >
          查询录像
        </Button>
      </div>
      <p class="text-muted-foreground text-sm">
        查询返回与所选时段重叠的归档；回放打开整个归档，不按查询区间裁剪。
      </p>
      <Empty v-if="archives?.length === 0" description="此时段没有设备录像" />
      <div
        v-for="clip in archives"
        :key="clip.token"
        class="flex flex-wrap items-center justify-between gap-2 rounded border px-3 py-2"
      >
        <div class="min-w-0 break-words">
          <div class="font-medium">{{ clip.content || '录像归档' }}</div>
          <div class="text-muted-foreground text-sm">
            {{ displayTime(clip.earliest) }} 至 {{ displayTime(clip.latest) }}
          </div>
        </div>
        <Button
          :disabled="!!pending || !capabilities.replay"
          :type="preview?.token === clip.token ? 'primary' : 'default'"
          @click="request('play', clip.token)"
        >
          {{ preview?.token === clip.token ? '正在回放' : '打开归档' }}
        </Button>
      </div>
    </template>
    <div v-if="preview && previewUrls" class="space-y-2">
      <Space>
        <Select
          v-model:value="format"
          :options="[
            { label: 'HTTP-FLV', value: 'httpFlv' },
            { label: 'WebRTC', value: 'webrtc' },
          ]"
        />
        <Button @click="stop()">停止回放</Button>
      </Space>
      <MediaPlayer
        :key="preview.stream"
        :preview-headers="previewHeaders"
        :preview-urls="previewUrls"
        :current-format="format"
        autoplay
      />
    </div>
    <div v-if="capabilities?.recording" class="space-y-2 border-t pt-3">
      <Button
        :disabled="!!pending"
        :loading="pending === 'jobs'"
        @click="request('jobs')"
      >
        读取设备录像任务
      </Button>
      <Empty v-if="jobs?.length === 0" description="设备没有已配置的录像任务" />
      <div
        v-for="job in jobs"
        :key="job.token"
        class="flex flex-wrap items-center justify-between gap-2 rounded border px-3 py-2"
      >
        <div class="break-words text-sm">
          {{ job.token }} · {{ job.mode === 'Active' ? '已启用' : '未启用' }}
        </div>
        <Button
          :disabled="!!pending"
          @click="
            request('job', job.token, job.mode === 'Active' ? 'Idle' : 'Active')
          "
        >
          {{ job.mode === 'Active' ? '停止录像任务' : '启动录像任务' }}
        </Button>
      </div>
    </div>
  </section>
</template>
