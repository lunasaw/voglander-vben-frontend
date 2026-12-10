<script setup lang="ts">
import type { OnvifNetworkSettings } from '#/api/system/onvif-network';

import { computed, onMounted, ref } from 'vue';

import { Alert, Button, Skeleton, Tag } from 'ant-design-vue';

import {
  getOnvifNetworkSettings,
  onvifSettingsErrorStatus,
  saveOnvifNetworkSettings,
} from '#/api/system/onvif-network';

const settings = ref<OnvifNetworkSettings>();
const subnetDraft = ref('');
const discoveryDraft = ref(false);
const loading = ref(false);
const saving = ref(false);
const conflict = ref(false);
const error = ref('');
const feedback = ref('');
const subnets = computed(() =>
  subnetDraft.value.split(/[,，\r\n]/).map((entry) => entry.trim()).filter(Boolean),
);
const dirty = computed(() => settings.value && (
  discoveryDraft.value !== settings.value.discoveryEnabled ||
  JSON.stringify(subnets.value) !== JSON.stringify(settings.value.allowedSubnets)
));
const busy = computed(() => loading.value || saving.value);

function apply(value: OnvifNetworkSettings) {
  settings.value = value;
  subnetDraft.value = value.allowedSubnets.join('\n');
  discoveryDraft.value = value.discoveryEnabled;
  conflict.value = false;
}

function explain(status: number | undefined, isSave: boolean) {
  switch (status) {
    case 400: {
      return '网段格式不正确，或超出部署允许范围。请检查后再保存。';
    }
    case 401:
    case 403: {
      return '仅站点管理员可读取和修改 ONVIF 网络配置。';
    }
    case 404: {
      return '当前后端未提供 ONVIF 网络设置，请确认前后端版本匹配。';
    }
    case 409: {
      return '设置已被其他管理员更新。本次输入仍在，可先复制，再重新读取最新配置。';
    }
    case 503: {
      return '配置存储暂不可用。请稍后重试。';
    }
    default: {
      return isSave
        ? '未能确认保存结果，输入已保留。可重新读取确认后再试。'
        : '读取 ONVIF 网络配置失败，请重试。';
    }
  }
}

async function load() {
  if (busy.value) return;
  loading.value = true;
  error.value = '';
  feedback.value = '';
  try {
    apply(await getOnvifNetworkSettings());
  } catch (reason) {
    error.value = explain(onvifSettingsErrorStatus(reason), false);
  } finally {
    loading.value = false;
  }
}

async function save() {
  if (!settings.value || !dirty.value || busy.value || conflict.value) return;
  feedback.value = '';
  error.value = '';
  if (discoveryDraft.value && subnets.value.length === 0) {
    error.value = '启用自动发现前，请至少填写一个允许网段。';
    return;
  }
  if (subnets.value.length > 32 || new Set(subnets.value).size !== subnets.value.length) {
    error.value = '最多填写 32 个允许网段，不能重复。';
    return;
  }
  saving.value = true;
  try {
    apply(await saveOnvifNetworkSettings({
      allowedSubnets: subnets.value,
      discoveryEnabled: discoveryDraft.value,
      expectedVersion: settings.value.version,
    }));
    feedback.value = 'ONVIF 网络配置已保存。';
  } catch (reason) {
    const status = onvifSettingsErrorStatus(reason);
    conflict.value = status === 409;
    error.value = explain(status, true);
  } finally {
    saving.value = false;
  }
}

onMounted(load);
</script>

<template>
  <section aria-labelledby="onvif-network-title" class="min-w-0 border-t pt-3">
    <header class="mb-2 flex flex-wrap items-center justify-between gap-2">
      <h3 id="onvif-network-title" class="text-sm font-semibold">
        允许网段与自动发现
      </h3>
      <Tag v-if="settings">
        {{ settings.usingDeploymentDefaults ? '部署默认值' : '业务设置已保存' }}
      </Tag>
    </header>
    <p class="mb-3 text-sm text-muted-foreground">
      只有允许网段内的 ONVIF 设备可被发现、添加或取流。此处只保存设置，不会运行发现。
    </p>
    <Alert
      v-if="error"
      :message="error"
      :type="conflict ? 'warning' : 'error'"
      class="mb-3"
      show-icon
    />
    <Skeleton v-if="loading && !settings" active :paragraph="{ rows: 1 }" />
    <form v-else-if="settings" @submit.prevent="save">
      <div class="onvif-row">
        <label for="onvif-subnets" class="font-medium">允许网段</label>
        <div class="min-w-0">
          <textarea
            id="onvif-subnets"
            v-model="subnetDraft"
            aria-describedby="onvif-subnet-hint"
            :disabled="busy"
            autocomplete="off"
            class="onvif-input"
            placeholder="192.168.1.0/24"
            rows="3"
            spellcheck="false"
          ></textarea>
          <p id="onvif-subnet-hint" class="mt-1 text-xs text-muted-foreground">
            每行一个私有 IPv4 CIDR（/24 至 /32，最多 32 个），也可用逗号分隔。
            <template v-if="settings.limitToDeploymentSubnets">
              只能在部署预设的范围内缩小。
            </template>
            <template v-else>
              仅添加实际管理设备的最小网段。
            </template>
          </p>
        </div>
      </div>
      <div class="onvif-row border-t">
        <label for="onvif-discovery" class="font-medium">自动发现</label>
        <div class="flex items-center gap-2">
          <input
            id="onvif-discovery"
            v-model="discoveryDraft"
            :disabled="busy"
            class="onvif-switch"
            role="switch"
            type="checkbox"
          />
          <span class="text-xs text-muted-foreground">
            {{ discoveryDraft ? '开启' : '关闭' }}
          </span>
        </div>
      </div>
      <footer class="flex flex-wrap items-center justify-end gap-2 py-2">
        <p v-if="feedback" class="mr-auto text-xs text-muted-foreground" role="status">
          {{ feedback }}
        </p>
        <Button
          data-testid="onvif-reload"
          :disabled="busy"
          html-type="button"
          @click="load"
        >
          {{ dirty ? '舍弃输入并重新读取' : '重新读取' }}
        </Button>
        <Button
          :disabled="busy || conflict || !dirty"
          :loading="saving"
          html-type="submit"
          type="primary"
        >
          保存
        </Button>
      </footer>
    </form>
    <Button v-else html-type="button" @click="load">重新读取</Button>
  </section>
</template>

<style scoped>
.onvif-row {
  display: grid;
  grid-template-columns: minmax(140px, 200px) minmax(0, 1fr);
  align-items: start;
  gap: 7px 13px;
  padding-block: 11px;
}
.onvif-input {
  width: 100%;
  border: 1px solid hsl(var(--border));
  border-radius: 6px;
  padding: 6px 9px;
  background: hsl(var(--background));
  color: hsl(var(--foreground));
}
.onvif-switch {
  width: 2rem;
  height: 1.125rem;
  cursor: pointer;
  appearance: none;
  border-radius: 1rem;
  background: hsl(var(--muted-foreground));
  padding: 2px;
}
.onvif-switch::before {
  display: block;
  width: 0.875rem;
  height: 0.875rem;
  content: '';
  border-radius: 50%;
  background: hsl(var(--background));
}
.onvif-switch:checked {
  background: hsl(var(--primary));
}
.onvif-switch:checked::before {
  margin-inline-start: auto;
}
.onvif-switch:disabled,
.onvif-input:disabled {
  cursor: not-allowed;
  opacity: 0.6;
}
.onvif-switch:focus-visible,
.onvif-input:focus-visible {
  outline: 2px solid hsl(var(--ring));
  outline-offset: 2px;
}
@media (max-width: 860px) {
  .onvif-row {
    grid-template-columns: minmax(0, 1fr);
  }
}
@media (forced-colors: active) {
  .onvif-switch {
    appearance: auto;
  }
}
</style>
