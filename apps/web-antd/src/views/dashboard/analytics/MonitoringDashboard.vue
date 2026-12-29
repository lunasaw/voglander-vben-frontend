<script setup lang="ts">
import type {
  MonitoringDashboard as MonitoringDashboardData,
  MonitoringMetric,
  MonitoringRange,
  MonitoringTrend,
} from '#/api/monitoring';

import { computed, onMounted, onUnmounted, ref } from 'vue';

import { IconifyIcon } from '@vben/icons';

import { getMonitoringDashboard } from '#/api/monitoring';

const LAYOUT_STORAGE_KEY = 'voglander.analytics.dashboard-layout.v1';
const REFRESH_INTERVAL_MS = 30_000;

type WidgetId =
  | 'alarm-critical-count'
  | 'alarm-open-count'
  | 'channel-online-rate'
  | 'device-online-count'
  | 'device-online-rate'
  | 'event-recent-count'
  | 'freshness'
  | 'media-session-count'
  | 'source-health'
  | 'trend-overview'
  | 'zlm-node-health';

type WidgetKind = 'freshness' | 'metric' | 'sources' | 'trend';

interface WidgetDefinition {
  accent: string;
  description: string;
  icon: string;
  id: WidgetId;
  kind: WidgetKind;
  metricKey?: string;
  span: number;
  title: string;
}

interface WidgetLayout {
  id: WidgetId;
  span: number;
  visible: boolean;
}

const metricLabels: Record<string, string> = {
  'alarm.critical_count': '严重告警',
  'alarm.open_count': '未关闭告警',
  'channel.online_rate': '通道在线率',
  'device.online_count': '在线设备',
  'device.online_rate': '设备在线率',
  'event.recent_count': '近期事件',
  'media.session_count': '媒体会话',
  'zlm.node_health_rate': 'ZLM 节点健康率',
};

const widgetDefinitions: WidgetDefinition[] = [
  {
    accent: 'blue',
    description: '已上线设备占全部设备的比例',
    icon: 'lucide:monitor-dot',
    id: 'device-online-rate',
    kind: 'metric',
    metricKey: 'device.online_rate',
    span: 3,
    title: '设备在线率',
  },
  {
    accent: 'teal',
    description: '已上线通道占全部通道的比例',
    icon: 'lucide:video',
    id: 'channel-online-rate',
    kind: 'metric',
    metricKey: 'channel.online_rate',
    span: 3,
    title: '通道在线率',
  },
  {
    accent: 'indigo',
    description: '当前可响应的设备数量',
    icon: 'lucide:radio-tower',
    id: 'device-online-count',
    kind: 'metric',
    metricKey: 'device.online_count',
    span: 3,
    title: '在线设备',
  },
  {
    accent: 'violet',
    description: '当前活跃的媒体会话数量',
    icon: 'lucide:play-circle',
    id: 'media-session-count',
    kind: 'metric',
    metricKey: 'media.session_count',
    span: 3,
    title: '媒体会话',
  },
  {
    accent: 'cyan',
    description: 'ZLMediaKit 节点健康比例',
    icon: 'lucide:server',
    id: 'zlm-node-health',
    kind: 'metric',
    metricKey: 'zlm.node_health_rate',
    span: 3,
    title: '媒体节点健康',
  },
  {
    accent: 'amber',
    description: '当前仍未关闭的告警数量',
    icon: 'lucide:bell-ring',
    id: 'alarm-open-count',
    kind: 'metric',
    metricKey: 'alarm.open_count',
    span: 3,
    title: '未关闭告警',
  },
  {
    accent: 'red',
    description: '当前最高优先级告警数量',
    icon: 'lucide:circle-alert',
    id: 'alarm-critical-count',
    kind: 'metric',
    metricKey: 'alarm.critical_count',
    span: 3,
    title: '严重告警',
  },
  {
    accent: 'slate',
    description: '时间范围内采集到的事件数量',
    icon: 'lucide:activity',
    id: 'event-recent-count',
    kind: 'metric',
    metricKey: 'event.recent_count',
    span: 3,
    title: '近期事件',
  },
  {
    accent: 'blue',
    description: '按时间范围查看核心指标变化',
    icon: 'lucide:chart-line',
    id: 'trend-overview',
    kind: 'trend',
    span: 8,
    title: '趋势快照',
  },
  {
    accent: 'teal',
    description: '确认数据是否足够新鲜',
    icon: 'lucide:clock-3',
    id: 'freshness',
    kind: 'freshness',
    span: 4,
    title: '数据新鲜度',
  },
  {
    accent: 'slate',
    description: '查看各数据来源的可用性',
    icon: 'lucide:heart-pulse',
    id: 'source-health',
    kind: 'sources',
    span: 12,
    title: '来源状态',
  },
];

const defaultLayout: WidgetLayout[] = widgetDefinitions.map(({ id, span }) => ({
  id,
  span,
  visible: true,
}));

const range = ref<MonitoringRange>('24h');
const dashboard = ref<MonitoringDashboardData>();
const loading = ref(false);
const error = ref('');
const timer = ref<ReturnType<typeof setInterval>>();
const draggedWidgetId = ref<WidgetId>();
const dragOverWidgetId = ref<WidgetId>();
const statusMessage = ref('');
const draftLayout = ref<WidgetLayout[]>(readStoredLayout());
const savedLayout = ref<WidgetLayout[]>(cloneLayout(draftLayout.value));

const visibleWidgets = computed(() =>
  draftLayout.value
    .filter((item) => item.visible)
    .map((item) => {
      const definition = widgetDefinitions.find(({ id }) => id === item.id);
      return definition ? { definition, layout: item } : null;
    })
    .filter(
      (item): item is { definition: WidgetDefinition; layout: WidgetLayout } =>
        item !== null,
    ),
);
const metricMap = computed(
  () =>
    new Map(
      (dashboard.value?.metrics ?? []).map((metric) => [
        metric.metricKey,
        metric,
      ]),
    ),
);
const trendMap = computed(
  () =>
    new Map(
      (dashboard.value?.trends ?? []).map((trend) => [trend.metricKey, trend]),
    ),
);
const layoutDirty = computed(
  () => JSON.stringify(draftLayout.value) !== JSON.stringify(savedLayout.value),
);
const freshnessLabel = computed(() => {
  const state = dashboard.value?.freshness.state ?? 'UNKNOWN';
  return (
    {
      FRESH: '数据新鲜',
      PARTIAL: '部分可用',
      STALE: '数据过期',
      UNKNOWN: '数据状态未知',
      UNAVAILABLE: '数据不可用',
    }[state] ?? stateLabel(state)
  );
});
const trendHeadline = computed(() => {
  const trend = dashboard.value?.trends.find((item) => item.points.length > 0);
  if (!trend) return null;
  const definition = widgetDefinitions.find(
    ({ metricKey }) => metricKey === trend.metricKey,
  );
  const latest = trend.points.at(-1);
  return {
    label:
      definition?.title ?? metricLabels[trend.metricKey] ?? trend.metricKey,
    trend,
    value: latest?.value,
  };
});

function cloneLayout(layout: WidgetLayout[]) {
  return layout.map((item) => ({ ...item }));
}

function normalizeLayout(value: unknown): WidgetLayout[] {
  const input = Array.isArray(value) ? value : [];
  const known = new Map(widgetDefinitions.map((item) => [item.id, item]));
  const result: WidgetLayout[] = [];
  for (const item of input) {
    if (!item || typeof item !== 'object') continue;
    const candidate = item as Partial<WidgetLayout>;
    const definition = known.get(candidate.id as WidgetId);
    if (!definition || result.some(({ id }) => id === definition.id)) continue;
    result.push({
      id: definition.id,
      span: normalizeSpan(candidate.span, definition.span),
      visible: candidate.visible !== false,
    });
  }
  for (const definition of widgetDefinitions) {
    if (result.some(({ id }) => id === definition.id)) continue;
    result.push({ id: definition.id, span: definition.span, visible: true });
  }
  if (!result.some(({ visible }) => visible) && result[0])
    result[0].visible = true;
  return result;
}

function normalizeSpan(value: unknown, defaultSpan: number) {
  const span = Number(value);
  if (!Number.isFinite(span)) return defaultSpan;
  return Math.min(12, Math.max(3, Math.round(span)));
}

function readStoredLayout() {
  if (typeof window === 'undefined') return cloneLayout(defaultLayout);
  try {
    const stored = window.localStorage.getItem(LAYOUT_STORAGE_KEY);
    if (!stored) return cloneLayout(defaultLayout);
    return normalizeLayout(JSON.parse(stored));
  } catch {
    return cloneLayout(defaultLayout);
  }
}

function metricFor(definition: WidgetDefinition) {
  return definition.metricKey
    ? metricMap.value.get(definition.metricKey)
    : undefined;
}

function trendFor(metricKey: string) {
  return trendMap.value.get(metricKey);
}

function stateLabel(state: string) {
  return (
    {
      FRESH: '新鲜',
      PARTIAL: '部分可用',
      STALE: '已过期',
      UNKNOWN: '未知',
      UNAVAILABLE: '不可用',
    }[state] ?? state
  );
}

function stateClass(state: string) {
  return `state-${state.toLowerCase()}`;
}

function valueLabel(metric: MonitoringMetric | undefined) {
  if (!metric || metric.value === null || metric.value === undefined)
    return '暂无数据';
  if (metric.valueType === 'PERCENT')
    return `${metric.value.toFixed(1)}${metric.unit ?? '%'}`;
  const value = metric.value.toLocaleString();
  return metric.unit ? `${value} ${metric.unit}` : value;
}

function numericValue(metric: MonitoringMetric | undefined) {
  return metric?.value === null || metric?.value === undefined
    ? null
    : Number(metric.value);
}

function timeLabel(timestamp: null | number | undefined) {
  if (!timestamp) return '未记录';
  return new Intl.DateTimeFormat('zh-CN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).format(new Date(timestamp));
}

function formatDelay(value: null | number | undefined) {
  if (value === null || value === undefined) return '未获取延迟';
  if (value < 1000) return `${value} ms`;
  return `${(value / 1000).toFixed(1)} 秒`;
}

function sparklinePoints(
  trend: MonitoringTrend | undefined,
  width = 220,
  height = 72,
) {
  const points = trend?.points ?? [];
  const values = points.map(({ value }) =>
    value === null ? null : Number(value),
  );
  const known = values.filter(
    (value): value is number => value !== null && Number.isFinite(value),
  );
  if (known.length === 0) return '';
  const min = Math.min(...known);
  const max = Math.max(...known);
  const spread = max - min || 1;
  return values
    .map((value, index) => {
      const x =
        points.length <= 1 ? width / 2 : (index / (points.length - 1)) * width;
      const y =
        value === null
          ? height
          : height - ((value - min) / spread) * (height - 8) - 4;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
}

function isRateWidget(definition: WidgetDefinition) {
  return definition.metricKey?.endsWith('_rate') ?? false;
}

function rateStyle(metric: MonitoringMetric | undefined) {
  const value = Math.min(100, Math.max(0, numericValue(metric) ?? 0));
  return { '--metric-rate': `${value}%` };
}

function moveWidget(id: WidgetId, direction: -1 | 1) {
  const index = draftLayout.value.findIndex((item) => item.id === id);
  const nextIndex = index + direction;
  if (index === -1 || nextIndex < 0 || nextIndex >= draftLayout.value.length)
    return;
  const next = cloneLayout(draftLayout.value);
  const current = next[index];
  const target = next[nextIndex];
  if (!current || !target) return;
  [next[index], next[nextIndex]] = [target, current];
  draftLayout.value = next;
}

function moveDraggedWidget(sourceId: WidgetId, targetId: WidgetId) {
  if (sourceId === targetId) return;
  const sourceIndex = draftLayout.value.findIndex(({ id }) => id === sourceId);
  const targetIndex = draftLayout.value.findIndex(({ id }) => id === targetId);
  if (sourceIndex === -1 || targetIndex === -1) return;
  const next = cloneLayout(draftLayout.value);
  const [item] = next.splice(sourceIndex, 1);
  if (!item) return;
  next.splice(targetIndex, 0, item);
  draftLayout.value = next;
}

function startDrag(id: WidgetId, event: DragEvent) {
  draggedWidgetId.value = id;
  dragOverWidgetId.value = undefined;
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', id);
  }
}

function finishDrag() {
  draggedWidgetId.value = undefined;
  dragOverWidgetId.value = undefined;
}

function dropWidget(targetId: WidgetId, event: DragEvent) {
  event.preventDefault();
  const sourceId = (event.dataTransfer?.getData('text/plain') ||
    draggedWidgetId.value) as undefined | WidgetId;
  if (sourceId) moveDraggedWidget(sourceId, targetId);
  finishDrag();
}

function toggleWidget(id: WidgetId, visible: boolean) {
  if (
    !visible &&
    draftLayout.value.filter(({ visible: itemVisible }) => itemVisible)
      .length <= 1
  ) {
    return;
  }
  draftLayout.value = draftLayout.value.map((item) =>
    item.id === id ? { ...item, visible } : item,
  );
}

function saveLayout() {
  const normalized = normalizeLayout(draftLayout.value);
  draftLayout.value = normalized;
  savedLayout.value = cloneLayout(normalized);
  window.localStorage.setItem(LAYOUT_STORAGE_KEY, JSON.stringify(normalized));
  statusMessage.value = '布局已保存';
}

function cancelLayout() {
  draftLayout.value = cloneLayout(savedLayout.value);
  statusMessage.value = '已取消未保存的布局修改';
}

function resetLayout() {
  draftLayout.value = cloneLayout(defaultLayout);
  statusMessage.value = '已恢复默认布局，点击保存布局后生效';
}

async function load() {
  loading.value = true;
  error.value = '';
  try {
    dashboard.value = await getMonitoringDashboard({ range: range.value });
  } catch (error_) {
    dashboard.value = undefined;
    error.value = error_ instanceof Error ? error_.message : '监控指标加载失败';
  } finally {
    loading.value = false;
  }
}

onMounted(() => {
  void load();
  timer.value = setInterval(() => void load(), REFRESH_INTERVAL_MS);
});

onUnmounted(() => {
  if (timer.value) clearInterval(timer.value);
});
</script>

<template>
  <main data-testid="monitoring-dashboard" class="monitoring-dashboard">
    <header class="dashboard-header">
      <div class="dashboard-heading">
        <div class="dashboard-title-row">
          <span class="dashboard-title-icon" aria-hidden="true">
            <IconifyIcon icon="lucide:monitor-dot" />
          </span>
          <h1>系统监控</h1>
          <span class="live-badge"><i></i>{{
              dashboard ? freshnessLabel : error ? '暂无数据' : '实时数据'
            }}</span>
        </div>
        <p>设备、通道、媒体节点和告警的统一运行视图</p>
      </div>
      <div class="dashboard-actions">
        <span class="last-read">
          <span class="last-read-dot" aria-hidden="true"></span>
          最近读取 {{ timeLabel(dashboard?.observedAt) }}
        </span>
        <button
          class="dashboard-button dashboard-button-soft"
          type="button"
          :disabled="loading"
          @click="load"
        >
          <IconifyIcon
            icon="lucide:refresh-cw"
            :class="{ 'is-spinning': loading }"
          />
          {{ loading ? '刷新中' : '刷新' }}
        </button>
        <button
          class="dashboard-button dashboard-button-light"
          type="button"
          @click="resetLayout"
        >
          <IconifyIcon icon="lucide:rotate-ccw" />
          恢复默认
        </button>
        <button
          class="dashboard-button dashboard-button-light"
          type="button"
          :disabled="!layoutDirty"
          @click="cancelLayout"
        >
          <IconifyIcon icon="lucide:x" />
          取消
        </button>
        <button
          class="dashboard-button dashboard-button-primary"
          type="button"
          @click="saveLayout"
        >
          <IconifyIcon icon="lucide:save" />
          保存布局
        </button>
      </div>
    </header>

    <p v-if="statusMessage" class="layout-status" role="status">
      {{ statusMessage }}
    </p>

    <section
      data-testid="monitoring-widget-picker"
      class="widget-picker"
      aria-label="仪表盘组件"
    >
      <div class="picker-heading">
        <span class="picker-title">组件</span>
        <span class="picker-help">选择要显示的组件</span>
      </div>
      <div class="picker-scroller">
        <label
          v-for="definition in widgetDefinitions"
          :key="definition.id"
          class="widget-toggle"
          :class="{
            'is-selected': draftLayout.find(({ id }) => id === definition.id)
              ?.visible,
          }"
        >
          <input
            type="checkbox"
            :checked="
              draftLayout.find(({ id }) => id === definition.id)?.visible
            "
            @change="
              toggleWidget(
                definition.id,
                ($event.target as HTMLInputElement).checked,
              )
            "
          />
          <span>{{ definition.title }}</span>
        </label>
      </div>
    </section>

    <section
      v-if="loading && !dashboard"
      class="loading-grid"
      aria-label="正在加载"
    >
      <div v-for="index in 6" :key="index" class="loading-card"></div>
    </section>

    <template v-else-if="dashboard">
      <section
        class="widget-grid"
        data-testid="monitoring-widget-grid"
        aria-label="监控组件"
      >
        <article
          v-for="({ definition, layout }, index) in visibleWidgets"
          :key="definition.id"
          class="dashboard-widget"
          :class="[
            `widget-accent-${definition.accent}`,
            {
              'is-dragging': draggedWidgetId === definition.id,
              'is-drop-target': dragOverWidgetId === definition.id,
            },
          ]"
          :data-widget-id="definition.id"
          :style="{ '--widget-span': layout.span }"
          draggable="true"
          @dragstart="startDrag(definition.id, $event)"
          @dragend="finishDrag"
          @dragover.prevent="dragOverWidgetId = definition.id"
          @dragleave="dragOverWidgetId = undefined"
          @drop="dropWidget(definition.id, $event)"
        >
          <header class="widget-header">
            <div class="widget-title">
              <span class="widget-icon" aria-hidden="true">
                <IconifyIcon :icon="definition.icon" />
              </span>
              <h2>{{ definition.title }}</h2>
              <span class="widget-rule" aria-hidden="true"></span>
            </div>
            <div class="widget-tools">
              <button
                class="widget-tool-button"
                type="button"
                :aria-label="`拖拽${definition.title}`"
                draggable="true"
                @dragstart="startDrag(definition.id, $event)"
              >
                <IconifyIcon icon="lucide:grip-vertical" aria-hidden="true" />
              </button>
              <button
                class="widget-tool-button"
                type="button"
                :aria-label="`上移${definition.title}`"
                :disabled="index === 0"
                @click="moveWidget(definition.id, -1)"
              >
                <IconifyIcon icon="lucide:chevron-up" aria-hidden="true" />
              </button>
              <button
                class="widget-tool-button"
                type="button"
                :aria-label="`下移${definition.title}`"
                :disabled="index === visibleWidgets.length - 1"
                @click="moveWidget(definition.id, 1)"
              >
                <IconifyIcon icon="lucide:chevron-down" aria-hidden="true" />
              </button>
            </div>
          </header>

          <div class="widget-body">
            <template v-if="definition.kind === 'metric'">
              <template v-if="metricFor(definition)">
                <div
                  class="metric-main"
                  :class="{ 'metric-main-rate': isRateWidget(definition) }"
                >
                  <div class="metric-copy">
                    <div class="metric-value">
                      {{ valueLabel(metricFor(definition)) }}
                    </div>
                    <p>{{ definition.description }}</p>
                  </div>
                  <div
                    v-if="isRateWidget(definition)"
                    class="metric-donut"
                    :style="rateStyle(metricFor(definition))"
                    role="img"
                    :aria-label="`${definition.title} ${valueLabel(metricFor(definition))}`"
                  >
                    <span>{{ valueLabel(metricFor(definition)) }}</span>
                  </div>
                </div>
                <div class="metric-footer">
                  <span
                    class="state-pill"
                    :class="
                      stateClass(metricFor(definition)?.state ?? 'UNKNOWN')
                    "
                  >
                    {{ stateLabel(metricFor(definition)?.state ?? 'UNKNOWN') }}
                  </span>
                  <span class="metric-time">
                    {{ timeLabel(metricFor(definition)?.observedAt) }} ·
                    {{ metricFor(definition)?.source ?? '—' }}
                  </span>
                </div>
                <svg
                  v-if="!isRateWidget(definition)"
                  class="sparkline"
                  viewBox="0 0 220 72"
                  preserveAspectRatio="none"
                  aria-hidden="true"
                >
                  <polyline
                    :points="
                      sparklinePoints(trendFor(definition.metricKey ?? ''))
                    "
                    fill="none"
                    vector-effect="non-scaling-stroke"
                  />
                </svg>
              </template>
              <div v-else class="metric-empty">暂无数据</div>
            </template>

            <template v-else-if="definition.kind === 'trend'">
              <div v-if="trendHeadline" class="trend-overview">
                <div class="trend-heading">
                  <div>
                    <span class="eyebrow-label">当前趋势</span>
                    <strong>{{ trendHeadline.label }}</strong>
                  </div>
                  <div class="trend-value">
                    {{
                      trendHeadline.value === null ||
                      trendHeadline.value === undefined
                        ? '暂无数据'
                        : trendHeadline.value.toLocaleString()
                    }}
                  </div>
                </div>
                <svg
                  class="trend-chart"
                  viewBox="0 0 640 180"
                  preserveAspectRatio="none"
                  role="img"
                  :aria-label="`${trendHeadline.label}趋势`"
                >
                  <line x1="0" y1="45" x2="640" y2="45" />
                  <line x1="0" y1="90" x2="640" y2="90" />
                  <line x1="0" y1="135" x2="640" y2="135" />
                  <polyline
                    :points="sparklinePoints(trendHeadline.trend, 640, 180)"
                  />
                </svg>
                <div class="trend-footer">
                  <span><i class="legend-dot legend-dot-blue"></i>{{ range }} ·
                    {{ trendHeadline.trend.points.length }} 个采样点</span>
                  <span>最近值
                    {{
                      timeLabel(trendHeadline.trend.points.at(-1)?.observedAt)
                    }}</span>
                </div>
              </div>
              <div v-else class="metric-empty">当前时间范围内暂无趋势快照</div>
            </template>

            <template v-else-if="definition.kind === 'freshness'">
              <div
                class="freshness-state"
                :class="stateClass(dashboard.freshness.state)"
              >
                <span class="freshness-dot"></span>
                <strong>{{ freshnessLabel }}</strong>
              </div>
              <dl class="freshness-list">
                <div>
                  <dt>最近观测</dt>
                  <dd>{{ timeLabel(dashboard.freshness.dataAt) }}</dd>
                </div>
                <div>
                  <dt>数据延迟</dt>
                  <dd>{{ formatDelay(dashboard.freshness.delayMs) }}</dd>
                </div>
                <div>
                  <dt>协议版本</dt>
                  <dd>{{ dashboard.schemaVersion }}</dd>
                </div>
              </dl>
            </template>

            <template v-else>
              <div v-if="dashboard.sources.length" class="source-grid">
                <div
                  v-for="source in dashboard.sources"
                  :key="source.source"
                  class="source-row"
                >
                  <div class="source-name">
                    <span
                      class="source-dot"
                      :class="stateClass(source.state)"
                    ></span>
                    <strong>{{ source.source }}</strong>
                  </div>
                  <span class="state-pill" :class="stateClass(source.state)">{{
                    stateLabel(source.state)
                  }}</span>
                  <span class="source-time">{{
                    source.reason ??
                    `${formatDelay(source.delayMs)} · ${timeLabel(source.observedAt)}`
                  }}</span>
                </div>
              </div>
              <div v-else class="metric-empty">暂无数据</div>
            </template>
          </div>
        </article>
      </section>
    </template>

    <section v-else class="empty-panel" role="status">
      <div class="empty-orbit" aria-hidden="true">
        <span></span>
      </div>
      <strong>暂无监控数据</strong>
      <p>当前监控数据不可用，请稍后重新读取。</p>
      <button
        class="dashboard-button dashboard-button-primary"
        type="button"
        :disabled="loading"
        @click="load"
      >
        <IconifyIcon
          icon="lucide:refresh-cw"
          :class="{ 'is-spinning': loading }"
        />
        重新读取
      </button>
    </section>
  </main>
</template>

<style scoped>
.monitoring-dashboard {
  --dashboard-bg: #f5f8fc;
  --dashboard-card: #fff;
  --dashboard-border: #dbe5f0;
  --dashboard-text: #1e293b;
  --dashboard-muted: #6b7a90;
  --dashboard-primary: #2563eb;

  min-height: 100%;
  padding: 28px 32px 48px;
  color: var(--dashboard-text);
  background: var(--dashboard-bg);
}

.dashboard-header {
  display: flex;
  gap: 24px;
  align-items: flex-end;
  justify-content: space-between;
  max-width: none;
  margin: 0 auto 18px;
}

.dashboard-title-row,
.dashboard-actions,
.widget-title,
.widget-tools,
.last-read,
.live-badge,
.metric-footer,
.trend-footer,
.freshness-state,
.source-name {
  display: flex;
  align-items: center;
}

.dashboard-title-row {
  gap: 11px;
}

.dashboard-title-row h1 {
  margin: 0;
  font-size: clamp(24px, 2.1vw, 28px);
  font-weight: 700;
  letter-spacing: -0.03em;
}

.dashboard-heading p {
  margin: 7px 0 0 45px;
  font-size: 14px;
  color: var(--dashboard-muted);
}

.dashboard-title-icon {
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  font-size: 22px;
  color: var(--dashboard-primary);
  background: #e6f0ff;
  border-radius: 10px;
}

.live-badge {
  gap: 7px;
  padding: 5px 10px;
  font-size: 12px;
  font-weight: 650;
  color: #0f766e;
  background: #e9f8f4;
  border-radius: 999px;
}

.live-badge i {
  width: 7px;
  height: 7px;
  background: #14b8a6;
  border-radius: 50%;
  box-shadow: 0 0 0 4px #c9f1e8;
}

.dashboard-actions {
  flex-wrap: wrap;
  gap: 8px;
  justify-content: flex-end;
}

.last-read {
  gap: 8px;
  margin-right: 4px;
  font-size: 12px;
  color: var(--dashboard-muted);
  white-space: nowrap;
}

.last-read-dot {
  width: 7px;
  height: 7px;
  background: #14b8a6;
  border-radius: 50%;
  box-shadow: 0 0 0 4px #dcf5f0;
}

.dashboard-button {
  display: inline-flex;
  gap: 7px;
  align-items: center;
  justify-content: center;
  min-height: 38px;
  padding: 0 14px;
  font-size: 13px;
  font-weight: 650;
  cursor: pointer;
  border: 1px solid transparent;
  border-radius: 10px;
  transition:
    transform 160ms ease,
    border-color 160ms ease,
    background 160ms ease,
    box-shadow 160ms ease;
}

.dashboard-button:hover:not(:disabled) {
  transform: translateY(-1px);
}

.dashboard-button:focus-visible,
.widget-tool-button:focus-visible,
.widget-toggle:has(input:focus-visible) {
  outline: 3px solid #bfdbfe;
  outline-offset: 2px;
}

.dashboard-button:disabled,
.widget-tool-button:disabled {
  cursor: not-allowed;
  opacity: 0.42;
}

.dashboard-button-soft {
  color: #0f766e;
  background: #e8faf7;
  border-color: #9adfd5;
}

.dashboard-button-light {
  color: #334155;
  background: #fff;
  border-color: #cfd9e6;
}

.dashboard-button-primary {
  color: #fff;
  background: #2563eb;
  border-color: #2563eb;
  box-shadow: 0 7px 18px #2563eb2b;
}

.dashboard-button-primary:hover:not(:disabled) {
  background: #1d4ed8;
}

.dashboard-button svg,
.widget-tool-button svg {
  width: 16px;
  height: 16px;
}

.is-spinning {
  animation: spin 900ms linear infinite;
}

.layout-status {
  max-width: none;
  margin: 0 auto 12px;
  font-size: 13px;
  color: #0f766e;
}

.widget-picker {
  display: flex;
  gap: 14px;
  align-items: center;
  max-width: none;
  min-height: 66px;
  padding: 11px 16px;
  margin: 0 auto 18px;
  overflow: hidden;
  background: var(--dashboard-card);
  border: 1px solid var(--dashboard-border);
  border-radius: 14px;
}

.picker-heading {
  display: flex;
  flex: 0 0 auto;
  flex-direction: column;
  gap: 2px;
  min-width: 72px;
}

.picker-title {
  font-size: 14px;
  font-weight: 700;
}

.picker-help {
  font-size: 11px;
  color: #94a3b8;
}

.picker-scroller {
  display: flex;
  gap: 9px;
  align-items: center;
  min-width: 0;
  overflow-x: auto;
  scrollbar-width: thin;
}

.widget-toggle {
  display: inline-flex;
  flex: 0 0 auto;
  gap: 7px;
  align-items: center;
  min-height: 36px;
  padding: 0 10px;
  font-size: 13px;
  color: #64748b;
  cursor: pointer;
  user-select: none;
  border: 1px solid transparent;
  border-radius: 9px;
  transition:
    background 160ms ease,
    border-color 160ms ease,
    color 160ms ease;
}

.widget-toggle:hover {
  color: #334155;
  background: #f7fbff;
  border-color: #cbdcf5;
}

.widget-toggle.is-selected {
  color: #1d4ed8;
  background: #eff6ff;
  border-color: #bfdbfe;
}

.widget-toggle input {
  width: 15px;
  height: 15px;
  accent-color: #2563eb;
}

.widget-grid {
  display: grid;
  grid-template-columns: repeat(12, minmax(0, 1fr));
  gap: 16px;
  max-width: none;
  margin: 0 auto;
}

.dashboard-widget {
  grid-column: span var(--widget-span);
  min-width: 0;
  overflow: hidden;
  background: var(--dashboard-card);
  border: 1px solid var(--dashboard-border);
  border-radius: 14px;
  box-shadow: 0 8px 25px #1e293b0a;
  transition:
    border-color 160ms ease,
    box-shadow 160ms ease,
    transform 160ms ease,
    opacity 160ms ease;
}

.dashboard-widget:hover {
  border-color: #9bbcf7;
  box-shadow: 0 12px 28px #1e293b12;
}

.dashboard-widget.is-dragging {
  opacity: 0.42;
  transform: scale(0.985);
}

.dashboard-widget.is-drop-target {
  border-color: #2563eb;
  box-shadow: 0 0 0 3px #bfdbfe;
}

.widget-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  min-height: 54px;
  padding: 0 16px;
  border-bottom: 1px solid #edf2f7;
}

.widget-title {
  gap: 9px;
  min-width: 0;
}

.widget-title h2 {
  margin: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  font-size: 16px;
  font-weight: 700;
  white-space: nowrap;
}

.widget-icon {
  display: grid;
  flex: 0 0 auto;
  place-items: center;
  width: 25px;
  height: 25px;
  font-size: 18px;
  color: #64748b;
}

.widget-rule {
  flex: 1 1 auto;
  width: auto;
  min-width: 18px;
  height: 1px;
  margin-left: 4px;
  background: #e2e8f0;
}

.widget-tools {
  gap: 2px;
}

.widget-tool-button {
  display: grid;
  place-items: center;
  width: 25px;
  height: 28px;
  color: #94a3b8;
  cursor: pointer;
  background: transparent;
  border: 0;
  border-radius: 7px;
}

.widget-tool-button:hover:not(:disabled) {
  color: #2563eb;
  background: #eef4ff;
}

.widget-tool-button:first-child {
  cursor: grab;
}

.widget-tool-button:first-child:active {
  cursor: grabbing;
}

.widget-body {
  min-height: 155px;
  padding: 17px 16px 15px;
}

.metric-main {
  display: flex;
  gap: 12px;
  align-items: center;
  justify-content: space-between;
  min-height: 84px;
}

.metric-copy {
  min-width: 0;
}

.metric-value {
  overflow: hidden;
  text-overflow: ellipsis;
  font-size: 32px;
  font-weight: 750;
  color: #172033;
  letter-spacing: -0.04em;
  white-space: nowrap;
}

.metric-copy p {
  margin: 5px 0 0;
  font-size: 12px;
  line-height: 1.45;
  color: var(--dashboard-muted);
}

.metric-donut {
  position: relative;
  display: grid;
  flex: 0 0 auto;
  place-items: center;
  width: 78px;
  height: 78px;
  background: conic-gradient(#14b8a6 var(--metric-rate), #e8eef6 0);
  border-radius: 50%;
  isolation: isolate;
}

.metric-donut::before {
  position: relative;
  z-index: 1;
  grid-area: 1 / 1;
  width: 58px;
  height: 58px;
  content: '';
  background: #fff;
  border-radius: 50%;
}

.metric-donut::after {
  position: absolute;
  inset: 0;
  z-index: 2;
  width: 100%;
  height: 100%;
  content: '';
  border: 3px solid transparent;
  border-top-color: #fff;
  border-right-color: #ffffffb5;
  border-radius: 50%;
  animation: metric-ring-spin 4s linear infinite;
}

.metric-donut span {
  z-index: 1;
  grid-area: 1 / 1;
  font-size: 14px;
  font-weight: 750;
  color: #1e293b;
}

.metric-footer {
  gap: 8px;
  justify-content: space-between;
  margin-top: 10px;
}

.state-pill {
  display: inline-flex;
  align-items: center;
  min-height: 22px;
  padding: 0 8px;
  font-size: 11px;
  font-weight: 650;
  white-space: nowrap;
  border-radius: 999px;
}

.state-fresh {
  color: #087f5b;
  background: #e7f8f1;
}

.state-partial {
  color: #9a6700;
  background: #fff5d9;
}

.state-stale {
  color: #a45600;
  background: #fff0d9;
}

.state-unknown {
  color: #64748b;
  background: #eef2f7;
}

.state-unavailable {
  color: #bd3030;
  background: #ffe8e8;
}

.metric-time {
  overflow: hidden;
  text-overflow: ellipsis;
  font-size: 11px;
  color: #94a3b8;
  white-space: nowrap;
}

.sparkline {
  display: block;
  width: 100%;
  height: 50px;
  margin-top: 8px;
  overflow: visible;
}

.sparkline polyline {
  stroke: #2563eb;
  stroke-width: 2.5;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.metric-empty {
  display: grid;
  place-items: center;
  min-height: 115px;
  font-size: 13px;
  color: #94a3b8;
}

.eyebrow-label {
  display: block;
  margin-bottom: 5px;
  font-size: 11px;
  color: #94a3b8;
}

.trend-heading {
  display: flex;
  gap: 12px;
  align-items: flex-end;
  justify-content: space-between;
}

.trend-heading strong {
  font-size: 18px;
}

.trend-value {
  font-size: 28px;
  font-weight: 750;
  color: #172033;
  letter-spacing: -0.04em;
}

.trend-chart {
  width: 100%;
  height: 166px;
  margin-top: 13px;
  overflow: visible;
}

.trend-chart line {
  stroke: #e8eef5;
  stroke-width: 1;
}

.trend-chart polyline {
  fill: none;
  stroke: #2563eb;
  stroke-width: 3;
  stroke-linecap: round;
  stroke-linejoin: round;
  vector-effect: non-scaling-stroke;
}

.trend-footer {
  gap: 8px;
  justify-content: space-between;
  font-size: 11px;
  color: #7b8aa0;
}

.legend-dot {
  display: inline-block;
  width: 7px;
  height: 7px;
  margin-right: 5px;
  border-radius: 50%;
}

.legend-dot-blue {
  background: #2563eb;
}

.freshness-state {
  gap: 9px;
  min-height: 52px;
  font-size: 20px;
}

.freshness-dot {
  width: 11px;
  height: 11px;
  background: #14b8a6;
  border-radius: 50%;
  box-shadow: 0 0 0 5px #d8f6ef;
}

.freshness-state.state-partial .freshness-dot {
  background: #f59e0b;
  box-shadow: 0 0 0 5px #fff1cf;
}

.freshness-state.state-stale .freshness-dot,
.freshness-state.state-unavailable .freshness-dot {
  background: #ef4444;
  box-shadow: 0 0 0 5px #ffe1e1;
}

.freshness-list {
  display: grid;
  gap: 8px;
  margin: 11px 0 0;
}

.freshness-list div {
  display: flex;
  gap: 12px;
  justify-content: space-between;
  padding-top: 8px;
  border-top: 1px solid #edf2f7;
}

.freshness-list dt {
  font-size: 12px;
  color: #7b8aa0;
}

.freshness-list dd {
  margin: 0;
  font-size: 12px;
  font-weight: 650;
  color: #334155;
  text-align: right;
}

.source-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 9px 18px;
}

.source-row {
  display: grid;
  grid-template-columns: minmax(90px, 1fr) auto;
  gap: 6px 10px;
  align-items: center;
  padding: 10px 0;
  border-bottom: 1px solid #edf2f7;
}

.source-name {
  gap: 8px;
  min-width: 0;
}

.source-name strong {
  overflow: hidden;
  text-overflow: ellipsis;
  font-size: 13px;
  white-space: nowrap;
}

.source-dot {
  flex: 0 0 auto;
  width: 8px;
  height: 8px;
  background: #94a3b8;
  border-radius: 50%;
}

.source-dot.state-fresh {
  background: #14b8a6;
}

.source-dot.state-partial {
  background: #f59e0b;
}

.source-dot.state-stale,
.source-dot.state-unavailable {
  background: #ef4444;
}

.source-time {
  grid-column: 1 / -1;
  overflow: hidden;
  text-overflow: ellipsis;
  font-size: 11px;
  color: #94a3b8;
  white-space: nowrap;
}

.loading-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 16px;
  max-width: none;
  margin: 0 auto;
}

.loading-card {
  height: 240px;
  background: linear-gradient(100deg, #fff 30%, #f3f7fb 45%, #fff 60%);
  background-size: 200% 100%;
  border: 1px solid #e4ebf3;
  border-radius: 14px;
  animation: skeleton 1.4s ease-in-out infinite;
}

.empty-panel {
  display: grid;
  place-items: center;
  min-height: 360px;
  padding: 46px 24px;
  text-align: center;
  background: #fff;
  border: 1px solid var(--dashboard-border);
  border-radius: 14px;
  box-shadow: 0 8px 25px #1e293b0a;
}

.empty-panel strong {
  margin-top: 16px;
  font-size: 20px;
  color: #334155;
}

.empty-panel p {
  margin: 7px 0 18px;
  font-size: 13px;
  color: var(--dashboard-muted);
}

.empty-orbit {
  display: grid;
  place-items: center;
  width: 64px;
  height: 64px;
  border: 2px solid #dbeafe;
  border-top-color: #2563eb;
  border-radius: 50%;
  animation: metric-ring-spin 2.8s linear infinite;
}

.empty-orbit span {
  width: 34px;
  height: 34px;
  border: 2px solid #ccfbf1;
  border-right-color: #14b8a6;
  border-radius: 50%;
  animation: metric-ring-spin 1.8s linear reverse infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

@keyframes metric-ring-spin {
  to {
    transform: rotate(360deg);
  }
}

@keyframes skeleton {
  0% {
    background-position: 200% 0;
  }

  100% {
    background-position: -200% 0;
  }
}

@media (prefers-reduced-motion: reduce) {
  .dashboard-button,
  .dashboard-widget,
  .widget-toggle {
    transition: none;
  }

  .is-spinning,
  .loading-card,
  .metric-donut::after,
  .empty-orbit,
  .empty-orbit span {
    animation: none;
  }
}

@media (max-width: 1180px) {
  .dashboard-header {
    flex-direction: column;
    align-items: flex-start;
  }

  .dashboard-actions {
    justify-content: flex-start;
  }

  .widget-grid {
    grid-template-columns: repeat(6, minmax(0, 1fr));
  }

  .dashboard-widget {
    grid-column: span min(var(--widget-span), 6);
  }

  .source-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 760px) {
  .monitoring-dashboard {
    padding: 20px 16px 34px;
  }

  .dashboard-title-row h1 {
    font-size: 24px;
  }

  .dashboard-heading p {
    margin-left: 0;
  }

  .last-read {
    flex-basis: 100%;
  }

  .widget-picker {
    flex-direction: column;
    gap: 8px;
    align-items: flex-start;
    padding: 12px;
  }

  .picker-scroller {
    width: 100%;
  }

  .widget-grid,
  .loading-grid {
    grid-template-columns: 1fr;
    gap: 12px;
  }

  .dashboard-widget {
    grid-column: span 1;
  }

  .widget-rule {
    display: none;
  }

  .source-grid {
    grid-template-columns: 1fr;
  }

  .source-row {
    grid-template-columns: minmax(0, 1fr) auto;
  }
}
</style>
