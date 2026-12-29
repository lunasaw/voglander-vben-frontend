<script setup lang="ts">
import type { MonitoringApi } from '#/api/monitoring';

import { computed, onMounted, ref } from 'vue';

import { MonitoringApi as monitoringApi } from '#/api/monitoring';

defineOptions({ name: 'Analytics' });

const ranges = [
  { label: '15 分钟', value: '15m' },
  { label: '1 小时', value: '1h' },
  { label: '6 小时', value: '6h' },
  { label: '24 小时', value: '24h' },
  { label: '7 天', value: '7d' },
];
const range = ref('1h');
const report = ref<MonitoringApi.Dashboard>();
const pending = ref(false);
const failed = ref(false);
const selectedMetricKey = ref('device.online_rate');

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
const metricDescriptions: Record<string, string> = {
  'alarm.critical_count': '需要优先处理的高等级风险',
  'alarm.open_count': '当前仍在跟进的告警数量',
  'channel.online_rate': '已上线通道占全部通道的比例',
  'device.online_count': '当前可响应的设备数量',
  'device.online_rate': '已上线设备占全部设备的比例',
  'event.recent_count': '时间范围内采集到的事件数量',
  'media.session_count': '当前活跃的媒体会话数量',
  'zlm.node_health_rate': 'ZLMediaKit 节点健康比例',
};
const metricKeys = [
  'device.online_rate',
  'device.online_count',
  'channel.online_rate',
  'media.session_count',
  'zlm.node_health_rate',
  'alarm.open_count',
  'alarm.critical_count',
  'event.recent_count',
];
const primaryMetricKeys = [
  'device.online_rate',
  'channel.online_rate',
  'media.session_count',
  'alarm.open_count',
];
const trendMetricKeys = [
  'device.online_rate',
  'channel.online_rate',
  'media.session_count',
];
const sourceLabels: Record<string, string> = {
  alarm: '告警服务',
  channel: '通道服务',
  database: '数据库',
  device: '设备接入',
  event: '事件流',
  redis: '缓存服务',
  zlm: '媒体节点',
};
const statusLabels: Record<MonitoringApi.MetricState, string> = {
  FRESH: '新鲜',
  PARTIAL: '部分可用',
  STALE: '已过期',
  UNKNOWN: '未知',
  UNAVAILABLE: '不可用',
};
const statusClasses: Record<MonitoringApi.MetricState, string> = {
  FRESH: 'is-fresh',
  PARTIAL: 'is-partial',
  STALE: 'is-stale',
  UNKNOWN: 'is-unknown',
  UNAVAILABLE: 'is-unavailable',
};

const orderedMetrics = computed(() =>
  [...(report.value?.metrics ?? [])].toSorted((left, right) => {
    const leftIndex = metricKeys.indexOf(left.metricKey);
    const rightIndex = metricKeys.indexOf(right.metricKey);
    return (
      (leftIndex === -1 ? metricKeys.length : leftIndex) -
      (rightIndex === -1 ? metricKeys.length : rightIndex)
    );
  }),
);
const trendByMetric = computed(
  () =>
    new Map(
      (report.value?.trends ?? []).map((trend) => [trend.metricKey, trend]),
    ),
);
const freshnessClass = computed(() =>
  report.value ? statusClasses[report.value.freshness.state] : 'is-unknown',
);
const freshnessLabel = computed(() =>
  report.value ? statusLabels[report.value.freshness.state] : '等待数据',
);
const sourceCount = computed(() => report.value?.sources.length ?? 0);
const staleSourceCount = computed(
  () =>
    report.value?.sources.filter((source) => source.state !== 'FRESH').length ??
    0,
);
const sampleLabel = computed(
  () =>
    ({
      '15m': '最近 15 分钟',
      '1h': '最近 1 小时',
      '6h': '最近 6 小时',
      '7d': '最近 7 天',
    })[range.value] ?? '最近 24 小时',
);
const selectedMetric = computed(() => metricByKey(selectedMetricKey.value));
const attentionItems = computed(() =>
  orderedMetrics.value
    .filter(
      (metric) =>
        metric.state !== 'FRESH' ||
        (metric.metricKey.startsWith('alarm.') && (metric.value ?? 0) > 0),
    )
    .slice(0, 3),
);

function metricByKey(metricKey: string) {
  return report.value?.metrics.find((metric) => metric.metricKey === metricKey);
}
function displayValue(metric: MonitoringApi.Metric | undefined) {
  if (!metric || metric.value === null || metric.value === undefined)
    return '暂无数据';
  if (metric.valueType === 'PERCENT')
    return `${metric.value.toFixed(1)}${metric.unit}`;
  return `${metric.value}${metric.unit ? ` ${metric.unit}` : ''}`;
}
function metricValueByKey(metricKey: string) {
  return displayValue(metricByKey(metricKey));
}
function metricPercent(metricKey: string) {
  const value = metricByKey(metricKey)?.value;
  if (value === null || value === undefined) return 0;
  return Math.max(0, Math.min(100, Number(value)));
}
function ringStyle(metricKey: string) {
  return { '--ring-progress': `${metricPercent(metricKey)}%` };
}
function metricLabel(metricKey: string) {
  return (
    metricLabels[metricKey] ?? metricByKey(metricKey)?.displayName ?? metricKey
  );
}
function metricDescription(metricKey: string) {
  return metricDescriptions[metricKey] ?? '系统运行指标';
}
function formatTime(value: null | number | undefined) {
  if (!value) return '未记录';
  return new Intl.DateTimeFormat('zh-CN', {
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    month: '2-digit',
  }).format(new Date(value));
}
function formatDelay(value: null | number | undefined) {
  if (value === null || value === undefined) return '未获取';
  return value < 1000 ? `${value} ms` : `${(value / 1000).toFixed(1)} 秒`;
}
function trendPoints(metricKey: string) {
  return (trendByMetric.value.get(metricKey)?.points ?? []).slice(-48);
}
function trendPolyline(metricKey: string, closed = false) {
  const points = trendPoints(metricKey);
  const values = points
    .map((point) => point.value)
    .filter((value): value is number => value !== null);
  if (values.length === 0) return '';
  const min = Math.min(...values);
  const span = Math.max(Math.max(...values) - min, 1);
  const fallback = values.at(-1);
  if (fallback === undefined) return '';
  const coordinates = points.map((point, index) => {
    const value = point.value ?? fallback;
    const x = points.length === 1 ? 50 : (index / (points.length - 1)) * 100;
    return `${x.toFixed(2)},${(34 - ((value - min) / span) * 26).toFixed(2)}`;
  });
  return closed
    ? `${coordinates.join(' ')} 100,40 0,40`
    : coordinates.join(' ');
}
function trendDelta(metricKey: string) {
  const values = trendPoints(metricKey)
    .map((point) => point.value)
    .filter((value): value is number => value !== null);
  if (values.length < 2) return '趋势样本不足';
  const first = values[0];
  const last = values.at(-1);
  if (first === undefined || last === undefined) return '趋势样本不足';
  const delta = last - first;
  return metricByKey(metricKey)?.valueType === 'PERCENT'
    ? `较起点 ${delta >= 0 ? '+' : ''}${delta.toFixed(1)}%`
    : `较起点 ${delta >= 0 ? '+' : ''}${delta}`;
}
function sourceDisplayName(source: string) {
  return sourceLabels[source] ?? source;
}
function changeRange(value: string) {
  if (value === range.value) return;
  range.value = value;
  void loadDashboard();
}
async function loadDashboard() {
  pending.value = true;
  failed.value = false;
  try {
    report.value = await monitoringApi.getDashboard({
      metricKeys: metricKeys.join(','),
      range: range.value,
      scope: 'SYSTEM',
    });
  } catch {
    failed.value = true;
  } finally {
    pending.value = false;
  }
}
onMounted(loadDashboard);
</script>

<template>
  <main class="analytics-page" aria-labelledby="monitoring-heading">
    <div class="analytics-shell">
      <header class="analytics-header">
        <div class="analytics-heading">
          <span class="analytics-eyebrow">ANALYTICS / SYSTEM</span>
          <div class="analytics-title-row">
            <h1 id="monitoring-heading">系统监控</h1>
            <span class="freshness-chip" :class="freshnessClass"><span class="status-dot"></span>{{ freshnessLabel }}</span>
          </div>
          <p>先看设备在线率，再把通道、媒体和告警放在同一条运行脉络里。</p>
        </div>
        <div class="analytics-header-meta">
          <span>最后同步</span><strong>{{ formatTime(report?.freshness.dataAt) }}</strong><button
            type="button"
            class="refresh-button"
            :disabled="pending"
            aria-label="刷新监控数据"
            @click="loadDashboard"
          >
            <svg
              class="refresh-icon"
              :class="{ 'is-spinning': pending }"
              viewBox="0 0 20 20"
              aria-hidden="true"
            >
              <path
                d="M16.4 8.1A6.6 6.6 0 1 0 17 12"
                fill="none"
                stroke="currentColor"
                stroke-width="1.8"
                stroke-linecap="round"
              />
              <path
                d="M16.3 4.9v3.8h-3.8"
                fill="none"
                stroke="currentColor"
                stroke-width="1.8"
                stroke-linecap="round"
                stroke-linejoin="round"
              /></svg>{{ pending ? '读取中' : '刷新' }}
          </button>
        </div>
      </header>

      <div
        v-if="pending && !report"
        class="analytics-loading"
        role="status"
        aria-live="polite"
      >
        <span class="loading-orbit"></span>
        <div>
          <strong>正在读取运行快照</strong><span>同步设备、通道和媒体节点的最新状态</span>
        </div>
      </div>
      <template v-else-if="report">
        <div class="range-toolbar">
          <div class="range-control" role="group" aria-label="监控时间范围">
            <button
              v-for="item in ranges"
              :key="item.value"
              type="button"
              class="range-option"
              :class="{ 'is-active': range === item.value }"
              :aria-pressed="range === item.value"
              @click="changeRange(item.value)"
            >
              {{ item.label }}
            </button>
          </div>
          <span class="range-caption"><span class="live-dot"></span>{{ sampleLabel }} ·
            {{ sourceCount }} 个数据源</span>
        </div>

        <section class="overview-grid" aria-label="运行概览">
          <article class="hero-card">
            <div class="hero-card-head">
              <div>
                <span class="section-kicker">RUNNING OVERVIEW</span>
                <h2>设备在线率</h2>
              </div>
              <span class="hero-state" :class="freshnessClass">{{
                freshnessLabel
              }}</span>
            </div>
            <div class="hero-card-body">
              <div class="hero-value-block">
                <strong class="hero-value">{{
                  metricValueByKey('device.online_rate')
                }}</strong><span>当前可响应设备占比</span>
                <p>{{ metricDescription('device.online_rate') }}</p>
              </div>
              <div class="hero-visual">
                <div
                  class="hero-ring"
                  :style="ringStyle('device.online_rate')"
                  aria-label="设备在线率圆环图"
                >
                  <span class="hero-ring-orbit" aria-hidden="true"></span>
                  <div class="hero-ring-inner">
                    <strong>{{ metricValueByKey('device.online_rate') }}</strong><span>设备在线率</span>
                  </div>
                </div>
                <div class="hero-mini-chart" aria-label="设备在线率趋势">
                  <div class="hero-mini-head">
                    <span>运行趋势</span><strong>{{ trendDelta('device.online_rate') }}</strong>
                  </div>
                  <svg
                    viewBox="0 0 100 40"
                    preserveAspectRatio="none"
                    role="img"
                  >
                    <defs>
                      <linearGradient
                        id="hero-chart-fill"
                        x1="0"
                        x2="0"
                        y1="0"
                        y2="1"
                      >
                        <stop
                          offset="0"
                          stop-color="#818cf8"
                          stop-opacity="0.36"
                        />
                        <stop
                          offset="1"
                          stop-color="#818cf8"
                          stop-opacity="0"
                        />
                      </linearGradient>
                    </defs>
                    <line
                      x1="0"
                      y1="12"
                      x2="100"
                      y2="12"
                      class="chart-gridline"
                    />
                    <line
                      x1="0"
                      y1="26"
                      x2="100"
                      y2="26"
                      class="chart-gridline"
                    />
                    <polygon
                      :points="trendPolyline('device.online_rate', true)"
                      fill="url(#hero-chart-fill)"
                    />
                    <polyline
                      :points="trendPolyline('device.online_rate')"
                      class="hero-line"
                    /></svg><span
                    v-if="!trendPoints('device.online_rate').length"
                    class="chart-empty"
                    >暂无趋势采样</span>
                  <div class="hero-chart-labels">
                    <span>起点</span><span>现在</span>
                  </div>
                </div>
              </div>
            </div>
            <div class="hero-card-foot">
              <span>最近观测 {{ formatTime(report.freshness.dataAt) }}</span><strong>{{ trendDelta('device.online_rate') }}</strong>
            </div>
          </article>
          <aside class="snapshot-card">
            <div class="snapshot-card-head">
              <div>
                <span class="section-kicker">LIVE SNAPSHOT</span>
                <h2>当前快照</h2>
              </div>
              <span class="snapshot-time">{{
                formatDelay(report.freshness.delayMs)
              }}</span>
            </div>
            <div class="snapshot-main">
              <span>数据状态</span><strong>{{ freshnessLabel }}</strong>
              <p>
                {{
                  freshnessLabel === '新鲜'
                    ? '核心来源都在正常上报。'
                    : '部分来源需要继续核对。'
                }}
              </p>
            </div>
            <div class="snapshot-stats">
              <div>
                <span>严重告警</span><strong>{{ metricValueByKey('alarm.critical_count') }}</strong>
              </div>
              <div>
                <span>未关闭告警</span><strong>{{ metricValueByKey('alarm.open_count') }}</strong>
              </div>
              <div>
                <span>媒体会话</span><strong>{{ metricValueByKey('media.session_count') }}</strong>
              </div>
            </div>
          </aside>
        </section>

        <section class="kpi-section" aria-labelledby="kpi-heading">
          <div class="section-heading">
            <div>
              <span class="section-kicker">KEY METRICS</span>
              <h2 id="kpi-heading">关键指标</h2>
            </div>
            <span class="section-count">点击卡片查看趋势</span>
          </div>
          <div class="kpi-grid">
            <button
              v-for="metricKey in primaryMetricKeys"
              :key="metricKey"
              type="button"
              class="kpi-card"
              :class="{ 'is-selected': selectedMetricKey === metricKey }"
              @click="selectedMetricKey = metricKey"
            >
              <div class="kpi-card-head">
                <span class="kpi-name">{{ metricLabel(metricKey) }}</span><span
                  class="kpi-status"
                  :class="
                    statusClasses[metricByKey(metricKey)?.state ?? 'UNKNOWN']
                  "
                  ><span class="status-dot"></span>{{
                    statusLabels[metricByKey(metricKey)?.state ?? 'UNKNOWN']
                  }}</span>
              </div>
              <strong class="kpi-value">{{
                metricValueByKey(metricKey)
              }}</strong>
              <div class="kpi-card-foot">
                <span>{{ metricDescription(metricKey) }}</span><span>{{
                  sourceDisplayName(metricByKey(metricKey)?.source ?? '')
                }}</span>
              </div>
              <svg
                class="kpi-sparkline"
                viewBox="0 0 100 26"
                preserveAspectRatio="none"
                aria-hidden="true"
              >
                <polyline :points="trendPolyline(metricKey)" />
              </svg>
            </button>
          </div>
        </section>

        <section class="analysis-grid" aria-label="趋势分析与关注事项">
          <article class="trend-panel">
            <div class="panel-heading">
              <div>
                <span class="section-kicker">TREND ANALYSIS</span>
                <h2>运行趋势</h2>
                <p>切换指标，查看当前时间范围内的变化。</p>
              </div>
              <div class="trend-picker" role="group" aria-label="趋势指标">
                <button
                  v-for="metricKey in trendMetricKeys"
                  :key="metricKey"
                  type="button"
                  :class="{ 'is-active': selectedMetricKey === metricKey }"
                  @click="selectedMetricKey = metricKey"
                >
                  {{ metricLabel(metricKey) }}
                </button>
              </div>
            </div>
            <div class="trend-summary">
              <div>
                <span>{{ metricLabel(selectedMetricKey) }}</span><strong>{{ displayValue(selectedMetric) }}</strong>
              </div>
              <span
                class="trend-delta"
                :class="statusClasses[selectedMetric?.state ?? 'UNKNOWN']"
                >{{ trendDelta(selectedMetricKey) }}</span>
            </div>
            <div class="trend-chart-wrap">
              <svg
                class="trend-chart"
                viewBox="0 0 100 44"
                preserveAspectRatio="none"
                role="img"
                aria-label="指标趋势图"
              >
                <line x1="0" y1="8" x2="100" y2="8" class="chart-gridline" />
                <line x1="0" y1="22" x2="100" y2="22" class="chart-gridline" />
                <line x1="0" y1="36" x2="100" y2="36" class="chart-gridline" />
                <polygon
                  :points="trendPolyline(selectedMetricKey, true)"
                  class="trend-area"
                />
                <polyline
                  :points="trendPolyline(selectedMetricKey)"
                  class="trend-line"
                />
              </svg>
              <div class="trend-axis">
                <span>范围开始</span><span>{{ sampleLabel }}</span><span>现在</span>
              </div>
            </div>
          </article>
          <aside class="attention-panel">
            <div class="panel-heading compact">
              <div>
                <span class="section-kicker">ATTENTION QUEUE</span>
                <h2>关注队列</h2>
              </div>
              <span class="attention-count">{{ attentionItems.length }}</span>
            </div>
            <div v-if="!attentionItems.length" class="attention-empty">
              <span class="empty-mark">✓</span><strong>当前没有待处理指标</strong>
              <p>所有已接入来源都在正常上报。</p>
            </div>
            <div v-else class="attention-list">
              <button
                v-for="metric in attentionItems"
                :key="metric.metricKey"
                type="button"
                class="attention-item"
                @click="selectedMetricKey = metric.metricKey"
              >
                <span
                  class="attention-icon"
                  :class="statusClasses[metric.state]"
                  >!</span><span class="attention-copy"><strong>{{ metricLabel(metric.metricKey) }}</strong><small>{{
                    metric.reason ?? metricDescription(metric.metricKey)
                  }}</small></span><span class="attention-value">{{ displayValue(metric) }}</span>
              </button>
            </div>
            <div class="sources-module">
              <div class="sources-heading">
                <span>数据源状态</span><strong>{{ sourceCount }} 个</strong>
              </div>
              <div class="source-pills">
                <span
                  v-for="source in report.sources"
                  :key="source.source"
                  class="source-pill"
                  :class="statusClasses[source.state]"
                  ><span class="status-dot"></span>{{ sourceDisplayName(source.source) }}</span>
              </div>
              <p>
                {{
                  staleSourceCount
                    ? `${staleSourceCount} 个来源需要继续核对。`
                    : '所有来源都在正常上报。'
                }}
              </p>
            </div>
          </aside>
        </section>

        <section class="signals-section" aria-labelledby="signals-heading">
          <div class="section-heading">
            <div>
              <span class="section-kicker">FULL SIGNALS</span>
              <h2 id="signals-heading">系统信号</h2>
            </div>
            <span class="section-count">{{ orderedMetrics.length }} 个指标 · {{ sampleLabel }}</span>
          </div>
          <div class="signal-grid">
            <button
              v-for="metric in orderedMetrics"
              :key="metric.metricKey"
              type="button"
              class="signal-card"
              :class="{ 'is-selected': selectedMetricKey === metric.metricKey }"
              @click="selectedMetricKey = metric.metricKey"
            >
              <div class="signal-card-head">
                <span class="signal-name"><span
                    class="signal-dot"
                    :class="statusClasses[metric.state]"
                  ></span>{{ metricLabel(metric.metricKey) }}</span><span class="signal-source">{{
                  sourceDisplayName(metric.source)
                }}</span>
              </div>
              <div class="signal-value-row">
                <strong>{{ displayValue(metric) }}</strong><span
                  class="signal-status"
                  :class="statusClasses[metric.state]"
                  >{{ statusLabels[metric.state] }}</span>
              </div>
              <p>{{ metricDescription(metric.metricKey) }}</p>
              <div class="signal-meta">
                <span>观测 {{ formatTime(metric.observedAt) }}</span><span>{{ trendDelta(metric.metricKey) }}</span>
              </div>
            </button>
          </div>
        </section>
      </template>

      <section v-else-if="!pending" class="analytics-empty" role="status">
        <span class="empty-orbit"></span><strong>暂无监控数据</strong>
        <p>当前监控数据不可用，请稍后重新读取。</p>
        <button
          type="button"
          class="refresh-button"
          aria-label="重新读取监控数据"
          @click="loadDashboard"
        >
          重新读取
        </button>
      </section>
    </div>
  </main>
</template>

<style scoped>
.analytics-page {
  --canvas: #f6f7fb;
  --surface: #fff;
  --surface-soft: #f9faff;
  --ink: #151827;
  --ink-soft: #323648;
  --muted: #7d8497;
  --muted-strong: #5e667b;
  --line: #e7e9f0;
  --line-strong: #dcdfea;
  --accent: #5b5ce2;
  --accent-soft: #eeefff;
  --accent-pale: #f5f5ff;
  --teal: #16866f;
  --teal-soft: #e3f5ef;
  --amber: #b27821;
  --amber-soft: #fff3df;
  --coral: #d95862;
  --coral-soft: #ffebed;

  min-height: 100%;
  padding: 24px 24px 52px;
  color: var(--ink);
  background: var(--canvas);
}

.analytics-shell {
  width: 100%;
  margin: 0 auto;
}

.analytics-header {
  display: flex;
  gap: 28px;
  align-items: flex-end;
  justify-content: space-between;
  padding: 9px 0 22px;
  border-bottom: 1px solid var(--line-strong);
}

.analytics-eyebrow,
.section-kicker {
  display: block;
  font-size: 10px;
  font-weight: 800;
  line-height: 1.2;
  color: var(--muted);
  text-transform: uppercase;
  letter-spacing: 0.14em;
}

.analytics-title-row {
  display: flex;
  gap: 13px;
  align-items: center;
  margin-top: 9px;
}

.analytics-title-row h1 {
  margin: 0;
  font-size: clamp(28px, 2.45vw, 34px);
  font-weight: 760;
  line-height: 1;
  color: var(--ink);
  letter-spacing: -0.05em;
}

.analytics-heading p {
  margin: 11px 0 0;
  font-size: 14px;
  line-height: 1.5;
  color: var(--muted-strong);
}

.freshness-chip,
.hero-state,
.kpi-status,
.trend-delta {
  display: inline-flex;
  gap: 6px;
  align-items: center;
  white-space: nowrap;
}

.freshness-chip {
  padding: 6px 10px;
  font-size: 11px;
  font-weight: 750;
  border-radius: 999px;
}

.freshness-chip.is-fresh,
.hero-state.is-fresh,
.kpi-status.is-fresh,
.trend-delta.is-fresh {
  color: var(--teal);
  background: var(--teal-soft);
}

.freshness-chip.is-partial,
.freshness-chip.is-stale,
.hero-state.is-partial,
.hero-state.is-stale,
.kpi-status.is-partial,
.kpi-status.is-stale,
.trend-delta.is-partial,
.trend-delta.is-stale {
  color: var(--amber);
  background: var(--amber-soft);
}

.freshness-chip.is-unknown,
.hero-state.is-unknown,
.kpi-status.is-unknown,
.trend-delta.is-unknown {
  color: var(--muted-strong);
  background: #eef0f5;
}

.freshness-chip.is-unavailable,
.hero-state.is-unavailable,
.kpi-status.is-unavailable,
.trend-delta.is-unavailable {
  color: var(--coral);
  background: var(--coral-soft);
}

.status-dot {
  flex: 0 0 6px;
  width: 6px;
  height: 6px;
  background: currentcolor;
  border-radius: 50%;
}

.analytics-header-meta {
  display: flex;
  gap: 9px;
  align-items: center;
  font-size: 11px;
  color: var(--muted);
}

.analytics-header-meta strong {
  font-size: 12px;
  font-weight: 700;
  color: var(--ink-soft);
}

.refresh-button,
.alert-action {
  display: inline-flex;
  gap: 7px;
  align-items: center;
  justify-content: center;
  min-height: 36px;
  padding: 0 13px;
  font-size: 12px;
  font-weight: 700;
  color: var(--ink-soft);
  cursor: pointer;
  background: var(--surface);
  border: 1px solid var(--line-strong);
  border-radius: 9px;
  transition:
    border-color 160ms ease,
    color 160ms ease,
    background 160ms ease,
    transform 160ms ease;
}

.refresh-button:hover:not(:disabled),
.alert-action:hover {
  color: var(--accent);
  background: var(--accent-pale);
  border-color: #b9baf0;
}

.refresh-button:active:not(:disabled) {
  transform: translateY(1px);
}

.refresh-button:disabled {
  cursor: wait;
  opacity: 0.65;
}

.refresh-icon {
  width: 16px;
  height: 16px;
}

.refresh-icon.is-spinning {
  animation: spin 900ms linear infinite;
}

.range-toolbar {
  display: flex;
  gap: 16px;
  align-items: center;
  justify-content: space-between;
  margin: 18px 0 17px;
}

.range-control {
  display: inline-flex;
  padding: 3px;
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 10px;
}

.range-option {
  min-height: 30px;
  padding: 0 12px;
  font-size: 11px;
  color: var(--muted);
  cursor: pointer;
  background: transparent;
  border: 0;
  border-radius: 7px;
  transition:
    background 160ms ease,
    color 160ms ease,
    box-shadow 160ms ease;
}

.range-option:hover {
  color: var(--accent);
  background: var(--accent-pale);
}

.range-option.is-active {
  color: #fff;
  background: var(--accent);
  box-shadow: 0 3px 9px rgb(91 92 226 / 24%);
}

.range-caption {
  display: inline-flex;
  gap: 7px;
  align-items: center;
  font-size: 11px;
  color: var(--muted);
}

.live-dot {
  width: 7px;
  height: 7px;
  background: var(--teal);
  border-radius: 50%;
  box-shadow: 0 0 0 4px var(--teal-soft);
}

.overview-grid {
  display: grid;
  grid-template-columns: minmax(0, 1.55fr) minmax(300px, 0.75fr);
  gap: 17px;
}

.hero-card,
.snapshot-card,
.kpi-card,
.trend-panel,
.attention-panel {
  background: var(--surface);
  border: 1px solid var(--line);
  box-shadow: 0 8px 24px rgb(30 34 66 / 3%);
}

.hero-card {
  overflow: hidden;
  color: var(--ink);
  background: var(--surface);
  border-radius: 18px;
}

.hero-card-head,
.hero-card-body,
.hero-card-foot {
  position: relative;
  z-index: 1;
}

.hero-card-head {
  display: flex;
  gap: 16px;
  align-items: flex-start;
  justify-content: space-between;
  padding: 23px 25px 0;
}

.hero-card .section-kicker {
  color: var(--muted);
}

.hero-card h2 {
  margin: 8px 0 0;
  font-size: 20px;
  font-weight: 720;
  color: var(--ink);
  letter-spacing: -0.035em;
}

.hero-state {
  padding: 5px 9px;
  font-size: 10px;
  font-weight: 750;
}

.hero-state.is-fresh {
  color: var(--teal);
  background: var(--teal-soft);
}

.hero-state.is-partial,
.hero-state.is-stale {
  color: var(--amber);
  background: var(--amber-soft);
}

.hero-state.is-unknown {
  color: var(--muted-strong);
  background: #eef0f5;
}

.hero-state.is-unavailable {
  color: var(--coral);
  background: var(--coral-soft);
}

.hero-card-body {
  display: grid;
  grid-template-columns: minmax(170px, 0.72fr) minmax(360px, 1.3fr);
  gap: 28px;
  align-items: center;
  min-height: 184px;
  padding: 14px 25px 6px;
}

.hero-value-block > span {
  display: block;
  font-size: 12px;
  color: var(--muted-strong);
}

.hero-value {
  display: block;
  margin: 2px 0 7px;
  font-size: clamp(38px, 3.7vw, 54px);
  font-weight: 780;
  line-height: 0.98;
  color: var(--ink);
  letter-spacing: -0.075em;
}

.hero-value-block p {
  max-width: 210px;
  margin: 13px 0 0;
  font-size: 11px;
  line-height: 1.45;
  color: var(--muted);
}

.hero-visual {
  display: flex;
  gap: 24px;
  align-items: center;
  justify-content: flex-end;
  min-width: 0;
}

.hero-ring {
  position: relative;
  display: grid;
  flex: 0 0 142px;
  place-items: center;
  width: 142px;
  height: 142px;
  background: conic-gradient(
    var(--accent) 0 var(--ring-progress),
    #edf0f6 var(--ring-progress) 100%
  );
  border-radius: 50%;
  box-shadow: 0 10px 22px rgb(91 92 226 / 12%);
}

.hero-ring::before {
  position: absolute;
  inset: 11px;
  content: '';
  background: var(--surface);
  border-radius: 50%;
  box-shadow: inset 0 0 0 1px var(--line);
}

.hero-ring-orbit {
  position: absolute;
  inset: 4px;
  border: 1px dashed rgb(91 92 226 / 34%);
  border-radius: 50%;
  animation: ring-rotate 9s linear infinite;
}

.hero-ring-orbit::before {
  position: absolute;
  top: -3px;
  left: 50%;
  width: 7px;
  height: 7px;
  content: '';
  background: var(--accent);
  border: 2px solid var(--surface);
  border-radius: 50%;
  box-shadow: 0 0 0 3px var(--accent-soft);
  transform: translateX(-50%);
}

.hero-ring-inner {
  position: relative;
  z-index: 1;
  text-align: center;
}

.hero-ring-inner strong {
  display: block;
  font-size: 25px;
  font-weight: 780;
  color: var(--ink);
  letter-spacing: -0.06em;
}

.hero-ring-inner span {
  display: block;
  margin-top: 4px;
  font-size: 10px;
  color: var(--muted);
}

.hero-mini-chart {
  flex: 1;
  min-width: 0;
  padding: 8px 0 4px;
}

.hero-mini-head {
  display: flex;
  gap: 8px;
  align-items: center;
  justify-content: space-between;
  font-size: 10px;
  color: var(--muted);
}

.hero-mini-head strong {
  font-size: 10px;
  color: var(--accent);
}

.hero-mini-chart svg {
  display: block;
  width: 100%;
  height: 104px;
  margin-top: 7px;
  overflow: visible;
}

.chart-gridline {
  stroke: var(--line);
  stroke-width: 0.45;
  stroke-dasharray: 1.5 2;
}

.hero-line {
  fill: none;
  stroke: #99a1ff;
  stroke-width: 1.1;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.chart-empty {
  display: block;
  margin-top: -57px;
  font-size: 10px;
  color: var(--muted);
  text-align: center;
}

.hero-chart-labels,
.trend-axis {
  display: flex;
  justify-content: space-between;
  font-size: 10px;
  color: var(--muted);
}

.hero-card-foot {
  display: flex;
  gap: 12px;
  align-items: center;
  justify-content: space-between;
  padding: 15px 25px 17px;
  font-size: 11px;
  color: var(--muted);
  border-top: 1px solid var(--line);
}

.hero-card-foot strong {
  font-size: 11px;
  font-weight: 700;
  color: var(--accent);
}

.snapshot-card {
  display: flex;
  flex-direction: column;
  min-width: 0;
  padding: 22px 22px 18px;
  border-radius: 18px;
}

.snapshot-card-head,
.snapshot-card-head > div {
  display: flex;
  gap: 12px;
  align-items: flex-start;
  justify-content: space-between;
}

.snapshot-card h2 {
  margin: 8px 0 0;
  font-size: 20px;
  font-weight: 720;
  color: var(--ink);
  letter-spacing: -0.035em;
}

.snapshot-time {
  padding: 4px 7px;
  font-size: 10px;
  color: var(--muted);
  background: var(--surface-soft);
  border-radius: 6px;
}

.snapshot-main {
  padding: 15px 16px;
  margin-top: 25px;
  background: var(--accent-pale);
  border-radius: 12px;
}

.snapshot-main > span {
  display: block;
  font-size: 10px;
  font-weight: 750;
  color: #888ac5;
  text-transform: uppercase;
  letter-spacing: 0.08em;
}

.snapshot-main strong {
  display: block;
  margin-top: 6px;
  font-size: 24px;
  font-weight: 780;
  color: var(--accent);
  letter-spacing: -0.045em;
}

.snapshot-main p {
  margin: 5px 0 0;
  font-size: 11px;
  line-height: 1.4;
  color: #777aa9;
}

.snapshot-stats {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 12px;
  padding-top: 23px;
  margin-top: auto;
}

.snapshot-stats div {
  min-width: 0;
  padding-top: 12px;
  border-top: 1px solid var(--line);
}

.snapshot-stats span {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  font-size: 10px;
  color: var(--muted);
  white-space: nowrap;
}

.snapshot-stats strong {
  display: block;
  margin-top: 5px;
  overflow: hidden;
  text-overflow: ellipsis;
  font-size: 18px;
  font-weight: 750;
  color: var(--ink);
  white-space: nowrap;
}

.kpi-section {
  margin-top: 25px;
}

.section-heading,
.panel-heading {
  display: flex;
  gap: 16px;
  align-items: flex-end;
  justify-content: space-between;
}

.section-heading h2,
.panel-heading h2 {
  margin: 7px 0 0;
  font-size: 19px;
  font-weight: 750;
  color: var(--ink);
  letter-spacing: -0.035em;
}

.section-count {
  font-size: 11px;
  color: var(--muted);
}

.kpi-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 13px;
  margin-top: 13px;
}

.kpi-card {
  position: relative;
  min-width: 0;
  padding: 17px 17px 14px;
  color: inherit;
  text-align: left;
  cursor: pointer;
  border-radius: 14px;
  transition:
    border-color 160ms ease,
    background 160ms ease,
    transform 160ms ease,
    box-shadow 160ms ease;
}

.kpi-card:hover {
  background: #fdfdff;
  border-color: #c8c8f3;
  transform: translateY(-1px);
}

.kpi-card.is-selected {
  background: #fcfcff;
  border-color: #a8a8ed;
  box-shadow: 0 9px 22px rgb(91 92 226 / 8%);
}

.kpi-card-head {
  display: flex;
  gap: 8px;
  align-items: center;
  justify-content: space-between;
}

.kpi-name {
  overflow: hidden;
  text-overflow: ellipsis;
  font-size: 12px;
  font-weight: 720;
  color: var(--ink-soft);
  white-space: nowrap;
}

.kpi-status {
  padding: 4px 6px;
  font-size: 9px;
  font-weight: 750;
  border-radius: 999px;
}

.kpi-status.is-fresh {
  color: var(--teal);
  background: var(--teal-soft);
}

.kpi-status.is-partial,
.kpi-status.is-stale {
  color: var(--amber);
  background: var(--amber-soft);
}

.kpi-status.is-unknown {
  color: var(--muted-strong);
  background: #eef0f5;
}

.kpi-status.is-unavailable {
  color: var(--coral);
  background: var(--coral-soft);
}

.kpi-value {
  display: block;
  margin-top: 17px;
  font-size: 28px;
  font-weight: 780;
  line-height: 1;
  color: var(--ink);
  letter-spacing: -0.055em;
}

.kpi-card-foot {
  display: flex;
  gap: 10px;
  justify-content: space-between;
  margin-top: 13px;
  font-size: 10px;
  color: var(--muted);
}

.kpi-card-foot span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.kpi-card-foot span:last-child {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  color: var(--muted-strong);
}

.kpi-sparkline {
  display: block;
  width: 100%;
  height: 30px;
  margin-top: 12px;
  overflow: visible;
}

.kpi-sparkline polyline {
  fill: none;
  stroke: var(--accent);
  stroke-width: 1.1;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.analysis-grid {
  display: grid;
  grid-template-columns: minmax(0, 1.45fr) minmax(310px, 0.7fr);
  gap: 17px;
  margin-top: 17px;
}

.trend-panel,
.attention-panel {
  min-width: 0;
  padding: 22px;
  border-radius: 18px;
}

.panel-heading {
  align-items: flex-start;
}

.panel-heading p {
  margin: 7px 0 0;
  font-size: 11px;
  color: var(--muted);
}

.panel-heading.compact {
  align-items: center;
}

.trend-picker {
  display: flex;
  gap: 5px;
  padding: 3px;
  background: var(--surface-soft);
  border: 1px solid var(--line);
  border-radius: 9px;
}

.trend-picker button {
  min-height: 28px;
  padding: 0 9px;
  font-size: 10px;
  color: var(--muted);
  cursor: pointer;
  background: transparent;
  border: 0;
  border-radius: 6px;
}

.trend-picker button:hover {
  color: var(--accent);
}

.trend-picker button.is-active {
  font-weight: 700;
  color: var(--accent);
  background: var(--surface);
  box-shadow: 0 2px 7px rgb(30 34 66 / 6%);
}

.trend-summary {
  display: flex;
  gap: 15px;
  align-items: flex-end;
  justify-content: space-between;
  margin-top: 26px;
}

.trend-summary span {
  display: block;
  font-size: 11px;
  color: var(--muted);
}

.trend-summary strong {
  display: block;
  margin-top: 5px;
  font-size: 25px;
  font-weight: 780;
  color: var(--ink);
  letter-spacing: -0.05em;
}

.trend-delta {
  padding: 5px 8px;
  font-size: 10px;
  font-weight: 700;
  border-radius: 999px;
}

.trend-chart-wrap {
  margin-top: 13px;
}

.trend-chart {
  display: block;
  width: 100%;
  height: 210px;
  overflow: visible;
}

.trend-chart .chart-gridline {
  stroke: var(--line);
  stroke-dasharray: 1.5 2;
}

.trend-area {
  opacity: 0.8;
  fill: var(--accent-soft);
}

.trend-line {
  fill: none;
  stroke: var(--accent);
  stroke-width: 1.1;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.trend-axis {
  margin-top: 4px;
  color: var(--muted);
}

.attention-count {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 25px;
  height: 25px;
  font-size: 11px;
  font-weight: 750;
  color: var(--accent);
  background: var(--accent-soft);
  border-radius: 8px;
}

.attention-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  min-height: 196px;
  padding: 20px 10px;
  text-align: center;
}

.empty-mark {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  margin-bottom: 10px;
  font-size: 17px;
  font-weight: 800;
  color: var(--teal);
  background: var(--teal-soft);
  border-radius: 50%;
}

.attention-empty strong {
  font-size: 13px;
  color: var(--ink-soft);
}

.attention-empty p {
  margin: 6px 0 0;
  font-size: 11px;
  color: var(--muted);
}

.attention-list {
  display: grid;
  gap: 7px;
  margin-top: 21px;
}

.attention-item {
  display: grid;
  grid-template-columns: 26px minmax(0, 1fr) auto;
  gap: 9px;
  align-items: center;
  width: 100%;
  padding: 10px 0;
  color: inherit;
  text-align: left;
  cursor: pointer;
  background: transparent;
  border: 0;
  border-bottom: 1px solid var(--line);
}

.attention-item:hover .attention-copy strong {
  color: var(--accent);
}

.attention-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  font-size: 11px;
  font-weight: 800;
  border-radius: 7px;
}

.attention-icon.is-fresh {
  color: var(--teal);
  background: var(--teal-soft);
}

.attention-icon.is-partial,
.attention-icon.is-stale {
  color: var(--amber);
  background: var(--amber-soft);
}

.attention-icon.is-unknown {
  color: var(--muted-strong);
  background: #eef0f5;
}

.attention-icon.is-unavailable {
  color: var(--coral);
  background: var(--coral-soft);
}

.attention-copy {
  min-width: 0;
}

.attention-copy strong,
.attention-copy small {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.attention-copy strong {
  font-size: 11px;
  color: var(--ink-soft);
}

.attention-copy small {
  margin-top: 3px;
  font-size: 10px;
  color: var(--muted);
}

.attention-value {
  font-size: 12px;
  font-weight: 750;
  color: var(--ink);
}

.sources-module {
  padding-top: 16px;
  margin-top: 18px;
  border-top: 1px solid var(--line);
}

.sources-heading {
  display: flex;
  gap: 12px;
  align-items: center;
  justify-content: space-between;
  font-size: 11px;
  font-weight: 700;
  color: var(--ink-soft);
}

.sources-heading strong {
  font-size: 10px;
  font-weight: 500;
  color: var(--muted);
}

.source-pills {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 11px;
}

.source-pill {
  display: inline-flex;
  gap: 5px;
  align-items: center;
  padding: 5px 7px;
  font-size: 10px;
  color: var(--muted-strong);
  background: var(--surface-soft);
  border-radius: 6px;
}

.source-pill.is-fresh {
  color: var(--teal);
  background: var(--teal-soft);
}

.source-pill.is-partial,
.source-pill.is-stale {
  color: var(--amber);
  background: var(--amber-soft);
}

.source-pill.is-unknown {
  color: var(--muted-strong);
  background: #eef0f5;
}

.source-pill.is-unavailable {
  color: var(--coral);
  background: var(--coral-soft);
}

.sources-module p {
  margin: 10px 0 0;
  font-size: 10px;
  color: var(--muted);
}

.monitoring-alert {
  display: flex;
  gap: 12px;
  align-items: center;
  padding: 14px 16px;
  margin-top: 18px;
  color: #936a22;
  background: #fff9ee;
  border: 1px solid #f1d6aa;
  border-radius: 14px;
}

.alert-symbol {
  display: inline-flex;
  flex: 0 0 25px;
  align-items: center;
  justify-content: center;
  width: 25px;
  height: 25px;
  font-size: 12px;
  font-weight: 800;
  color: #fff;
  background: #d99a2d;
  border-radius: 50%;
}

.monitoring-alert strong {
  font-size: 12px;
  color: #76541b;
}

.monitoring-alert p {
  margin: 3px 0 0;
  font-size: 11px;
  color: #a47a35;
}

.alert-action {
  min-height: 31px;
  margin-left: auto;
  font-size: 11px;
  color: #8c651d;
  background: #fffdf8;
  border-color: #ead49f;
}

.signals-section {
  margin-top: 17px;
}

.signal-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 13px;
  margin-top: 13px;
}

.signal-card {
  min-width: 0;
  padding: 16px 17px 14px;
  color: inherit;
  text-align: left;
  cursor: pointer;
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 14px;
  box-shadow: 0 8px 24px rgb(30 34 66 / 3%);
  transition:
    border-color 160ms ease,
    background 160ms ease,
    transform 160ms ease;
}

.signal-card:hover {
  background: #fdfdff;
  border-color: #c8c8f3;
  transform: translateY(-1px);
}

.signal-card.is-selected {
  background: #fcfcff;
  border-color: #a8a8ed;
}

.signal-card-head,
.signal-value-row,
.signal-meta {
  display: flex;
  gap: 10px;
  align-items: center;
  justify-content: space-between;
}

.signal-name {
  display: inline-flex;
  gap: 7px;
  align-items: center;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  font-size: 12px;
  font-weight: 720;
  color: var(--ink-soft);
  white-space: nowrap;
}

.signal-dot {
  flex: 0 0 7px;
  width: 7px;
  height: 7px;
  background: var(--muted);
  border-radius: 50%;
}

.signal-dot.is-fresh {
  background: var(--teal);
  box-shadow: 0 0 0 4px var(--teal-soft);
}

.signal-dot.is-partial,
.signal-dot.is-stale {
  background: var(--amber);
  box-shadow: 0 0 0 4px var(--amber-soft);
}

.signal-dot.is-unavailable {
  background: var(--coral);
  box-shadow: 0 0 0 4px var(--coral-soft);
}

.signal-source {
  overflow: hidden;
  text-overflow: ellipsis;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 9px;
  color: var(--muted);
  white-space: nowrap;
}

.signal-value-row {
  margin-top: 18px;
}

.signal-value-row strong {
  font-size: 24px;
  font-weight: 780;
  color: var(--ink);
  letter-spacing: -0.05em;
}

.signal-status {
  padding: 4px 6px;
  font-size: 9px;
  font-weight: 750;
  border-radius: 999px;
}

.signal-status.is-fresh {
  color: var(--teal);
  background: var(--teal-soft);
}

.signal-status.is-partial,
.signal-status.is-stale {
  color: var(--amber);
  background: var(--amber-soft);
}

.signal-status.is-unknown {
  color: var(--muted-strong);
  background: #eef0f5;
}

.signal-status.is-unavailable {
  color: var(--coral);
  background: var(--coral-soft);
}

.signal-card p {
  min-height: 30px;
  margin: 8px 0 13px;
  overflow: hidden;
  text-overflow: ellipsis;
  font-size: 10px;
  line-height: 1.5;
  color: var(--muted);
}

.signal-meta {
  padding-top: 10px;
  font-size: 9px;
  color: var(--muted);
  border-top: 1px solid var(--line);
}

.signal-meta span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.signal-meta span:last-child {
  font-weight: 700;
  color: var(--accent);
}

.analytics-loading,
.analytics-empty {
  display: flex;
  gap: 14px;
  align-items: center;
  min-height: 140px;
  padding: 24px;
  margin-top: 18px;
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 17px;
}

.loading-orbit,
.empty-orbit {
  display: inline-flex;
  flex: 0 0 38px;
  width: 38px;
  height: 38px;
  border: 3px solid #e4e5ff;
  border-top-color: var(--accent);
  border-radius: 50%;
  animation: spin 1s linear infinite;
}

.analytics-loading strong {
  display: block;
  font-size: 13px;
  color: var(--ink-soft);
}

.analytics-loading span:not(.loading-orbit) {
  display: block;
  margin-top: 4px;
  font-size: 11px;
  color: var(--muted);
}

.analytics-empty {
  flex-direction: column;
  justify-content: center;
  text-align: center;
}

.analytics-empty .empty-orbit {
  margin-bottom: 1px;
  border-color: #e1e3ec;
  border-top-color: var(--muted);
  animation: none;
}

.analytics-empty strong {
  font-size: 13px;
  color: var(--ink-soft);
}

.analytics-empty p {
  margin: 5px 0 13px;
  font-size: 11px;
  color: var(--muted);
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

@keyframes ring-rotate {
  to {
    transform: rotate(360deg);
  }
}

@media (prefers-reduced-motion: reduce) {
  .range-option,
  .refresh-button,
  .kpi-card {
    transition: none;
  }

  .refresh-icon.is-spinning,
  .loading-orbit,
  .hero-ring-orbit {
    animation: none;
  }
}

@media (max-width: 1180px) {
  .overview-grid,
  .analysis-grid {
    grid-template-columns: 1fr;
  }

  .snapshot-card {
    min-height: 260px;
  }

  .kpi-grid,
  .signal-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 760px) {
  .analytics-page {
    padding: 20px 16px 36px;
  }

  .analytics-header {
    flex-direction: column;
    gap: 17px;
    align-items: flex-start;
    padding-top: 0;
  }

  .analytics-header-meta {
    justify-content: space-between;
    width: 100%;
  }

  .analytics-title-row {
    flex-direction: column;
    gap: 10px;
    align-items: flex-start;
  }

  .range-toolbar {
    flex-direction: column;
    align-items: flex-start;
  }

  .range-control {
    width: 100%;
    overflow-x: auto;
  }

  .range-option {
    flex: 1 0 auto;
    padding: 0 10px;
  }

  .range-caption {
    align-self: flex-end;
  }

  .hero-card-body {
    grid-template-columns: 1fr;
    gap: 16px;
    min-height: 0;
    padding-top: 20px;
  }

  .hero-visual {
    gap: 18px;
    justify-content: flex-start;
  }

  .hero-ring {
    flex-basis: 122px;
    width: 122px;
    height: 122px;
  }

  .hero-ring-inner strong {
    font-size: 22px;
  }

  .hero-mini-chart svg {
    height: 91px;
  }

  .hero-card-foot {
    flex-direction: column;
    gap: 7px;
    align-items: flex-start;
  }

  .kpi-grid,
  .signal-grid {
    gap: 10px;
  }

  .kpi-card {
    padding: 14px;
  }

  .kpi-card-head {
    flex-direction: column;
    gap: 7px;
    align-items: flex-start;
  }

  .trend-panel,
  .attention-panel {
    padding: 17px;
  }

  .panel-heading {
    flex-direction: column;
  }

  .trend-picker {
    width: 100%;
    overflow-x: auto;
  }

  .trend-picker button {
    flex: 0 0 auto;
  }

  .trend-chart {
    height: 155px;
  }
}

@media (max-width: 430px) {
  .analytics-title-row h1 {
    font-size: 28px;
  }

  .analytics-heading p {
    font-size: 13px;
  }

  .analytics-header-meta {
    flex-wrap: wrap;
    align-items: flex-end;
  }

  .analytics-header-meta .refresh-button {
    flex: 1 0 100%;
  }

  .range-caption {
    align-self: flex-start;
  }

  .hero-card-head,
  .hero-card-body,
  .hero-card-foot {
    padding-right: 18px;
    padding-left: 18px;
  }

  .hero-visual {
    gap: 14px;
  }

  .hero-ring {
    flex-basis: 106px;
    width: 106px;
    height: 106px;
  }

  .hero-ring::before {
    inset: 9px;
  }

  .hero-ring-inner strong {
    font-size: 19px;
  }

  .hero-ring-inner span {
    font-size: 9px;
  }

  .hero-mini-chart svg {
    height: 76px;
  }

  .snapshot-card {
    padding: 18px;
  }

  .snapshot-stats {
    gap: 8px;
  }

  .snapshot-stats strong {
    font-size: 16px;
  }

  .kpi-grid,
  .signal-grid {
    grid-template-columns: 1fr 1fr;
  }

  .kpi-value {
    font-size: 24px;
  }

  .kpi-card-foot {
    display: block;
  }

  .kpi-card-foot span {
    display: block;
  }

  .kpi-card-foot span + span {
    margin-top: 4px;
  }
}
</style>
