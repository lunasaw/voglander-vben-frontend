<script setup lang="ts">
import type {
  MonitoringDashboard as MonitoringDashboardData,
  MonitoringMetric,
  MonitoringRange,
} from '#/api/monitoring';

import { computed, onMounted, onUnmounted, ref } from 'vue';

import { getMonitoringDashboard } from '#/api/monitoring';

import StartupAnalysis from '../../system/startup-samples/index.vue';

const range = ref<MonitoringRange>('24h');
const dashboard = ref<MonitoringDashboardData>();
const loading = ref(false);
const error = ref('');
const timer = ref<ReturnType<typeof setInterval>>();
const fallback = ref(false);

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
const freshnessLabels: Record<string, string> = {
  FRESH: '数据新鲜',
  PARTIAL: '部分可用',
  STALE: '数据过期',
};

const cards = computed(() => dashboard.value?.metrics ?? []);
const freshnessLabel = computed(() => {
  return freshnessLabels[dashboard.value?.freshness.state ?? ''] ?? '暂无数据';
});

function label(metric: MonitoringMetric) {
  return metricLabels[metric.metricKey] ?? metric.displayName;
}

function stateLabel(state: string) {
  return (
    {
      FRESH: '新鲜',
      PARTIAL: '部分',
      STALE: '过期',
      UNKNOWN: '未知',
      UNAVAILABLE: '不可用',
    }[state] ?? state
  );
}

function valueLabel(metric: MonitoringMetric) {
  if (metric.value === null || metric.value === undefined) return '—';
  if (metric.valueType === 'PERCENT') return `${metric.value.toFixed(2)}%`;
  const value = metric.value.toLocaleString();
  return metric.unit ? `${value} ${metric.unit}` : value;
}

function timeLabel(timestamp: null | number) {
  return timestamp ? new Date(timestamp).toLocaleString() : '—';
}

async function load() {
  loading.value = true;
  error.value = '';
  fallback.value = false;
  try {
    dashboard.value = await getMonitoringDashboard({ range: range.value });
  } catch (error_) {
    error.value = error_ instanceof Error ? error_.message : '监控指标加载失败';
    fallback.value = true;
  } finally {
    loading.value = false;
  }
}

function changeRange(next: MonitoringRange) {
  range.value = next;
  load();
}

onMounted(() => {
  load();
  timer.value = setInterval(load, 30_000);
});

onUnmounted(() => {
  if (timer.value) clearInterval(timer.value);
});
</script>

<template>
  <main
    data-testid="monitoring-dashboard"
    class="monitoring-dashboard mx-auto max-w-7xl p-6"
  >
    <header class="mb-5 flex flex-wrap items-center justify-between gap-3">
      <div>
        <h1 class="text-2xl font-semibold">系统监控</h1>
        <p class="mt-1 text-sm text-muted-foreground">
          指标每 15 秒采样，页面每 30 秒刷新一次
        </p>
      </div>
      <div class="flex items-center gap-2 text-sm">
        <button
          v-for="option in [
            '15m',
            '1h',
            '6h',
            '24h',
            '7d',
          ] as MonitoringRange[]"
          :key="option"
          class="rounded-md border px-3 py-1.5 transition"
          :class="
            range === option
              ? 'border-primary bg-primary text-primary-foreground'
              : 'bg-background'
          "
          type="button"
          @click="changeRange(option)"
        >
          {{ option }}
        </button>
        <button
          class="rounded-md border px-3 py-1.5"
          type="button"
          :disabled="loading"
          @click="load"
        >
          {{ loading ? '刷新中' : '刷新' }}
        </button>
      </div>
    </header>

    <section
      v-if="error"
      class="mb-4 rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-800"
    >
      <strong>指标总览暂不可用</strong>
      <span class="ml-2">{{ error }}</span>
    </section>

    <template v-if="!fallback">
      <section
        class="mb-4 flex items-center justify-between rounded-lg border bg-card p-4"
      >
        <div>
          <div class="text-xs text-muted-foreground">当前数据状态</div>
          <div class="mt-1 text-lg font-medium">{{ freshnessLabel }}</div>
        </div>
        <div class="text-right text-xs text-muted-foreground">
          <div>
            最近采样 {{ timeLabel(dashboard?.freshness.dataAt ?? null) }}
          </div>
          <div>协议版本 {{ dashboard?.schemaVersion ?? '—' }}</div>
        </div>
      </section>

      <section class="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <article
          v-for="metric in cards"
          :key="metric.metricKey"
          class="rounded-lg border bg-card p-4 shadow-sm"
        >
          <div class="flex items-start justify-between gap-2">
            <span class="text-sm text-muted-foreground">{{
              label(metric)
            }}</span>
            <span
              class="rounded-full px-2 py-0.5 text-xs"
              :class="
                metric.state === 'FRESH'
                  ? 'bg-emerald-100 text-emerald-700'
                  : 'bg-amber-100 text-amber-700'
              "
            >
              {{ stateLabel(metric.state) }}
            </span>
          </div>
          <div class="mt-3 text-3xl font-semibold">
            {{ valueLabel(metric) }}
          </div>
          <div class="mt-2 text-xs text-muted-foreground">
            来源 {{ metric.source }} · {{ timeLabel(metric.observedAt) }}
          </div>
          <div v-if="metric.reason" class="mt-2 text-xs text-amber-700">
            {{ metric.reason }}
          </div>
        </article>
      </section>

      <section class="mt-6 rounded-lg border bg-card p-4">
        <div class="mb-3 flex items-center justify-between">
          <h2 class="font-medium">来源状态</h2>
          <span class="text-xs text-muted-foreground">展示数据可用性与新鲜度</span>
        </div>
        <div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div
            v-for="source in dashboard?.sources ?? []"
            :key="source.source"
            class="rounded-md bg-muted/40 p-3"
          >
            <div class="flex items-center justify-between">
              <span>{{ source.source }}</span><span class="text-xs">{{ stateLabel(source.state) }}</span>
            </div>
            <div class="mt-1 text-xs text-muted-foreground">
              {{ timeLabel(source.observedAt) }}
            </div>
            <div v-if="source.reason" class="mt-1 text-xs text-amber-700">
              {{ source.reason }}
            </div>
          </div>
        </div>
      </section>

      <section class="mt-6 rounded-lg border bg-card p-4">
        <div class="mb-3 flex items-center justify-between">
          <h2 class="font-medium">趋势快照</h2>
          <span class="text-xs text-muted-foreground">{{ range }}</span>
        </div>
        <div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div
            v-for="trend in dashboard?.trends ?? []"
            :key="trend.metricKey"
            class="rounded-md bg-muted/40 p-3"
          >
            <div class="text-sm">
              {{ metricLabels[trend.metricKey] ?? trend.metricKey }}
            </div>
            <div class="mt-2 flex items-end gap-1">
              <span
                v-for="point in trend.points.slice(-12)"
                :key="`${trend.metricKey}-${point.observedAt}`"
                class="h-8 flex-1 rounded-sm bg-primary/60"
                :title="`${point.value ?? '—'} · ${timeLabel(point.observedAt)}`"
              ></span>
            </div>
            <div class="mt-2 text-xs text-muted-foreground">
              {{ trend.points.length }} 个采样点
            </div>
          </div>
        </div>
      </section>
    </template>

    <section
      v-else
      class="rounded-lg border bg-card p-5 text-sm text-muted-foreground"
    >
      当前版本无法读取指标接口，正在展示旧启动分析页面。
      <StartupAnalysis class="mt-4" />
    </section>
  </main>
</template>
