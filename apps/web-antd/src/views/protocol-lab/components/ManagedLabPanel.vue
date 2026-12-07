<script setup lang="ts">
import { ref } from 'vue';
import { Alert, Card, Space } from 'ant-design-vue';
import type { ProtocolLabApi } from '#/api/protocol-lab';
import { requestClient } from '#/api/request';

const { config } = defineProps<{ config: ProtocolLabApi.LabConfig }>();
const busy = ref('');
const message = ref('');
const error = ref('');

const commands = [
  { path: 'register', label: '注册内置设备', body: { expires: 1800 } },
  { path: 'catalog/push', label: '上报模拟目录', body: { channelCount: 3, catalogName: '内置模拟通道' } },
  { path: 'keepalive', label: '发送心跳', body: {} },
  { path: 'unregister', label: '注销设备', body: {} },
] as const;

async function perform(command: typeof commands[number]) {
  if (busy.value) return;
  busy.value = command.path;
  message.value = '';
  error.value = '';
  try {
    await requestClient.post('/api/v1/lab/client/' + command.path, command.body, { suppressGlobalError: true });
    message.value = command.label + '：请求已提交。';
  } catch {
    error.value = command.label + '失败，请检查业务设置和内置验证台状态。';
  } finally {
    busy.value = '';
  }
}
</script>

<template>
  <Card title="内置 GB28181 协议验证台">
    <Alert show-icon type="info" message="独立验证环境，不改变正式设备或告警。"
      description="内置设备只连接回环地址。提交 SIP 请求不是收到对端响应，不能作为协议验收通过。" class="mb-4" />
    <p>模拟设备 {{ config.clientId }} · {{ config.serverIp }}:{{ config.serverPort }}</p>
    <Space wrap class="mt-3">
      <button v-for="command in commands" :key="command.path" type="button" :disabled="Boolean(busy)"
        class="rounded-md border border-border px-3 py-2 disabled:opacity-50" @click="perform(command)">
        {{ busy === command.path ? '正在执行…' : command.label }}
      </button>
    </Space>
    <p v-if="message" role="status" class="mt-3">{{ message }}</p>
    <Alert v-if="error" show-icon type="error" :message="error" class="mt-3" />
  </Card>
</template>
