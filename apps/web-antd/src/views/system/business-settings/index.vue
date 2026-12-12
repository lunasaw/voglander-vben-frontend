<script setup lang="ts">
import type { Component } from 'vue';

import { defineAsyncComponent, onMounted, ref } from 'vue';

import { Page } from '@vben/common-ui';

import {
  Alert,
  Button,
  Popconfirm,
  Skeleton,
  Space,
  Tag,
} from 'ant-design-vue';

import { requestClient } from '#/api/request';
import { $t } from '#/locales';
import OnvifNetworkSettings from './OnvifNetworkSettings.vue';
import ProtocolLabSwitch from './ProtocolLabSwitch.vue';
import PythonPluginManagementSwitch from './PythonPluginManagementSwitch.vue';
import SipServerSettings from './SipServerSettings.vue';

// Region assignments are delivered by the paired image-collection frontend change.
const loadRegionAssignments = Object.values(
  import.meta.glob<Component>(
    '../../image/collection/components/CollectionRegionAssignments.vue',
    { import: 'default' },
  ),
)[0];
const RegionAssignments = loadRegionAssignments
  ? defineAsyncComponent(loadRegionAssignments)
  : null;

const categories = [
  {
    key: 'map',
    label: '地图与路线',
    icon: 'M3 6l6-3 6 3 6-3v15l-6 3-6-3-6 3V6Zm6-3v15m6-12v15',
  },
  {
    key: 'protocol',
    label: '协议验证',
    icon: 'M12 13h.01M8.5 9.5a5 5 0 0 0 0 7m7 0a5 5 0 0 0 0-7m-10-3a9 9 0 0 0 0 13m13 0a9 9 0 0 0 0-13',
  },
  {
    key: 'sip',
    get label() {
      return $t('system.sip.tab');
    },
    icon: 'M4 4h16v6H4zM4 14h16v6H4zM7 7h1M7 17h1',
  },
  {
    key: 'onvif',
    label: 'ONVIF 网络',
    icon: 'M4 7h6v5H4zM14 7h6v5h-6zM9 16h6v4H9zM7 12v2h10v-2m-5 2v2',
  },
  {
    key: 'plugins',
    label: '插件管理',
    icon: 'M8 3h8v4h4v8h-4v6H8v-6H4V7h4V3Z',
  },
  ...(RegionAssignments
    ? [
        {
          key: 'regions',
          label: '采集行政区',
          icon: 'M20 10c0 4.4-8 10-8 10S4 14.4 4 10a8 8 0 1 1 16 0Zm-8 2.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z',
        },
      ]
    : []),
];
const category = ref('map');
const openedOnvif = ref(false);
const openedPlugins = ref(false);

function selectCategory(key: string) {
  if (key === 'onvif') openedOnvif.value = true;
  if (key === 'plugins') openedPlugins.value = true;
  category.value = key;
}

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
    apply(
      await requestClient.get<AmapSettings>(endpoint, {
        suppressGlobalError: true,
      }),
    );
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
    error.value =
      '请在第一栏填 Web 端（JS API）Key，只填 Key 本身，不要带说明文字。';
    form.querySelector<HTMLInputElement>('#amap-web-key')?.focus();
    return;
  }
  if (code && !/^[a-fA-F0-9]{32}$/.test(code)) {
    error.value =
      '第二栏的安全密钥必须是 32 位十六进制字符。已配置时可以留空。';
    form.querySelector<HTMLInputElement>('#amap-security-code')?.focus();
    return;
  }
  saving.value = true;
  feedback.value = '正在保存…';
  try {
    apply(
      await requestClient.put<AmapSettings>(
        endpoint,
        {
          webKey: key,
          ...(code ? { securityCode: code } : {}),
        },
        { suppressGlobalError: true },
      ),
    );
    feedback.value = '高德配置已保存';
  } catch {
    feedback.value = '';
    error.value =
      '保存请求失败，输入内容已保留。请确认以站点管理员登录，再重试。';
  } finally {
    saving.value = false;
  }
}

interface AmapRouteSettings {
  configured: boolean;
}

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
    routeStatus.value = await requestClient.get<AmapRouteSettings>(
      routeEndpoint,
      { suppressGlobalError: true },
    );
  } catch {
    routeError.value =
      '读取路线配置失败。请确认前后端版本匹配，并使用站点管理员账号。';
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
    routeError.value =
      '请填写 32 位高德 Web 服务 Key，不是 JS API Key 或安全密钥。';
    return;
  }
  routeSaving.value = true;
  try {
    routeStatus.value = remove
      ? await requestClient.delete<AmapRouteSettings>(routeEndpoint, {
          suppressGlobalError: true,
        })
      : await requestClient.put<AmapRouteSettings>(
          routeEndpoint,
          { webServiceKey: key },
          { suppressGlobalError: true },
        );
    routeKey.value = '';
    routeFeedback.value = remove
      ? '已移除业务设置里的路线 Key'
      : '路线 Key 已保存，不需要重启。';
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
  <Page auto-content-height content-class="bg-card">
    <main
      class="settings-layout"
      aria-label="业务设置"
      data-testid="business-settings"
    >
      <nav class="settings-menu" aria-label="业务设置分组">
        <button
          v-for="item in categories"
          :key="item.key"
          type="button"
          :data-testid="'settings-tab-' + item.key"
          :aria-pressed="category === item.key"
          :aria-controls="'settings-' + item.key"
          @click="selectCategory(item.key)"
        >
          <span
            class="category-icon"
            :data-category="item.key"
            aria-hidden="true"
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="1.75"
              stroke-linecap="round"
              stroke-linejoin="round"
            >
              <path :d="item.icon" />
            </svg>
          </span>
          {{ item.label }}
        </button>
      </nav>

      <div class="settings-content">
        <section
          v-show="category === 'map'"
          id="settings-map"
          class="settings-group"
          aria-labelledby="settings-map-title"
        >
          <header class="group-head">
            <h2 id="settings-map-title">地图与路线</h2>
            <p>底图和路线独立保存，分别使用对应的高德 Key。</p>
          </header>
          <section class="panel" aria-labelledby="settings-basemap">
            <header class="panel-row panel-heading">
              <div>
                <h3 id="settings-basemap">高德底图</h3>
                <p>设备地图和天眼共用高德 Web 端（JS API）配置。</p>
              </div>
              <Tag v-if="status" :color="status.ready ? 'green' : 'default'">
                {{ status.ready ? '配置已齐全' : '待配置' }}
              </Tag>
            </header>
            <div
              v-if="error || (status && !status.mapEnabled)"
              class="panel-row panel-notices"
            >
              <Alert v-if="error" :message="error" type="error" show-icon />
              <Alert
                v-if="status && !status.mapEnabled"
                message="当前部署未启用地图模块；可先保存配置。"
                type="info"
                show-icon
              />
            </div>
            <Skeleton
              v-if="loading"
              active
              :paragraph="{ rows: 1 }"
              class="panel-row"
            />
            <form v-else-if="status" novalidate @submit.prevent="save">
              <div class="panel-row field-row">
                <label for="amap-web-key">高德 Web API Key</label>
                <input
                  id="amap-web-key"
                  v-model="webKey"
                  name="webKey"
                  type="text"
                  class="setting-input"
                  spellcheck="false"
                  autocapitalize="off"
                  autocomplete="off"
                  :disabled="saving"
                />
              </div>
              <div class="panel-row field-row">
                <label for="amap-security-code">JS API 安全密钥</label>
                <div class="field-value">
                  <input
                    id="amap-security-code"
                    v-model="securityCode"
                    name="securityCode"
                    class="setting-input"
                    :type="showSecurity ? 'text' : 'password'"
                    spellcheck="false"
                    autocapitalize="off"
                    autocomplete="new-password"
                    :disabled="saving"
                    :placeholder="
                      status.securityCodeConfigured
                        ? '已配置，留空不修改'
                        : '与 Web API Key 配套的 32 位安全密钥'
                    "
                  />
                  <label class="show-secret">
                    <input
                      v-model="showSecurity"
                      type="checkbox"
                      :disabled="saving"
                    />
                    显示本次输入
                  </label>
                </div>
              </div>
              <footer class="panel-row panel-actions">
                <p v-if="feedback" id="amap-save-feedback" role="status">
                  {{ feedback }}
                </p>
                <Space wrap>
                  <Button html-type="button" :disabled="saving" @click="load"
                    >重新读取</Button
                  >
                  <Button
                    id="amap-save"
                    html-type="submit"
                    type="primary"
                    :loading="saving"
                    >{{ saving ? '正在保存…' : '保存' }}</Button
                  >
                </Space>
              </footer>
            </form>
            <div v-else class="panel-row panel-actions">
              <Button @click="load">重试</Button>
            </div>
          </section>

          <section class="panel" aria-labelledby="settings-route">
            <header class="panel-row panel-heading">
              <div>
                <h3 id="settings-route">路线规划</h3>
                <p>
                  仅用于天眼驾车和步行规划。Key
                  保存后不回显；若部署层另有配置，以部署层为准。
                </p>
              </div>
              <Tag
                v-if="routeStatus"
                :color="routeStatus.configured ? 'green' : 'default'"
              >
                {{
                  routeStatus.configured ? '业务设置已保存' : '业务设置未保存'
                }}
              </Tag>
            </header>
            <div v-if="routeError" class="panel-row panel-notices">
              <Alert :message="routeError" type="error" show-icon />
            </div>
            <Skeleton
              v-if="routeLoading"
              active
              :paragraph="{ rows: 1 }"
              class="panel-row"
            />
            <form
              v-else-if="routeStatus"
              novalidate
              @submit.prevent="saveRoute()"
            >
              <div class="panel-row field-row">
                <label for="amap-route-key">高德 Web 服务 Key</label>
                <input
                  id="amap-route-key"
                  v-model="routeKey"
                  name="webServiceKey"
                  type="password"
                  class="setting-input"
                  spellcheck="false"
                  autocapitalize="off"
                  autocomplete="new-password"
                  :disabled="routeSaving"
                  :placeholder="
                    routeStatus.configured
                      ? '输入新的 Key 可替换已保存的 Key'
                      : '用于驾车和步行规划的 Key'
                  "
                />
              </div>
              <footer class="panel-row panel-actions">
                <p v-if="routeFeedback" role="status">{{ routeFeedback }}</p>
                <Space wrap>
                  <Popconfirm
                    v-if="routeStatus.configured"
                    title="移除业务设置里的路线 Key？"
                    @confirm="saveRoute(true)"
                  >
                    <Button html-type="button" :disabled="routeSaving"
                      >移除</Button
                    >
                  </Popconfirm>
                  <Button
                    id="amap-route-save"
                    html-type="submit"
                    type="primary"
                    :loading="routeSaving"
                  >
                    {{ routeSaving ? '正在处理…' : '保存路线 Key' }}
                  </Button>
                </Space>
              </footer>
            </form>
            <div v-else class="panel-row panel-actions">
              <Button @click="loadRoute">重新读取路线配置</Button>
            </div>
          </section>
        </section>

        <section
          v-show="category === 'protocol'"
          id="settings-protocol"
          class="settings-group"
          aria-labelledby="settings-protocol-title"
        >
          <header class="group-head">
            <h2 id="settings-protocol-title">协议验证</h2>
            <p>控制隔离验证环境，不影响业务设备。</p>
          </header>
          <ProtocolLabSwitch />
        </section>

        <section
          v-if="category === 'sip'"
          id="settings-sip"
          class="settings-group"
          aria-labelledby="settings-sip-title"
        >
          <header class="group-head">
            <h2 id="settings-sip-title">{{ $t('system.sip.title') }}</h2>
            <p>{{ $t('system.sip.description') }}</p>
          </header>
          <SipServerSettings />
        </section>

        <section
          v-show="category === 'onvif'"
          id="settings-onvif"
          class="settings-group"
          aria-labelledby="settings-onvif-title"
        >
          <header class="group-head">
            <h2 id="settings-onvif-title">ONVIF 网络</h2>
            <p>设置 ONVIF 设备的接入范围。</p>
          </header>
          <OnvifNetworkSettings v-if="openedOnvif" />
        </section>

        <section
          v-show="category === 'plugins'"
          id="settings-plugins"
          class="settings-group"
          aria-labelledby="settings-plugins-title"
        >
          <header class="group-head">
            <h2 id="settings-plugins-title">插件管理</h2>
          </header>
          <PythonPluginManagementSwitch v-if="openedPlugins" />
        </section>

        <section
          v-if="RegionAssignments"
          v-show="category === 'regions'"
          id="settings-regions"
          class="settings-group"
          aria-labelledby="settings-regions-title"
        >
          <header class="group-head">
            <h2 id="settings-regions-title">采集行政区</h2>
            <p>维护图像采集通道与行政区的显式绑定。</p>
          </header>
          <component :is="RegionAssignments" />
        </section>
      </div>
    </main>
  </Page>
</template>

<style scoped>
.group-head p,
.panel-heading p {
  margin: 3px 0 0;
  color: hsl(var(--muted-foreground));
  font-size: 13px;
}
.settings-layout {
  display: grid;
  grid-template-columns: clamp(144px, 18%, 200px) minmax(0, 1fr);
  align-items: start;
  width: 100%;
  min-height: 100%;
}
.settings-menu {
  display: flex;
  align-self: stretch;
  flex-direction: column;
  padding-inline-end: 12px;
  gap: 4px;
  border-inline-end: 1px solid hsl(var(--border));
}
.settings-menu button {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 9px;
  background: transparent;
  text-align: start;
  border-radius: 6px;
  color: hsl(var(--foreground));
  white-space: nowrap;
}
.settings-menu button:hover {
  background: hsl(var(--accent));
}
.settings-menu button[aria-pressed='true'] {
  background: hsl(var(--primary) / 0.13);
  color: hsl(var(--foreground));
  font-weight: 650;
}
.settings-menu button:focus-visible,
.setting-input:focus-visible {
  outline: 2px solid hsl(var(--ring));
  outline-offset: 2px;
}
.category-icon {
  display: grid;
  place-items: center;
  width: 22px;
  height: 22px;
  flex: 0 0 22px;
  color: currentColor;
}
.category-icon svg {
  width: 15px;
  height: 15px;
}
.settings-content {
  min-width: 0;
  padding-inline-start: 24px;
}
.settings-group {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  min-width: 0;
  gap: 14px;
}
.settings-group :deep(.ant-card),
.settings-group :deep(.ant-space-item) {
  min-width: 0;
}
.settings-group :deep(.ant-card-head-wrapper) {
  flex-wrap: wrap;
  column-gap: 8px;
}
.settings-group :deep(.ant-space) {
  max-width: 100%;
  flex-wrap: wrap;
}
.group-head h2 {
  margin: 0;
  font-size: 16px;
  font-weight: 600;
}
.panel {
  border-top: 1px solid hsl(var(--border));
  min-width: 0;
}
.panel-row {
  padding-block: 11px;
}
.panel-heading {
  display: flex;
  align-items: start;
  justify-content: space-between;
  gap: 6px 10px;
  flex-wrap: wrap;
}
.panel-heading h3 {
  margin: 0;
  font-size: 15px;
  font-weight: 650;
}
.panel-notices,
.field-value {
  display: grid;
  gap: 7px;
  min-width: 0;
}
.field-row {
  display: grid;
  align-items: start;
  grid-template-columns: minmax(140px, 200px) minmax(0, 1fr);
  gap: 7px 13px;
}
.field-row > label {
  font-weight: 600;
  padding-block: 5px;
}
.setting-input {
  width: 100%;
  min-width: 0;
  border: 1px solid hsl(var(--border));
  border-radius: 6px;
  padding: 6px 9px;
  background: hsl(var(--background));
  color: hsl(var(--foreground));
}
.setting-input:disabled {
  opacity: 0.65;
}
.show-secret {
  display: flex;
  align-items: center;
  gap: 6px;
  color: hsl(var(--muted-foreground));
  font-size: 12px;
}
.panel-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 7px 12px;
  justify-content: flex-end;
}
.panel-actions > p {
  margin: 0 auto 0 0;
  font-size: 12px;
  color: hsl(var(--muted-foreground));
}
@media (max-width: 860px) {
  .field-row {
    grid-template-columns: minmax(0, 1fr);
  }
  .field-row > label {
    padding: 0;
  }
}
@media (max-width: 720px) {
  .settings-layout {
    grid-template-columns: minmax(0, 1fr);
  }
  .settings-menu {
    flex-direction: row;
    flex-wrap: wrap;
    padding: 0 0 10px;
    border-inline-end: 0;
    border-bottom: 1px solid hsl(var(--border));
  }
  .settings-content {
    padding: 16px 0 0;
  }
}
</style>
