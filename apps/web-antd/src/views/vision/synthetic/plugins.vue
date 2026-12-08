<script setup lang="ts">
import type { VisionState } from './workspace';

import { onBeforeUnmount, onMounted, ref } from 'vue';

import { Page } from '@vben/common-ui';

import { Alert, Button, Card, Descriptions, Empty, Space, Switch, Tag } from 'ant-design-vue';

import PythonPluginRegistry from './PythonPluginRegistry.vue';
import { search, time } from './workspace';

const state = ref<VisionState>();
const busy = ref(false);
const disconnected = ref(false);
let timer: ReturnType<typeof setInterval>;

async function refresh() {
  if (busy.value) return;
  try {
    state.value = await search.status();
    disconnected.value = false;
  } catch {
    disconnected.value = true;
  }
}
async function change(enabled: boolean | number | string) {
  busy.value = true;
  try {
    await search.toggle(enabled === true);
  } finally {
    busy.value = false;
    await refresh();
  }
}
onMounted(() => {
  void refresh();
  timer = setInterval(() => void refresh(), 2500);
});
onBeforeUnmount(() => clearInterval(timer));
</script>

<template>
  <Page title="插件管理" description="管理 Python 插件版本与固定演练插件">
    <Space direction="vertical" size="middle" style="width: 100%">
      <PythonPluginRegistry />
      <Alert v-if="disconnected" type="error" message="插件服务连接失败" show-icon />
      <Card title="合成角色检测 · YOLO">
        <template #extra>
          <Switch aria-label="启用分析插件" :checked="state?.enabled" :loading="busy"
            :disabled="!state?.ready || disconnected" @change="change" />
        </template>
        <Descriptions :column="{ xs: 1, sm: 2, lg: 3 }" bordered size="small">
          <Descriptions.Item label="运行状态"><Tag :color="state?.enabled ? 'success' : 'default'">{{ state?.enabled ? '已启用' : '未启用' }}</Tag></Descriptions.Item>
          <Descriptions.Item label="模型版本">{{ state?.version ?? '—' }}</Descriptions.Item>
          <Descriptions.Item label="文件存储"><Tag color="blue">{{ state?.storage ?? '—' }}</Tag></Descriptions.Item>
          <Descriptions.Item label="原生抓拍">ZLMediaKit getSnap</Descriptions.Item>
          <Descriptions.Item label="录制归档">{{ state?.archiveCount ?? 0 }} 段</Descriptions.Item>
          <Descriptions.Item label="保留时间">{{ state ? state.retention / 60 : '—' }} 分钟</Descriptions.Item>
        </Descriptions>
        <Alert style="margin-top: 16px" type="info" show-icon
          message="只处理三路内置 FFmpeg 合成流。启用后开始归档；存储通过部署配置切换，切换不自动迁移旧文件。" />
      </Card>
      <Card title="机位状态">
        <Space wrap>
          <Tag v-for="camera in state?.cameras" :key="camera.id" :color="camera.online ? 'green' : 'default'">
            {{ camera.name }} · {{ camera.unknown ? '状态未知' : camera.online ? '在线' : '离线' }}
          </Tag>
        </Space>
      </Card>
      <Card title="运行日志">
        <template #extra><Button @click="refresh">刷新</Button></template>
        <Empty v-if="!state?.events.length" description="暂无事件" />
        <div v-for="(event, index) in state.events" v-else :key="index" class="log-row">
          <time>{{ time(event.at) }}</time><span>{{ event.summary }}</span>
        </div>
      </Card>
    </Space>
  </Page>
</template>

<style scoped>
.log-row { display:flex; flex-wrap:wrap; gap:8px 20px; padding:9px 0; border-bottom:1px solid hsl(var(--border)); }
.log-row time { opacity:.65; font-variant-numeric:tabular-nums; }
</style>
