<script setup lang="ts">
import type { OnvifCredentials } from '#/api/media/onvif';
import type {
  OnvifEventOperation,
  OnvifEventState,
} from '#/api/media/OnvifEvent';

import { computed, onBeforeUnmount, ref, watch } from 'vue';

import { Alert, Button, Card, Empty, Space, Tag, Typography } from 'ant-design-vue';

import { loadOnvifEvents, operateOnvifEvents } from '#/api/media/OnvifEvent';

const props = defineProps<{
  canOperate: boolean;
  credentials: OnvifCredentials;
  deviceId: string;
}>();

const statusLabels = {
  ACTIVE: '订阅有效',
  CLOSED: '已退订',
  EXPIRED: '已到期',
  IDLE: '未订阅',
  UNSUPPORTED: '设备未声明事件服务',
};
const actions: { key: OnvifEventOperation; label: string }[] = [
  { key: 'subscribe', label: '订阅' },
  { key: 'pull', label: '接收事件' },
  { key: 'renew', label: '续订' },
  { key: 'unsubscribe', label: '退订' },
];

const state = ref<OnvifEventState>();
const busy = ref('');
const problem = ref('');
const auto = ref(false);
const active = computed(() => state.value?.status === 'ACTIVE');
let generation = 0;
let tick: ReturnType<typeof setTimeout> | undefined;

function stopPolling() {
  auto.value = false;
  clearTimeout(tick);
}

function schedule() {
  clearTimeout(tick);
  if (auto.value && active.value && props.canOperate) {
    tick = setTimeout(() => void run('pull'), 5000);
  } else {
    stopPolling();
  }
}

function togglePolling() {
  if (auto.value) {
    stopPolling();
  } else if (props.canOperate && active.value) {
    auto.value = true;
    schedule();
  }
}

function date(ms: number) {
  return new Date(ms).toLocaleString();
}

async function run(operation?: OnvifEventOperation) {
  if (!props.deviceId || busy.value || (operation && !props.canOperate)) {
    return;
  }
  if (operation === 'unsubscribe') stopPolling();
  const runId = ++generation;
  const id = props.deviceId;
  busy.value = operation || 'status';
  problem.value = '';
  try {
    const result = operation
      ? await operateOnvifEvents(id, operation, { ...props.credentials })
      : await loadOnvifEvents(id);
    if (runId === generation) state.value = result;
  } catch {
    if (runId !== generation) return;
    problem.value = '此次操作未获确认。可刷新订阅状态；如果设备已离线，请检查连接后重试。';
    stopPolling();
    // The operation can fail because the lease expired between browser polls.
    try {
      const current = await loadOnvifEvents(id);
      if (runId === generation) state.value = current;
    } catch {
      // Preserve the last confirmed state; do not infer the outcome of a failed operation.
    }
  } finally {
    if (runId === generation) {
      busy.value = '';
      schedule();
    }
  }
}

watch(
  () => props.deviceId,
  () => {
    stopPolling();
    generation++;
    state.value = undefined;
    busy.value = '';
    problem.value = '';
    void run();
  },
  { immediate: true },
);
watch(() => props.canOperate, (value) => {
  if (!value) stopPolling();
});
onBeforeUnmount(() => {
  generation++;
  stopPolling();
});
</script>

<template>
  <Card title="ONVIF 设备事件">
    <template #extra>
      <Tag v-if="state" :color="active ? 'green' : undefined">
        {{ statusLabels[state.status] }}
      </Tag>
    </template>
    <Space direction="vertical" class="w-full" :size="12">
      <Typography.Text type="secondary">
        事件由设备通过 PullPoint 返回，与平台的人形检测任务分开。此处仅显示当前会话最近 30 条。
      </Typography.Text>
      <Space wrap>
        <Button :disabled="Boolean(busy)" :loading="busy === 'status'" @click="run()">
          刷新状态
        </Button>
        <template v-if="canOperate">
          <Button
            v-for="{ key, label } in actions"
            :key="key"
            :disabled="Boolean(busy) || (key === 'subscribe' ? active : !active)"
            :loading="busy === key"
            :type="key === 'subscribe' ? 'primary' : 'default'"
            @click="run(key)"
          >
            {{ label }}
          </Button>
          <Button :disabled="!active" @click="togglePolling">
            {{ auto ? '暂停自动接收' : '每 5 秒自动接收' }}
          </Button>
        </template>
      </Space>
      <Alert v-if="problem" show-icon type="warning" :message="problem" />
      <div v-if="active && state?.expiresAt">
        到期时间：{{ date(state.expiresAt) }}
      </div>
      <div v-if="state?.lastPulledAt">
        上次确认接收：{{ date(state.lastPulledAt) }}
      </div>
      <ul v-if="state?.notices.length" aria-label="最近设备事件" class="m-0 list-none space-y-2 p-0">
        <li v-for="notice in state.notices" :key="notice.sequence" class="rounded border border-border p-3">
          <div class="break-all font-medium">{{ notice.topic || '未命名事件' }}</div>
          <Typography.Text type="secondary">
            设备时间 {{ notice.sourceUtc || '未提供' }} · 接收时间 {{ date(notice.receivedAt) }}
          </Typography.Text>
          <dl class="mb-0 mt-2 grid gap-1">
            <div v-for="(value, name) in notice.data" :key="name" class="break-all">
              <dt class="inline font-medium">{{ name }}：</dt>
              <dd class="inline">{{ value }}</dd>
            </div>
          </dl>
        </li>
      </ul>
      <Empty v-else description="尚未收到设备事件" />
    </Space>
  </Card>
</template>
