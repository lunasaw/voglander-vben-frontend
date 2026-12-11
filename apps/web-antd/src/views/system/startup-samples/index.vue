<script setup lang="ts">
import type { StartupAnalysis } from './diagnostics';

import { computed, onBeforeUnmount, onMounted, ref } from 'vue';

import { Alert, Button, Skeleton } from 'ant-design-vue';
import { useRouter } from 'vue-router';

import { requestClient } from '#/api/request';

import { diagnosticsView } from './diagnostics';
import { serviceQueue, serviceStatusLabel } from './service-queue';
import { readVisionHistory, visionHistoryNote } from './vision-history';

defineOptions({ name: 'StartupSamples' });
const router = useRouter();
const report = ref<ReturnType<typeof diagnosticsView>>();
const visionHistory = ref<ReturnType<typeof readVisionHistory>>([]);
const pending = ref(false);
const failure = ref(false);
const ctl = new AbortController();
let refreshGeneration = 0;
const queue = computed(() => report.value && serviceQueue(report.value.rows));
const summaries = computed(
  () =>
    queue.value && [
      {
        label: '异常',
        count: queue.value.counts.attention,
        state: 'DOWN',
        hint: '不可用或部分异常',
      },
      {
        label: '待检查',
        count: queue.value.counts.pending,
        state: 'STARTING',
        hint: '待配置、启动中或未获取',
      },
      {
        label: '就绪',
        count: queue.value.counts.ready,
        state: 'UP',
        hint: '已通过检查',
      },
      {
        label: '已配置',
        count: queue.value.counts.configured,
        state: 'CONFIGURED',
        hint: '未验证外部接口',
      },
      {
        label: '未启用',
        count: queue.value.counts.disabled,
        state: 'DISABLED',
        hint: '部署或运维开关关闭',
      },
    ],
);
const sections = computed(
  () =>
    queue.value && [
      {
        key: 'core',
        label: '核心依赖',
        description: '应用运行、缓存和流媒体',
        rows: queue.value.core,
      },
      {
        key: 'business',
        label: '业务能力',
        description: '地图、路线和协议验证',
        rows: queue.value.business,
      },
    ],
);

function time(value: string) {
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'medium',
  }).format(new Date(value));
}

async function refineLab(snapshot: StartupAnalysis, generation: number) {
  try {
    // Use the same authorised edge route as Business Settings. The main process
    // alone may not host the optional, separately deployed managed verification lab.
    const lab = await requestClient.get<{
      available: boolean;
      enabled: boolean;
    }>('/business-settings/protocol-lab', {
      signal: ctl.signal,
      suppressGlobalError: true,
      timeout: 4000,
    });
    if (
      ctl.signal.aborted ||
      generation !== refreshGeneration ||
      lab?.available !== true ||
      typeof lab.enabled !== 'boolean'
    )
      return;
    report.value = diagnosticsView({
      ...snapshot,
      items: [
        ...snapshot.items.filter((row) => row?.id !== 'protocolLab'),
        {
          id: 'protocolLab',
          observedAt: null,
          reason: lab.enabled ? 'RUNTIME_ENABLED' : 'OPERATOR_DISABLED',
          status: lab.enabled ? 'CONFIGURED' : 'DISABLED',
        },
      ],
    });
  } catch {
    // Optional edge unavailable or permission absent: retain the primary report.
  }
}

async function refreshVisionHistory(generation: number) {
  try {
    const result = await requestClient.get<unknown>(
      '/business-settings/startup-samples',
      { signal: ctl.signal, suppressGlobalError: true, timeout: 4000 },
    );
    if (!ctl.signal.aborted && generation === refreshGeneration) {
      visionHistory.value = readVisionHistory(result);
    }
  } catch {
    // Missing catalog or authorization must not affect runtime diagnostics.
  }
}

async function refresh() {
  if (pending.value) return;
  const generation = ++refreshGeneration;
  visionHistory.value = [];
  pending.value = true;
  failure.value = false;
  try {
    const result = await requestClient.get<StartupAnalysis>(
      '/business-settings/startup-analysis',
      { signal: ctl.signal, suppressGlobalError: true },
    );
    if (!ctl.signal.aborted) {
      report.value = diagnosticsView(result);
      void refineLab(result, generation);
      void refreshVisionHistory(generation);
    }
  } catch {
    if (!ctl.signal.aborted) failure.value = true;
  } finally {
    if (!ctl.signal.aborted) pending.value = false;
  }
}
onMounted(refresh);
onBeforeUnmount(() => ctl.abort());
</script>

<template>
  <main
    class="startup-shell"
    aria-labelledby="startup-heading"
    data-testid="startup-analysis"
  >
    <header class="startup-head">
      <div>
        <p class="startup-kicker">站点运维</p>
        <h1 id="startup-heading">启动分析</h1>
        <p class="startup-help">查看此站点核心依赖和业务能力的运行状态。</p>
      </div>
      <div class="startup-actions">
        <Button
          :loading="pending"
          data-testid="startup-analysis-refresh"
          @click="refresh"
          >刷新状态</Button
        >
        <Button
          v-if="router.hasRoute('BusinessSettings')"
          type="link"
          @click="router.push({ name: 'BusinessSettings' })"
          >业务设置</Button
        >
      </div>
    </header>

    <Alert
      v-if="failure"
      type="warning"
      show-icon
      :message="
        report
          ? '刷新失败，下方仍是上次记录。'
          : '暂时无法读取启动状态，请刷新重试。'
      "
    />
    <Skeleton v-if="pending && !report" active />

    <template v-if="report && queue && sections && summaries">
      <p class="startup-update" role="status">
        <span v-if="failure" class="startup-stale">上次记录</span>
        <span>{{ pending ? '正在检查 · ' : '' }}最近检查：</span>
        <time v-if="report.observedAt" :datetime="report.observedAt">{{
          time(report.observedAt)
        }}</time>
        <span v-else>未获取时间</span>
      </p>

      <section
        class="startup-attention"
        :class="{ 'has-issues': queue.attention.length }"
        aria-labelledby="startup-attention-title"
      >
        <h2 id="startup-attention-title">
          {{ queue.attention.length ? '优先处理' : '未发现已确认的异常' }}
        </h2>
        <ul v-if="queue.attention.length" data-testid="startup-attention-list">
          <li v-for="row in queue.attention" :key="row.id">
            <strong>{{ row.name }}</strong>
            <span class="startup-status" :data-status="row.status">{{
              serviceStatusLabel[row.status]
            }}</span>
            <span class="startup-attention-note">{{
              row.reason || row.description
            }}</span>
          </li>
        </ul>
        <p v-else class="startup-help">未检查或待配置的项目不计入就绪。</p>
      </section>

      <dl class="startup-counts" aria-label="状态概览">
        <div
          v-for="count in summaries"
          :key="count.state"
          :data-status="count.state"
        >
          <dt>{{ count.label }}</dt>
          <dd>{{ count.count }}</dd>
          <small>{{ count.hint }}</small>
        </div>
      </dl>

      <div class="startup-sections">
        <section
          v-for="section in sections"
          :key="section.key"
          :aria-labelledby="'startup-' + section.key"
          class="startup-section"
        >
          <header>
            <h2 :id="'startup-' + section.key">{{ section.label }}</h2>
            <p>{{ section.description }}</p>
          </header>
          <ul>
            <li
              v-for="row in section.rows"
              :key="row.id"
              :data-testid="'startup-status-' + row.id"
            >
              <div class="startup-service">
                <h3>{{ row.name }}</h3>
                <p>{{ row.reason || row.description }}</p>
                <p v-if="row.media">
                  新鲜心跳
                  <strong
                    >{{ row.media.healthy }} /
                    {{ row.media.configured }}</strong
                  >
                  个已配置节点
                </p>
              </div>
              <div class="startup-reading">
                <span class="startup-status" :data-status="row.status">{{
                  serviceStatusLabel[row.status]
                }}</span>
                <small
                  >最近检查：<time
                    v-if="row.observedAt"
                    :datetime="row.observedAt"
                    >{{ time(row.observedAt) }}</time
                  ><span v-else>未记录</span></small
                >
              </div>
            </li>
          </ul>
        </section>
      </div>
      <section
        v-if="visionHistory.length"
        class="startup-section"
        aria-labelledby="startup-vision-history-heading"
        data-testid="startup-vision-history"
      >
        <header>
          <h2 id="startup-vision-history-heading">视觉历史样例</h2>
          <p>{{ visionHistoryNote }}</p>
        </header>
        <ul>
          <li v-for="sample in visionHistory" :key="sample.id">
            <div class="startup-service">
              <h3>{{ sample.title }}</h3>
              <p>{{ sample.type }}</p>
            </div>
            <div class="startup-reading">
              <span>{{ sample.exampleValue }}</span>
            </div>
          </li>
        </ul>
      </section>

      <p class="startup-help">
        配置就绪不等于外部平台接口或现场设备已通过验收。
      </p>
    </template>
  </main>
</template>

<style scoped>
.startup-shell {
  display: grid;
  box-sizing: border-box;
  grid-template-columns: minmax(0, 1fr);
  gap: 16px;
  width: min(100%, 1280px);
  margin-inline: auto;
  padding: clamp(14px, 3vw, 32px);
}
.startup-head {
  display: flex;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 14px;
  align-items: flex-end;
  padding-block: 6px;
}
.startup-kicker {
  margin: 0 0 5px;
  color: hsl(var(--muted-foreground));
  font-size: 12px;
  font-weight: 620;
}
.startup-head h1 {
  margin: 0;
  font-size: clamp(25px, 4vw, 36px);
  font-weight: 680;
  letter-spacing: -0.025em;
}
.startup-help,
.startup-update {
  margin: 3px 0 0;
  color: hsl(var(--muted-foreground));
  font-size: 13px;
}
.startup-update {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
}
.startup-update time {
  font-variant-numeric: tabular-nums;
  color: hsl(var(--foreground));
}
.startup-stale {
  padding: 1px 6px;
  border-radius: 5px;
  background: hsl(var(--accent));
  color: hsl(var(--foreground));
}
.startup-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.startup-attention {
  border: 1px solid hsl(var(--border));
  border-inline-start: 3px solid hsl(var(--border));
  background: hsl(var(--card));
  border-radius: var(--radius, 8px);
  padding: 13px 16px;
}
.startup-attention.has-issues {
  border-inline-start-color: hsl(var(--destructive));
}
.startup-attention h2 {
  margin: 0 0 4px;
  font-size: 15px;
  font-weight: 650;
}
.startup-attention ul {
  list-style: none;
  margin: 0;
  padding: 0;
}
.startup-attention li {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 10px;
  padding-block: 5px;
}
.startup-attention-note {
  color: hsl(var(--muted-foreground));
  font-size: 13px;
}
.startup-counts {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 9px;
  margin: 0;
}
.startup-counts > div,
.startup-section {
  padding: 13px 16px;
  border: 1px solid hsl(var(--border));
  border-radius: var(--radius, 8px);
  background: hsl(var(--card));
  min-width: 0;
}
.startup-counts dt {
  color: hsl(var(--muted-foreground));
}
.startup-counts dd {
  margin: 3px 0 0;
  font-size: 30px;
  font-weight: 650;
  font-variant-numeric: tabular-nums;
  line-height: 1.15;
}
.startup-counts small {
  color: hsl(var(--muted-foreground));
  font-size: 11px;
  display: block;
  margin-top: 4px;
  overflow-wrap: anywhere;
}
.startup-sections {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 13px;
}
.startup-section header {
  padding-bottom: 10px;
  border-bottom: 1px solid hsl(var(--border));
}
.startup-section h2 {
  margin: 0;
  font-size: 17px;
  font-weight: 650;
}
.startup-section ul {
  padding: 0;
  margin: 0;
  list-style: none;
}
.startup-section li {
  display: flex;
  align-items: start;
  justify-content: space-between;
  gap: 12px;
  padding-block: 12px;
  border-bottom: 1px solid hsl(var(--border));
}
.startup-section li:last-child {
  padding-bottom: 2px;
  border: 0;
}
.startup-service {
  min-width: 0;
  overflow-wrap: anywhere;
}
.startup-section h3 {
  margin: 0;
  font-weight: 650;
  font-size: 14px;
}
.startup-section p,
.startup-reading small {
  display: block;
  margin: 3px 0 0;
  color: hsl(var(--muted-foreground));
  font-size: 12px;
}
.startup-reading {
  display: grid;
  justify-items: end;
  text-align: end;
  max-width: 43%;
}
.startup-status {
  border-radius: 99px;
  padding: 2px 8px;
  background: hsl(var(--muted));
  color: hsl(var(--muted-foreground));
  font-size: 12px;
  white-space: nowrap;
}
.startup-status[data-status='UP'] {
  background: hsl(var(--primary) / 0.12);
  color: hsl(var(--primary));
}
.startup-status[data-status='DOWN'] {
  background: hsl(var(--destructive) / 0.12);
  color: hsl(var(--destructive));
}
.startup-status[data-status='DEGRADED'] {
  background: hsl(var(--destructive) / 0.08);
  color: hsl(var(--destructive));
  border: 1px dashed currentColor;
}
@media (max-width: 1060px) {
  .startup-sections {
    grid-template-columns: minmax(0, 1fr);
  }
}
@media (max-width: 620px) {
  .startup-counts {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
  .startup-counts > div {
    padding: 9px 10px;
  }
  .startup-counts dd {
    font-size: 25px;
  }
}
@media (max-width: 360px) {
  .startup-counts {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
</style>
