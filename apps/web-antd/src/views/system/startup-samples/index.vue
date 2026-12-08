<script setup lang="ts">
import type { StartupAnalysis } from './diagnostics';

import { computed, onBeforeUnmount, onMounted, ref } from 'vue';

import { Alert, Button, Skeleton } from 'ant-design-vue';
import { useRouter } from 'vue-router';

import { requestClient } from '#/api/request';

import { diagnosticsView, statusLabel } from './diagnostics';

defineOptions({ name: 'StartupSamples' });
const router = useRouter();
const report = ref<ReturnType<typeof diagnosticsView>>();
const pending = ref(false);
const failure = ref(false);
const ctl = new AbortController();
let refreshGeneration = 0;
const statusGroups = ['核心服务', '业务能力'];
const statusCounts = computed(() => report.value && [
  { label: '就绪', count: report.value.counts.UP, status: 'UP' },
  { label: '等待配置或启动', count: report.value.counts.STARTING + report.value.counts.NOT_CONFIGURED, status: 'STARTING' },
  { label: '已配置，未探测', count: report.value.counts.CONFIGURED, status: 'CONFIGURED' },
  { label: '不可用', count: report.value.counts.DOWN, status: 'DOWN' },
  { label: '未启用或未获取', count: report.value.counts.DISABLED + report.value.counts.UNKNOWN, status: 'UNKNOWN' },
]);

function time(value: string) {
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'medium' }).format(new Date(value));
}

async function refineLab(snapshot: StartupAnalysis, generation: number) {
  try {
    // Use the same authorised edge route as Business Settings. The main process
    // alone may not host the optional, separately deployed managed verification lab.
    const lab = await requestClient.get<{ available: boolean; enabled: boolean }>(
      '/business-settings/protocol-lab',
      { signal: ctl.signal, suppressGlobalError: true, timeout: 4000 },
    );
    if (ctl.signal.aborted || generation !== refreshGeneration || lab?.available !== true
      || typeof lab.enabled !== 'boolean') return;
    report.value = diagnosticsView({
      ...snapshot,
      items: [
        ...snapshot.items.filter(row => row?.id !== 'protocolLab'),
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

async function refresh() {
  if (pending.value) return;
  const generation = ++refreshGeneration;
  pending.value = true;
  failure.value = false;
  try {
    const result = await requestClient.get<StartupAnalysis>(
      '/business-settings/startup-analysis', { signal: ctl.signal, suppressGlobalError: true },
    );
    if (!ctl.signal.aborted) {
      report.value = diagnosticsView(result);
      void refineLab(result, generation);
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
  <main class="startup-shell" aria-labelledby="startup-heading" data-testid="startup-analysis">
    <header class="startup-head">
      <div>
        <p class="startup-kicker">站点运维 / 启动检查</p>
        <h1 id="startup-heading">启动分析</h1>
        <p class="startup-help">从真实服务状态判断哪些能力已经可用、哪些仍需配置。</p>
      </div>
      <div class="startup-actions">
        <Button :loading="pending" data-testid="startup-analysis-refresh" @click="refresh">刷新状态</Button>
        <Button v-if="router.hasRoute('BusinessSettings')" @click="router.push({ name: 'BusinessSettings' })">业务设置</Button>
      </div>
    </header>

    <Alert v-if="failure" type="warning" show-icon
      :message="report ? '刷新失败，下方仍是上次记录。' : '暂时无法读取启动状态，请刷新重试。'" />
    <Skeleton v-if="pending && !report" active />
    <template v-if="report && statusCounts">
      <dl class="startup-counts">
        <div v-for="count in statusCounts" :key="count.status" :data-status="count.status">
          <dt>{{ count.label }}</dt><dd>{{ count.count }}</dd>
        </div>
      </dl>
      <p class="startup-update" role="status">
        {{ report.observedAt ? '最近读取：' + time(report.observedAt) : '未获取观测时间' }}
      </p>
      <section v-for="group in statusGroups" :key="group" :aria-label="group" class="startup-section">
        <h2>{{ group }}</h2>
        <ul>
          <li v-for="row in report.rows.filter(row => row.group === group)" :key="row.id"
            :data-testid="'startup-status-' + row.id">
            <div>
              <h3>{{ row.name }}</h3>
              <p>{{ row.reason || row.description }}</p>
              <p v-if="row.media">新鲜心跳 {{ row.media.healthy }} / {{ row.media.configured }} 个已配置节点</p>
            </div>
            <div class="startup-reading">
              <span class="startup-status" :data-status="row.status">{{ statusLabel[row.status] }}</span>
              <time v-if="row.observedAt" :datetime="row.observedAt">{{ time(row.observedAt) }}</time>
            </div>
          </li>
        </ul>
      </section>
      <p class="startup-help">这里展示启动检查与配置状态，不代表外部平台接口或现场设备已经验收。</p>
    </template>
  </main>
</template>

<style scoped>
.startup-shell { display: grid; box-sizing: border-box; grid-template-columns: minmax(0,1fr); gap: 16px; width: min(100%, 1120px); margin-inline: auto; padding: clamp(14px, 3vw, 30px); }
.startup-head { display: flex; justify-content: space-between; gap: 16px; align-items: flex-end; padding-block: 8px; }
.startup-kicker { margin: 0 0 7px; color: hsl(var(--primary)); font-size: 12px; font-weight: 650; letter-spacing: .08em; }
.startup-head h1 { margin: 0; font-size: clamp(24px, 4vw, 36px); font-weight: 680; }
.startup-help, .startup-update { margin: 3px 0 0; color: hsl(var(--muted-foreground)); font-size: 13px; }
.startup-actions { display: flex; flex-wrap: wrap; gap: 8px; }
.startup-counts { display: grid; grid-template-columns: repeat(5,minmax(0,1fr)); gap: 10px; margin: 0; }
.startup-counts > div, .startup-section { padding: 16px; border: 1px solid hsl(var(--border)); border-radius: var(--radius, 8px); background: hsl(var(--card)); }
.startup-counts dt { color: hsl(var(--muted-foreground)); }
.startup-counts dd { margin: 3px 0 0; font-size: 27px; font-weight: 650; font-variant-numeric: tabular-nums; }
.startup-section h2 { margin: 0; font-size: 16px; font-weight: 650; }
.startup-section ul { padding: 0; margin: 4px 0 0; }
.startup-section li { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding-block: 12px; border-bottom: 1px solid hsl(var(--border)); }
.startup-section li:last-child { padding-bottom: 1px; border: 0; }
.startup-section h3 { margin: 0; font-weight: 620; }
.startup-section p, .startup-reading time { margin: 3px 0 0; color: hsl(var(--muted-foreground)); font-size: 12px; }
.startup-reading { display: grid; justify-items: end; flex-shrink: 0; }
.startup-status { border-radius: 99px; padding: 2px 8px; background: hsl(var(--muted)); color: hsl(var(--muted-foreground)); font-size: 12px; }
.startup-status[data-status='UP'] { background: hsl(var(--primary) / .12); color: hsl(var(--primary)); }
.startup-status[data-status='DOWN'] { background: hsl(var(--destructive) / .12); color: hsl(var(--destructive)); }
@media (max-width: 620px) { .startup-head { align-items: flex-start; flex-direction: column; }
  .startup-counts { grid-template-columns: repeat(2,minmax(0,1fr)); } .startup-reading time { max-width: 11ch; text-align: right; } }
</style>
