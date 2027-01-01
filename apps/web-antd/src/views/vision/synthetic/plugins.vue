<script setup lang="ts">
import type { VisionState } from './workspace';

import type { FlowCreated, FlowReference } from '#/api/vision/plugin-flows';

import {
  computed,
  inject,
  nextTick,
  onActivated,
  onBeforeUnmount,
  onDeactivated,
  onMounted,
  ref,
  shallowRef,
  watch,
} from 'vue';
import {
  matchedRouteKey,
  onBeforeRouteLeave,
  onBeforeRouteUpdate,
} from 'vue-router';

import { Page } from '@vben/common-ui';
import { getTabKey } from '@vben/stores';

import {
  Alert,
  Button,
  Card,
  Descriptions,
  Empty,
  Modal,
  Space,
  Switch,
  Tag,
} from 'ant-design-vue';

import { currentSession } from '#/api/session';
import {
  getPluginManagementCapability,
  pluginVersionErrorStatus,
} from '#/api/vision/plugin-versions';
import { $t } from '#/locales';

import PluginFlowDesigner from '../plugin-flows/designer/PluginFlowDesigner.vue';
import PluginFlowRuntime from '../plugin-flows/runtime/PluginFlowRuntime.vue';
import PythonPluginRegistry from './PythonPluginRegistry.vue';
import { search, time } from './workspace';

const tabs = ['designer', 'runtime', 'versions', 'demo'] as const;
type Tab = (typeof tabs)[number];
const active = ref(true);
const tab = ref<Tab>('designer');
const target = ref<FlowCreated | FlowReference>();
const pluginNames = shallowRef(new Map<string, string>());
const runtimeMounted = ref(false);
const designerKey = ref(0);
const dirty = ref(false);
const busy = ref(false);
const buttons = ref<HTMLButtonElement[]>([]);
const state = ref<VisionState>();
const disconnected = ref(false);
const demoEnabled = ref<boolean>();
const demoError = ref('');
let timer: ReturnType<typeof setTimeout> | undefined;
let generation = 0;
let demoRequest: AbortController | undefined;

function switchTab(key: Tab) {
  if (busy.value || key === tab.value) return;
  if (key === 'runtime') runtimeMounted.value = true;
  tab.value = key;
}

function focusTab(key: Tab) {
  void nextTick(() =>
    buttons.value.find((button) => button.id === `plugin-tab-${key}`)?.focus(),
  );
}

function keydown(event: KeyboardEvent, index: number) {
  let next: number;
  switch (event.key) {
    case 'Home': {
      next = 0;
      break;
    }
    case 'End': {
      next = tabs.length - 1;
      break;
    }
    case 'ArrowLeft': {
      next = (index + tabs.length - 1) % tabs.length;
      break;
    }
    case 'ArrowRight': {
      next = (index + 1) % tabs.length;
      break;
    }
    default: {
      return;
    }
  }
  event.preventDefault();
  // Manual activation avoids issuing a request for every tab on the way.
  const destination = tabs[next];
  if (destination) focusTab(destination);
}

function openRuntime(value: FlowCreated | FlowReference) {
  if (!active.value) return;
  busy.value = false;
  target.value = value;
  switchTab('runtime');
  focusTab('runtime');
}

function returnToEditor() {
  switchTab('designer');
  focusTab('designer');
}

function clearDraft() {
  pluginNames.value = new Map();
  designerKey.value++;
  dirty.value = false;
}

// The foreground panel owns its denial message. Destroy all cached selections
// and hidden forms even when the account itself has not changed.
function revokeAccess() {
  pluginNames.value = new Map();
  if (tab.value !== 'designer') designerKey.value++;
  dirty.value = false;
  target.value = undefined;
  runtimeMounted.value = false;
  busy.value = false;
  stopDemo();
}
function resetSession() {
  if (tab.value === 'designer') clearDraft();
  revokeAccess();
  tab.value = 'designer';
}
watch(currentSession, resetSession, { flush: 'sync' });

function beforeUnload(event: BeforeUnloadEvent) {
  if (!dirty.value && !busy.value) return;
  event.preventDefault();
  event.returnValue = true;
}
function allowNavigation() {
  if (busy.value) return false;
  if (!dirty.value) return true;
  return new Promise<boolean>((resolve) => {
    Modal.confirm({
      title: $t('pluginFlow.discard'),
      content: $t('pluginFlow.unsaved'),
      okText: $t('pluginFlow.leave'),
      okType: 'danger',
      cancelText: $t('pluginFlow.cancel'),
      onCancel: () => resolve(false),
      // Another guard may still cancel. Only discard on deactivation/unmount.
      onOk: () => resolve(!busy.value),
    });
  });
}
if (inject(matchedRouteKey, null)) {
  onBeforeRouteLeave(allowNavigation);
  onBeforeRouteUpdate(
    (to, from) => getTabKey(to) === getTabKey(from) || allowNavigation(),
  );
}

function deniedDemo(error: unknown) {
  const status = pluginVersionErrorStatus(error);
  if (status !== 401 && status !== 403) return false;
  revokeAccess();
  demoError.value = $t('pluginFlow.forbidden');
  return true;
}

function stopDemo() {
  generation++;
  demoRequest?.abort();
  demoRequest = undefined;
  clearTimeout(timer);
  demoEnabled.value = undefined;
  disconnected.value = false;
  state.value = undefined;
  demoError.value = '';
}

async function loadDemo() {
  stopDemo();
  const current = generation;
  demoRequest = new AbortController();
  try {
    const result = await getPluginManagementCapability(demoRequest.signal);
    if (current !== generation) return;
    // Older servers omit discovery. The workspace probe is still authoritative.
    demoEnabled.value = result.syntheticVisionEnabled ?? true;
    if (demoEnabled.value) await refresh();
  } catch (error) {
    if (current !== generation) return;
    if (!deniedDemo(error)) demoError.value = $t('pluginFlow.demoError');
  }
}

async function refresh() {
  if (!demoEnabled.value || busy.value) return;
  clearTimeout(timer);
  const current = ++generation;
  try {
    const result = await search.status(demoRequest?.signal);
    if (current !== generation) return;
    state.value = result;
    disconnected.value = false;
  } catch (error) {
    if (current === generation && !deniedDemo(error)) disconnected.value = true;
  } finally {
    if (current === generation) timer = setTimeout(() => void refresh(), 2500);
  }
}
async function change(enabled: boolean | number | string) {
  if (
    busy.value ||
    !demoEnabled.value ||
    !state.value?.ready ||
    disconnected.value
  )
    return;
  clearTimeout(timer);
  const current = ++generation;
  busy.value = true;
  try {
    await search.toggle(enabled === true, demoRequest?.signal);
  } catch (error) {
    if (current !== generation) return;
    if (pluginVersionErrorStatus(error) === 401) deniedDemo(error);
    else if (pluginVersionErrorStatus(error) === 403) {
      stopDemo();
      busy.value = false;
      demoError.value = $t('pluginFlow.actionDenied');
    } else disconnected.value = true;
  } finally {
    if (current === generation) {
      busy.value = false;
      await refresh();
    }
  }
}

const demoActive = computed(() => active.value && tab.value === 'demo');
watch(demoActive, (enabled) => {
  if (enabled) void loadDemo();
  else stopDemo();
});
onMounted(() => window.addEventListener('beforeunload', beforeUnload));
onDeactivated(() => {
  active.value = false;
  revokeAccess();
  window.removeEventListener('beforeunload', beforeUnload);
});
onActivated(() => {
  active.value = true;
  window.addEventListener('beforeunload', beforeUnload);
});
onBeforeUnmount(() => {
  stopDemo();
  window.removeEventListener('beforeunload', beforeUnload);
});
</script>

<template>
  <Page>
    <header class="workbench-heading">
      <h1>{{ $t('pluginFlow.title') }}</h1>
      <div
        role="tablist"
        :aria-label="$t('pluginFlow.title')"
        class="workbench-tabs"
      >
        <button
          v-for="(key, i) in tabs"
          :id="`plugin-tab-${key}`"
          :key="key"
          ref="buttons"
          type="button"
          role="tab"
          :aria-selected="tab === key"
          :aria-controls="`plugin-panel-${key}`"
          :tabindex="tab === key ? 0 : -1"
          :disabled="busy && tab !== key"
          @keydown="keydown($event, i)"
          @click="switchTab(key)"
        >
          {{ $t(`pluginFlow.${key}`) }}
        </button>
      </div>
    </header>
    <section
      id="plugin-panel-designer"
      v-show="tab === 'designer'"
      role="tabpanel"
      aria-labelledby="plugin-tab-designer"
    >
      <PluginFlowDesigner
        v-if="active"
        @forbidden="revokeAccess"
        :key="designerKey"
        :active="active && tab === 'designer'"
        @busy="busy = $event"
        @dirty="dirty = $event"
        @created="openRuntime"
        @plugin-names="pluginNames = $event"
      />
    </section>
    <section
      id="plugin-panel-runtime"
      v-show="tab === 'runtime'"
      role="tabpanel"
      aria-labelledby="plugin-tab-runtime"
    >
      <PluginFlowRuntime
        v-if="active && (runtimeMounted || tab === 'runtime')"
        :active="active && tab === 'runtime'"
        :target="target"
        :plugin-names="pluginNames"
        @busy="busy = $event"
        @new-task="returnToEditor"
        @forbidden="revokeAccess"
      />
    </section>
    <section
      id="plugin-panel-versions"
      v-show="tab === 'versions'"
      role="tabpanel"
      aria-labelledby="plugin-tab-versions"
    >
      <PythonPluginRegistry
        v-if="active && tab === 'versions'"
        @forbidden="revokeAccess"
        @show-references="openRuntime"
        @writing="busy = $event"
      />
    </section>
    <section
      id="plugin-panel-demo"
      v-show="tab === 'demo'"
      role="tabpanel"
      aria-labelledby="plugin-tab-demo"
    >
      <Space
        v-if="demoActive"
        direction="vertical"
        size="middle"
        style="width: 100%"
      >
        <Alert v-if="demoError" type="error" :message="demoError" show-icon>
          <template #action>
            <Button @click="loadDemo">
              {{ $t('pluginFlow.refresh') }}
            </Button>
          </template>
        </Alert>
        <Alert
          v-else-if="demoEnabled === false"
          type="info"
          :message="$t('vision.plugins.demoDisabled')"
          show-icon
        />
        <template v-else-if="demoEnabled">
          <Alert
            v-if="disconnected"
            type="error"
            :message="$t('vision.plugins.demoDisconnected')"
            show-icon
          />
          <Card title="合成角色检测 · YOLO">
            <template #extra>
              <Switch
                aria-label="启用分析插件"
                :checked="state?.enabled"
                :loading="busy"
                :disabled="!state?.ready || disconnected"
                @change="change"
              />
            </template>
            <Descriptions
              :column="{ xs: 1, sm: 2, lg: 3 }"
              bordered
              size="small"
            >
              <Descriptions.Item label="运行状态">
                <Tag :color="state?.enabled ? 'success' : 'default'">
                  {{ state?.enabled ? '已启用' : '未启用' }}
                </Tag>
              </Descriptions.Item>
              <Descriptions.Item label="模型版本">
                {{ state?.version ?? '—' }}
              </Descriptions.Item>
              <Descriptions.Item label="文件存储">
                <Tag color="blue">
                  {{ state?.storage ?? '—' }}
                </Tag>
              </Descriptions.Item>
              <Descriptions.Item label="原生抓拍">
                ZLMediaKit getSnap
              </Descriptions.Item>
              <Descriptions.Item label="录制归档">
                {{ state?.archiveCount ?? 0 }} 段
              </Descriptions.Item>
              <Descriptions.Item label="保留时间">
                {{ state ? state.retention / 60 : '—' }}
                分钟
              </Descriptions.Item>
            </Descriptions>
            <Alert
              style="margin-top: 16px"
              type="info"
              show-icon
              message="只处理三路内置 FFmpeg 合成流。启用后开始归档；存储通过部署配置切换，切换不自动迁移旧文件。"
            />
          </Card>
          <Card title="机位状态">
            <Space wrap>
              <Tag
                v-for="camera in state?.cameras"
                :key="camera.id"
                :color="camera.online ? 'green' : 'default'"
              >
                {{ camera.name }} ·
                {{
                  camera.unknown ? '状态未知' : camera.online ? '在线' : '离线'
                }}
              </Tag>
            </Space>
          </Card>
          <Card title="运行日志">
            <template #extra><Button @click="refresh">刷新</Button></template>
            <Empty v-if="!state?.events.length" description="暂无事件" />
            <div
              v-for="(event, index) in state.events"
              v-else
              :key="index"
              class="log-row"
            >
              <time>{{ time(event.at) }}</time><span>{{ event.summary }}</span>
            </div>
          </Card>
        </template>
        <p v-else role="status">{{ $t('pluginFlow.loading') }}</p>
      </Space>
    </section>
  </Page>
</template>

<style scoped>
.workbench-heading {
  display: flex;
  flex-wrap: wrap;
  gap: 12px 24px;
  align-items: center;
  margin-block-end: 16px;
}

.workbench-heading h1 {
  margin: 0;
  font-size: 1.125rem;
  font-weight: 600;
}

.workbench-tabs {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 2px;
  padding: 3px;
  background: hsl(var(--muted));
  border: 1px solid hsl(var(--border));
  border-radius: 10px;
}

.workbench-tabs button {
  min-height: 34px;
  padding: 4px 15px;
  line-height: 1.35;
  color: hsl(var(--muted-foreground));
  border-radius: 7px;
}

.workbench-tabs button:hover {
  color: hsl(var(--foreground));
}

.workbench-tabs button[aria-selected='true'] {
  font-weight: 600;
  color: hsl(var(--primary));
  background: hsl(var(--card));
  box-shadow: 0 1px 3px rgb(0 0 0 / 9%);
}

.workbench-tabs button:focus-visible {
  outline: 2px solid hsl(var(--ring));
}

.workbench-tabs button:disabled {
  opacity: 0.5;
}

.workbench-tabs button:active {
  background: hsl(var(--primary) / 10%);
}

.log-row {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 20px;
  padding: 9px 0;
  border-bottom: 1px solid hsl(var(--border));
}

.log-row time {
  font-variant-numeric: tabular-nums;
  opacity: 0.65;
}

@media (max-width: 640px) {
  .workbench-tabs {
    width: 100%;
  }

  .workbench-tabs button {
    min-height: 40px;
    padding-inline: 0;
    font-size: 0.8125rem;
  }
}
</style>
