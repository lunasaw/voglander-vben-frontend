<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { Alert, Button, Space, Tag } from 'ant-design-vue';
import { useRouter } from 'vue-router';
import { requestClient } from '#/api/request';

type LabState = { available: boolean; enabled: boolean };
const path = '/business-settings/protocol-lab';
const router = useRouter();
const state = ref<LabState>();
const busy = ref(false);
const failure = ref('');
const feedback = ref('');

async function read() {
  busy.value = true;
  failure.value = '';
  feedback.value = '';
  try {
    state.value = await requestClient.get<LabState>(path, { suppressGlobalError: true });
  } catch {
    state.value = undefined;
    failure.value = '无法读取协议验证台状态。请确认站点管理员权限与验证台部署。';
  } finally {
    busy.value = false;
  }
}

async function toggle() {
  if (!state.value?.available || busy.value) return;
  busy.value = true;
  feedback.value = '';
  failure.value = '';
  try {
    state.value = await requestClient.put<LabState>(path, { enabled: !state.value.enabled }, { suppressGlobalError: true });
    feedback.value = state.value.enabled ? '协议验证台已开启' : '协议验证台已关闭';
  } catch {
    failure.value = '操作未确认。重新读取状态后再重试。';
  } finally {
    busy.value = false;
  }
}

onMounted(read);
</script>

<template>
  <section aria-labelledby="protocol-lab-title" class="min-w-0 border-t pt-3">
    <header class="mb-2 flex flex-wrap items-center justify-between gap-2">
      <h3 id="protocol-lab-title" class="text-sm font-semibold">GB28181 协议验证台</h3>
      <Tag v-if="state?.available" :color="state.enabled ? 'green' : 'default'">{{ state.enabled ? '已开启' : '已关闭' }}</Tag>
      <Tag v-else-if="state">运行依赖未部署</Tag>
    </header>
    <p class="mb-4 text-sm text-muted-foreground">仅站点管理员可用。单站 Compose 的验证台使用独立的模拟服务，不会把演练设备、录像或告警写进真实业务。</p>
    <Alert v-if="failure" :message="failure" type="warning" show-icon class="mb-4" />
    <Space wrap>
      <Button v-if="state?.available" type="primary" :loading="busy" @click="toggle">{{ state.enabled ? '关闭协议验证台' : '开启协议验证台' }}</Button>
      <Button v-if="state?.enabled" @click="router.push('/protocol-lab/gb28181')">打开协议验证台</Button>
      <Button :disabled="busy" @click="read">重新读取</Button>
    </Space>
    <p v-if="feedback" class="mt-3 text-sm" role="status">{{ feedback }}</p>
  </section>
</template>
