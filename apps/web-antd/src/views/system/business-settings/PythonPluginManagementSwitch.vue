<script setup lang="ts">
import { onMounted, ref } from 'vue';

import { Alert, Button, Space, Tag } from 'ant-design-vue';

import { ApiRequestError, requestWithErrorMeta } from '#/api/request';

const key = 'pythonPluginManagementEnabled';
const path = '/business-settings/runtime';

interface Setting {
  key: string;
  type: string;
  value: boolean;
  version: number;
}

const state = ref<Setting>();
const busy = ref(false);
const error = ref('');
const feedback = ref('');

function explainFailure(reason: unknown, operation: 'read' | 'save') {
  const status =
    reason instanceof ApiRequestError ? reason.meta.httpStatus : undefined;
  if (status === 401 || status === 403)
    return '仅站点管理员可设置 Python 插件管理。';
  if (operation === 'read') return '无法读取插件管理状态，请重试。';
  return status === 409
    ? '状态已变化，请重新读取后操作。'
    : '未能确认是否保存，请重新读取。';
}

async function readValue() {
  const result = await requestWithErrorMeta<{ items: Setting[] }>(path, {
    method: 'GET',
  });
  return Array.isArray(result?.items)
    ? result.items.find(
        (item) =>
          item.key === key &&
          item.type === 'BOOLEAN' &&
          typeof item.value === 'boolean' &&
          Number.isSafeInteger(item.version) &&
          item.version >= 0,
      )
    : undefined;
}

async function read() {
  if (busy.value) return;
  busy.value = true;
  state.value = undefined;
  error.value = '';
  feedback.value = '';
  try {
    state.value = await readValue();
    if (!state.value) error.value = '当前版本尚不支持网页开关。';
  } catch (error_) {
    error.value = explainFailure(error_, 'read');
  } finally {
    busy.value = false;
  }
}

async function toggle() {
  const previous = state.value;
  if (busy.value || !previous) return;
  const value = !previous.value;
  busy.value = true;
  error.value = '';
  feedback.value = '';
  try {
    await requestWithErrorMeta<Setting>(`${path}/${key}`, {
      method: 'PUT',
      data: { value, expectedVersion: previous.version },
    });
    const confirmed = await readValue();
    if (confirmed?.value !== value)
      throw new Error('Unexpected setting readback');
    state.value = confirmed;
    feedback.value = value ? 'Python 插件管理已开启' : 'Python 插件管理已关闭';
  } catch (error_) {
    state.value = undefined;
    error.value = explainFailure(error_, 'save');
  } finally {
    busy.value = false;
  }
}

onMounted(read);
</script>

<template>
  <section
    aria-labelledby="python-plugin-management-title"
    class="min-w-0 border-t pt-3"
  >
    <header class="mb-2 flex flex-wrap items-center justify-between gap-2">
      <h3 id="python-plugin-management-title" class="text-sm font-semibold">
        Python 插件管理
      </h3>
      <Tag v-if="state" :color="state.value ? 'green' : 'default'">
        {{ state.value ? '已开启' : '已关闭' }}
      </Tag>
    </header>
    <p class="mb-4 text-sm text-muted-foreground">
      仅控制插件版本管理，不启动 Python 运行服务。
    </p>
    <Alert
      v-if="error"
      :message="error"
      type="warning"
      show-icon
      class="mb-4"
    />
    <Space wrap>
      <Button
        v-if="state"
        data-testid="python-plugin-management-toggle"
        type="primary"
        :disabled="busy"
        @click="toggle"
      >
        {{ state.value ? '关闭插件管理' : '开启插件管理' }}
      </Button>
      <Button :disabled="busy" @click="read">重新读取</Button>
    </Space>
    <p v-if="feedback" role="status" class="mt-3 text-sm">{{ feedback }}</p>
  </section>
</template>
