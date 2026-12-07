<script setup lang="ts">
import type { SampleWorkspace } from './model';

import { onMounted, ref } from 'vue';

import { Alert, Button, Card, Empty, Skeleton, Tag } from 'ant-design-vue';

import { requestClient } from '#/api/request';

import { groupSamples } from './model';

defineOptions({ name: 'StartupSamples' });

const groups = ref<ReturnType<typeof groupSamples>>([]);
const state = ref<'error' | 'loading' | 'ready'>('loading');

async function load() {
  state.value = 'loading';
  try {
    const samples = await requestClient.get<SampleWorkspace>(
      '/business-settings/startup-samples',
      { suppressGlobalError: true },
    );
    groups.value = groupSamples(samples).filter(({ items }) => items.length > 0);
    state.value = 'ready';
  } catch {
    groups.value = [];
    state.value = 'error';
  }
}

onMounted(load);
</script>

<template>
  <main class="mx-auto max-w-7xl space-y-4 p-4 md:p-6">
    <header>
      <h1 class="mb-1 text-2xl font-semibold">启动示例</h1>
      <p class="text-sm opacity-75">上手前，先看设备、录像、事件和采集记录是什么样。</p>
    </header>
    <Alert
      message="这些是随安装包提供的只读合成示例，不会出现在真实设备、告警、统计或任务中。"
      show-icon
      type="info"
    />
    <Skeleton v-if="state === 'loading'" active />
    <div v-else-if="state === 'error'" class="space-y-3">
      <Alert message="无法读取示例，请确认已登录管理员账号。" show-icon type="error" />
      <Button @click="load">重新读取</Button>
    </div>
    <Empty v-else-if="groups.length === 0" description="暂无示例" />
    <div v-else class="grid gap-4 lg:grid-cols-2">
      <Card v-for="group in groups" :key="group.key" :title="group.title">
        <ul class="space-y-4">
          <li v-for="row in group.items" :key="row.id" class="border-b border-border pb-3 last:border-0 last:pb-0">
            <div class="mb-1 flex flex-wrap items-center gap-2">
              <span class="font-medium">{{ row.title }}</span>
              <Tag color="blue">示例</Tag>
            </div>
            <p class="mb-1 break-words text-sm">{{ row.type }} · {{ row.exampleValue }}</p>
            <p class="break-words text-sm opacity-75">{{ row.note }}</p>
          </li>
        </ul>
      </Card>
    </div>
  </main>
</template>
