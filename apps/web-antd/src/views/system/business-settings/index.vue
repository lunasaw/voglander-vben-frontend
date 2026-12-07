<script setup lang="ts">
import type { Component } from 'vue';

import { defineAsyncComponent, onMounted, ref } from 'vue';

import { Alert, Button, Card, Space, Tag } from 'ant-design-vue';

import { requestClient } from '#/api/request';
import ProtocolLabSwitch from './ProtocolLabSwitch.vue';

// Region assignments are delivered by the paired image-collection frontend change.
const loadRegionAssignments = Object.values(import.meta.glob<Component>(
  '../../image/collection/components/CollectionRegionAssignments.vue', { import: 'default' },
))[0];
const RegionAssignments = loadRegionAssignments ? defineAsyncComponent(loadRegionAssignments) : null;

interface AmapSettings {
  mapEnabled: boolean;
  ready: boolean;
  securityCodeConfigured: boolean;
  webKey: string;
}

const endpoint = '/business-settings/amap';
const status = ref<AmapSettings>();
const webKey = ref('');
const securityCode = ref('');
const loading = ref(false);
const saving = ref(false);
const error = ref('');
const feedback = ref('');
const showSecurity = ref(false);

function apply(value: AmapSettings) {
  status.value = value;
  webKey.value = value.webKey;
  securityCode.value = '';
  showSecurity.value = false;
}

async function load() {
  loading.value = true;
  error.value = '';
  feedback.value = '';
  try {
    apply(await requestClient.get<AmapSettings>(endpoint, { suppressGlobalError: true }));
  } catch {
    error.value = '读取配置失败，请确认使用站点管理员账号。';
  } finally {
    loading.value = false;
  }
}

async function save(event: Event) {
  if (saving.value) return;
  feedback.value = '';
  error.value = '';
  if (!status.value || !(event.currentTarget instanceof HTMLFormElement)) {
    error.value = '设置还未加载完成，请点击重新读取。';
    return;
  }
  const form = event.currentTarget;
  const data = new FormData(form);
  const key = String(data.get('webKey') ?? '').trim();
  const code = String(data.get('securityCode') ?? '').trim();
  if (!key || !/^[A-Za-z0-9_]{8,128}$/.test(key)) {
    error.value = '请在第一栏填 Web 端（JS API）Key，只填 Key 本身，不要带说明文字。';
    form.querySelector<HTMLInputElement>('#amap-web-key')?.focus();
    return;
  }
  if (code && !/^[a-fA-F0-9]{32}$/.test(code)) {
    error.value = '第二栏的安全密钥必须是 32 位十六进制字符。已配置时可以留空。';
    form.querySelector<HTMLInputElement>('#amap-security-code')?.focus();
    return;
  }
  saving.value = true;
  feedback.value = '正在保存…';
  try {
    apply(await requestClient.put<AmapSettings>(endpoint, {
      webKey: key,
      ...(code ? { securityCode: code } : {}),
    }, { suppressGlobalError: true }));
    feedback.value = '高德配置已保存';
  } catch {
    feedback.value = '';
    error.value = '保存请求失败，输入内容已保留。请确认以站点管理员登录，再重试。';
  } finally {
    saving.value = false;
  }
}

onMounted(load);
</script>

<template>
  <main class="p-4">
    <ProtocolLabSwitch />
    <component :is="RegionAssignments" v-if="RegionAssignments" class="mb-4 max-w-3xl" />
    <Card title="高德地图" class="max-w-3xl" :loading="loading">
      <template #extra>
        <Tag v-if="status" :color="status.ready ? 'green' : 'default'">
          {{ status.ready ? '配置已齐全' : '待配置' }}
        </Tag>
      </template>
      <p class="mb-4 text-sm opacity-75">设备地图和天眼工作台共用此配置。请使用高德 Web 端（JS API）的 Key。</p>
      <Alert v-if="error" :message="error" type="error" show-icon class="mb-4" />
      <Alert v-if="status && !status.mapEnabled" message="当前部署未启用地图模块；可先保存配置。" type="info" show-icon class="mb-4" />
      <form v-if="status" novalidate @submit.prevent="save">
        <div class="mb-4">
          <label for="amap-web-key" class="mb-1 block font-medium">高德 Web API Key</label>
          <input id="amap-web-key" v-model="webKey" name="webKey" type="text"
            class="w-full rounded-md border border-border bg-background px-3 py-2"
            spellcheck="false" autocapitalize="off" autocomplete="off" :disabled="saving" />
        </div>
        <div class="mb-4">
          <label for="amap-security-code" class="mb-1 block font-medium">JS API 安全密钥</label>
          <input id="amap-security-code" v-model="securityCode" name="securityCode"
            :type="showSecurity ? 'text' : 'password'"
            class="w-full rounded-md border border-border bg-background px-3 py-2"
            spellcheck="false" autocapitalize="off" autocomplete="new-password" :disabled="saving"
            :placeholder="status.securityCodeConfigured ? '已配置，留空不修改' : '与 Web API Key 配套的 32 位安全密钥'" />
          <label class="mt-2 flex items-center gap-2 text-sm">
            <input v-model="showSecurity" type="checkbox" :disabled="saving" />
            显示本次输入
          </label>
        </div>
        <Space>
          <button id="amap-save" type="submit" :disabled="saving"
            class="rounded-md bg-primary px-4 py-2 font-medium text-primary-foreground disabled:opacity-60">
            {{ saving ? '正在保存…' : '保存' }}
          </button>
          <Button :disabled="saving" @click="load">重新读取</Button>
        </Space>
        <p v-if="feedback" id="amap-save-feedback" role="status" class="mt-3 text-sm">{{ feedback }}</p>
      </form>
      <Button v-else-if="!loading" @click="load">重试</Button>
    </Card>
  </main>
</template>
