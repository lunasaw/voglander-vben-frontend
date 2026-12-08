<script setup lang="ts">
import type { Component } from 'vue';

import { defineAsyncComponent, onMounted, ref } from 'vue';

import { Alert, Button, Card, Popconfirm, Space, Tag } from 'ant-design-vue';
import { useRouter } from 'vue-router';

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

const router = useRouter();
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

interface AmapRouteSettings { configured: boolean }

const routeEndpoint = endpoint + '/route';
const routeStatus = ref<AmapRouteSettings>();
const routeKey = ref('');
const routeLoading = ref(false);
const routeSaving = ref(false);
const routeError = ref('');
const routeFeedback = ref('');

async function loadRoute() {
  routeLoading.value = true;
  routeError.value = '';
  routeFeedback.value = '';
  try {
    routeStatus.value = await requestClient.get<AmapRouteSettings>(routeEndpoint, { suppressGlobalError: true });
  } catch {
    routeError.value = '读取路线配置失败。请确认前后端版本匹配，并使用站点管理员账号。';
  } finally {
    routeLoading.value = false;
  }
}

async function saveRoute(remove = false) {
  if (routeSaving.value || !routeStatus.value) return;
  routeError.value = '';
  routeFeedback.value = '';
  const key = routeKey.value.trim();
  if (!remove && !/^[a-fA-F0-9]{32}$/.test(key)) {
    routeError.value = '请填写 32 位高德 Web 服务 Key，不是 JS API Key 或安全密钥。';
    return;
  }
  routeSaving.value = true;
  try {
    routeStatus.value = remove
      ? await requestClient.delete<AmapRouteSettings>(routeEndpoint, { suppressGlobalError: true })
      : await requestClient.put<AmapRouteSettings>(routeEndpoint, { webServiceKey: key }, { suppressGlobalError: true });
    routeKey.value = '';
    routeFeedback.value = remove ? '已移除业务设置里的路线 Key' : '路线 Key 已保存，不需要重启。';
  } catch {
    routeError.value = '路线配置保存失败，请检查管理员权限和服务端加密配置。';
  } finally {
    routeSaving.value = false;
  }
}

onMounted(() => {
  void load();
  void loadRoute();
});
</script>

<template>
  <main class="settings-shell" aria-labelledby="business-heading" data-testid="business-settings">
    <header class="settings-head">
      <div>
        <p class="settings-kicker">站点配置 / 运行参数</p>
        <h1 id="business-heading">业务设置</h1>
        <p>按业务分组管理站点配置。每组独立保存；连接状态以启动分析为准。</p>
      </div>
      <Button v-if="router.hasRoute('StartupSamples')" @click="router.push({ name: 'StartupSamples' })">启动分析</Button>
    </header>
    <div class="settings-layout">
      <nav aria-label="业务设置分组">
        <a href="#settings-map">地图与路线</a>
        <a href="#settings-protocol">协议验证</a>
        <a v-if="RegionAssignments" href="#settings-regions">采集行政区</a>
      </nav>
      <div class="settings-groups">
        <section id="settings-map" class="settings-group" aria-labelledby="settings-map-title">
          <div class="group-head">
            <h2 id="settings-map-title">地图与路线</h2>
            <p>底图与路线是两套独立配置，请使用各自对应的高德 Key。</p>
          </div>
          <div class="map-grid">
    <Card title="高德底图" :loading="loading">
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
        <Space wrap>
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
    <Card title="路线规划" :loading="routeLoading">
      <template #extra>
        <Tag v-if="routeStatus" :color="routeStatus.configured ? 'green' : 'default'">
          {{ routeStatus.configured ? '业务设置已保存' : '业务设置未保存' }}
        </Tag>
      </template>
      <p class="mb-4 text-sm opacity-75">
        仅用于天眼驾车和步行规划，与上面的底图配置无关。已保存的 Key 不回显。
        如果部署层设置了路线 Key，以部署层为准。
      </p>
      <Alert v-if="routeError" :message="routeError" type="error" show-icon class="mb-4" />
      <form v-if="routeStatus" novalidate @submit.prevent="saveRoute()">
        <label for="amap-route-key" class="mb-1 block font-medium">高德 Web 服务 Key</label>
        <input id="amap-route-key" v-model="routeKey" name="webServiceKey" type="password"
          class="mb-4 w-full rounded-md border border-border bg-background px-3 py-2"
          spellcheck="false" autocapitalize="off" autocomplete="new-password" :disabled="routeSaving"
          :placeholder="routeStatus.configured ? '输入新的 Key 可替换已保存的 Key' : '用于驾车和步行规划的 Key'" />
        <Space wrap>
          <button id="amap-route-save" type="submit" :disabled="routeSaving"
            class="rounded-md bg-primary px-4 py-2 font-medium text-primary-foreground disabled:opacity-60">
            {{ routeSaving ? '正在处理…' : '保存路线 Key' }}
          </button>
          <Popconfirm v-if="routeStatus.configured" title="移除业务设置里的路线 Key？" @confirm="saveRoute(true)">
            <Button html-type="button" :disabled="routeSaving">移除</Button>
          </Popconfirm>
        </Space>
        <p v-if="routeFeedback" role="status" class="mt-3 text-sm">{{ routeFeedback }}</p>
      </form>
      <Button v-else-if="!routeLoading" @click="loadRoute">重新读取路线配置</Button>
    </Card>
          </div>
        </section>
        <section id="settings-protocol" class="settings-group" aria-labelledby="settings-protocol-title">
          <div class="group-head">
            <h2 id="settings-protocol-title">协议验证</h2>
            <p>控制隔离验证环境，不影响业务设备。</p>
          </div>
          <ProtocolLabSwitch />
        </section>
        <section v-if="RegionAssignments" id="settings-regions" class="settings-group" aria-labelledby="settings-regions-title">
          <div class="group-head">
            <h2 id="settings-regions-title">采集行政区</h2>
            <p>维护图像采集通道与行政区的显式绑定。</p>
          </div>
          <component :is="RegionAssignments" />
        </section>
      </div>
    </div>
  </main>
</template>

<style scoped>
.settings-shell { display: grid; box-sizing: border-box; grid-template-columns: minmax(0,1fr); gap: 20px; width: min(100%, 1280px); margin-inline: auto; padding: clamp(14px, 3vw, 30px); }
.settings-head { display: flex; align-items: flex-end; justify-content: space-between; flex-wrap: wrap; gap: 16px; padding-block: 8px; }
.settings-head h1 { margin: 0; font-size: clamp(24px,4vw,36px); font-weight: 680; }
.settings-head p, .group-head p { margin: 3px 0 0; color: hsl(var(--muted-foreground)); font-size: 13px; }
.settings-head .settings-kicker { margin-bottom: 7px; color: hsl(var(--primary)); font-size: 12px; font-weight: 650; letter-spacing: .08em; }
.settings-layout { display: grid; grid-template-columns: 150px minmax(0,1fr); align-items: start; gap: 20px; }
.settings-layout nav { display: flex; flex-wrap: wrap; gap: 4px; padding: 8px; border: 1px solid hsl(var(--border)); border-radius: var(--radius, 8px); background: hsl(var(--card)); }
.settings-layout nav a { display: block; flex-basis: 100%; padding: 8px; border-radius: 5px; color: hsl(var(--foreground)); }
.settings-layout nav a:is(:hover,:focus-visible) { color: hsl(var(--primary)); background: hsl(var(--accent)); }
.settings-groups { display: grid; grid-template-columns: minmax(0,1fr); gap: 25px; min-width: 0; }
.settings-group { display: grid; grid-template-columns: minmax(0,1fr); min-width: 0; gap: 10px; scroll-margin-top: 72px; }
.settings-group :deep(.ant-card) { min-width: 0; }
.settings-group :deep(.ant-card-head-wrapper) { flex-wrap: wrap; column-gap: 8px; }
.settings-group :deep(.ant-space) { max-width: 100%; flex-wrap: wrap; }
.group-head h2 { margin: 0; font-size: 18px; font-weight: 650; }
.map-grid { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); gap: 12px; align-items: start; }
@media (max-width: 1000px) { .map-grid { grid-template-columns: minmax(0,1fr); } }
@media (max-width: 720px) { .settings-layout { grid-template-columns: minmax(0,1fr); gap: 16px; } .settings-layout nav a { flex-basis: auto; } }
</style>
