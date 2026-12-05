<script lang="ts" setup>
import { ref, watch } from 'vue';

import { Alert, Button, InputNumber, Space } from 'ant-design-vue';

import { requestClient } from '#/api/request';

const props = defineProps<{ cameraId: string }>();
const endpoint = '/api/v1/synthetic-vision/tasks';
const available = ref<null | boolean>(null);
const busy = ref(false);
const taskId = ref('');
const error = ref('');
const interval = ref<number>(5);
const duration = ref<number>(60);
let pending: undefined | { body: Record<string, unknown>; key: string; signature: string };

watch(() => props.cameraId, async (id, _, onCleanup) => {
  let current = true;
  onCleanup(() => { current = false; });
  available.value = null;
  taskId.value = '';
  error.value = '';
  busy.value = false;
  pending = undefined;
  if (!id) return;
  try {
    const state = await requestClient.get<{ enabled: boolean }>(`${endpoint}/onvif-person/state`, {
      suppressGlobalError: true,
    });
    if (current) available.value = state.enabled;
  } catch {
    if (current) available.value = false;
  }
}, { immediate: true });

async function start(continuous: boolean) {
  if (!available.value || busy.value) return;
  const id = props.cameraId;
  const seconds = interval.value;
  const total = duration.value;
  if (continuous && (!Number.isInteger(seconds) || seconds < 5 || seconds > 300
    || !Number.isInteger(total) || total < seconds || total > 28_800)) {
    error.value = '采样间隔须为 5–300 秒，持续时间须在一个间隔到 8 小时之间。';
    return;
  }
  const body: Record<string, unknown> = {
    detector: 'PERSON',
    onvifDeviceId: id,
    template: continuous ? 'CONTINUOUS_LIVE' : 'SINGLE_LIVE',
  };
  if (continuous) Object.assign(body, { durationSeconds: total, periodSeconds: seconds });
  const signature = JSON.stringify(body);
  error.value = '';
  busy.value = true;
  try {
    if (!pending || pending.signature !== signature) {
      if (continuous) body.scheduledStart = new Date(Date.now() + 3000).toISOString();
      pending = { body, key: crypto.randomUUID(), signature };
    }
    const job = await requestClient.post<{ id: string }>(endpoint, pending.body, {
      headers: { 'Idempotency-Key': pending.key },
      suppressGlobalError: true,
    });
    if (id === props.cameraId) {
      taskId.value = job.id;
      pending = undefined;
    }
  } catch {
    if (id === props.cameraId) error.value = '未能创建人形检测任务，请检查设备接入和分析服务后重试。';
  } finally {
    if (id === props.cameraId) busy.value = false;
  }
}
</script>

<template>
  <section aria-label="ONVIF 人形检测" class="space-y-3 rounded-lg border border-border p-4">
    <div>
      <h3 class="font-medium">人形检测</h3>
      <p class="mt-1 text-sm text-muted-foreground">分析当前设备的画面。只检测是否出现人，不识别身份。</p>
    </div>
    <p v-if="available === null" class="text-sm text-muted-foreground">正在读取能力…</p>
    <Alert v-else-if="!available" message="此站点未启用 ONVIF 人形检测，或当前账号不可使用。" type="info" show-icon />
    <template v-else>
      <Space wrap>
        <Button :disabled="busy" @click="start(false)">抓图检测一次</Button>
        <label class="inline-flex items-center gap-2">
          间隔（秒）
          <InputNumber v-model:value="interval" :disabled="busy" :min="5" :max="300" />
        </label>
        <label class="inline-flex items-center gap-2">
          持续（秒）
          <InputNumber v-model:value="duration" :disabled="busy" :min="5" :max="28800" />
        </label>
        <Button :disabled="busy" @click="start(true)">开始持续检测</Button>
      </Space>
      <Alert v-if="error" :message="error" type="error" show-icon />
      <div v-if="taskId" class="flex flex-wrap items-center gap-2 text-sm">
        <span>任务已提交。</span>
        <RouterLink :to="{ path: '/synthetic-vision/tasks', query: { task: taskId } }" class="text-primary underline">
          查看进度和检测证据
        </RouterLink>
      </div>
    </template>
  </section>
</template>
