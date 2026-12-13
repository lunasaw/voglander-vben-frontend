<script setup lang="ts">
import type { OfflineResult, VisionJob, VisionState } from './workspace';

import { computed, onBeforeUnmount, onMounted, ref } from 'vue';

import { Page } from '@vben/common-ui';

import { Alert, Button, Card, Empty, Modal, Progress, Select, Space, Tag } from 'ant-design-vue';

import { evidence, search, time } from './workspace';

const state = ref<VisionState>();
const jobs = ref<VisionJob<OfflineResult>[]>([]);
const focus = ref('');
const submitting = ref(false);
const disconnected = ref(false);
const validation = ref('');
const role = ref('atlas');
const begin = ref('');
const end = ref('');
const video = ref('');
const selected = ref<OfflineResult>();
const mediaError = ref(false);
const busy = ref(false);
let timer: ReturnType<typeof setInterval>;
let revision = 0;
let polling = false;
const job = computed(() => jobs.value.find((x) => x.id === focus.value) ?? jobs.value[0]);
const opts = computed(() => state.value?.characters.map((x) => ({ label: x.name, value: x.id })) ?? []);
const progress = computed(() => Math.round((job.value?.done ?? 0) / Math.max(job.value?.planned ?? 0, 1) * 100));
const captions = { complete:'已完成', failed:'处理失败', no_archive:'没有录像', partial:'部分完成', queued:'排队中', running:'处理中' };
function label(id: string) { return state.value?.cameras.find((x) => x.id === id)?.zone ?? id; }
function roleLabel(id: string) { return state.value?.characters.find((x) => x.id === id)?.name ?? id; }
function local(seconds: number) {
  const date = new Date(seconds * 1000);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 19);
}
function archiveWindow() {
  if (state.value?.archiveStart != null && state.value.archiveEnd != null) {
    begin.value = local(state.value.archiveStart);
    end.value = local(Math.min(state.value.archiveEnd, Date.now() / 1000));
    validation.value = '';
  }
}
async function refresh() {
  if (polling) return;
  polling = true;
  try {
    const [status, list] = await Promise.all([search.status(), search.list<OfflineResult>('offline')]);
    state.value = status;
    jobs.value = list;
    disconnected.value = false;
  } catch {
    disconnected.value = true;
  } finally {
    polling = false;
  }
}
async function submit() {
  validation.value = '';
  const a = new Date(begin.value).getTime() / 1000;
  const b = new Date(end.value).getTime() / 1000;
  if (!Number.isFinite(a) || !Number.isFinite(b) || b <= a || b-a > 3600 || b > Date.now()/1000 + 1) {
    validation.value = '选择有效的起止时间，结束时间不得晚于当前时间，单次最长一小时。';
    return;
  }
  submitting.value = true;
  try {
    const response = await search.create('offline', { role: role.value, begin: a, end: b });
    focus.value = response.id;
    sessionStorage.setItem('vog-offline-job', response.id);
    await refresh();
  } finally {
    submitting.value = false;
  }
}
function select(id: string) {
  focus.value = id;
  sessionStorage.setItem('vog-offline-job', id);
}
function close() {
  revision++;
  selected.value = undefined;
  if (video.value) URL.revokeObjectURL(video.value);
  video.value = '';
}
async function play(row: OfflineResult) {
  close();
  selected.value = row;
  const current = revision;
  mediaError.value = false;
  busy.value = true;
  try {
    const url = await evidence(row.id);
    if (current === revision) video.value = url;
    else URL.revokeObjectURL(url);
  } catch {
    if (current === revision) mediaError.value = true;
  } finally {
    if (current === revision) busy.value = false;
  }
}
function seek(event: Event) {
  const element = event.currentTarget as HTMLVideoElement;
  if (selected.value) element.currentTime = Math.min(selected.value.offset, element.duration);
}
onMounted(() => {
  focus.value = sessionStorage.getItem('vog-offline-job') ?? '';
  void refresh();
  timer = setInterval(() => void refresh(), 1100);
});
onBeforeUnmount(() => {
  clearInterval(timer);
  close();
});
</script>

<template>
  <Page title="离线检索" description="后台扫描已归档录像。关闭页面不会取消任务。">
    <div class="layout">
      <Alert v-if="disconnected" type="error" message="与分析插件的连接中断" show-icon />
      <Alert v-else-if="state && !state.enabled" type="warning" message="请先在左侧「插件管理」启用分析插件" show-icon />
      <Card title="新建检索任务">
        <div class="form">
          <label>合成角色<Select v-model:value="role" aria-label="合成角色" show-search option-filter-prop="label" :options="opts" /></label>
          <label>开始时间<input v-model="begin" type="datetime-local" step="1" aria-label="开始时间" /></label>
          <label>结束时间<input v-model="end" type="datetime-local" step="1" aria-label="结束时间" /></label>
          <Button type="primary" :disabled="!state?.enabled || disconnected" :loading="submitting" @click="submit">创建任务</Button>
        </div>
        <Alert v-if="validation" type="error" :message="validation" show-icon style="margin-top: 12px" />
        <Space wrap style="margin-top: 12px">
          <Tag color="blue">覆盖全部 {{ state?.cameras.length ?? 0 }} 个机位，不限当前在线状态</Tag>
          <Tag>{{ state?.archiveCount ?? 0 }} 个已归档片段</Tag>
          <Button size="small" :disabled="!state?.archiveCount" @click="archiveWindow">使用已有录像时间</Button>
        </Space>
      </Card>
      <div class="jobs-layout">
        <Card title="任务队列">
          <Empty v-if="!jobs.length" description="尚未创建任务" />
          <button v-for="row in jobs" v-else :key="row.id" type="button" class="queued"
            :class="{ active: job?.id === row.id }" @click="select(row.id)">
            <span><strong>{{ roleLabel(row.role) }}</strong><small>{{ time(row.created) }}</small></span>
            <Tag :color="row.state === 'complete' ? 'success' : row.state === 'partial' ? 'warning' : 'default'">{{ captions[row.state] }}</Tag>
          </button>
        </Card>
        <Card title="处理进度与结果">
          <Empty v-if="!job" description="选择一个任务查看进度与结果" />
          <template v-else>
            <div class="result-head">
              <strong>{{ roleLabel(job.role) }}</strong><Tag>{{ captions[job.state] }}</Tag>
              <span>{{ job.done }} / {{ job.planned }} 段已处理</span>
              <Tag v-if="job.failed" color="red">{{ job.failed }} 段处理失败</Tag>
              <Tag v-if="job.gaps.length" color="orange">{{ job.gaps.length }} 处缺录像</Tag>
            </div>
            <p class="sub">{{ time(job.begin) }} 至 {{ time(job.end) }}</p>
            <Progress v-if="job.planned" :percent="progress" :status="job.state === 'running' ? 'active' : 'normal'" />
            <Alert v-if="job.state === 'failed'" type="error" :message="job.error" show-icon />
            <Alert v-else-if="job.state === 'no_archive'" type="warning" message="这个时间段没有归档录像" show-icon />
            <details v-if="job.gaps.length" class="gaps"><summary>查看缺录像的机位和时段</summary>
              <div v-for="gap in job.gaps" :key="`${gap.camera}-${gap.begin}`">{{ label(gap.camera) }} · {{ time(gap.begin) }} 至 {{ time(gap.end) }}</div>
            </details>
            <Empty v-if="!job.rows.length && job.state !== 'no_archive' && job.state !== 'failed'"
              :description="job.state === 'complete' ? '已完整检索，没有命中' : job.state === 'partial' ? '已处理录像未命中，覆盖不完整' : '等待分析结果'" />
            <div v-for="row in job.rows" :key="`${row.id}-${row.offset}`" class="hit">
              <div><strong>{{ label(row.camera) }}</strong><small>{{ time(row.at) }} · 片段 {{ row.offset.toFixed(2) }} 秒</small></div>
              <Button @click="play(row)">跳到录像</Button>
            </div>
          </template>
        </Card>
      </div>
    </div>
    <Modal :open="!!selected" :title="selected ? label(selected.camera) : ''" :footer="null" @cancel="close">
      <p v-if="busy">加载录像中…</p>
      <Alert v-else-if="mediaError" message="录像无法读取或已过期" type="error" show-icon />
      <video v-else-if="video" :src="video" controls playsinline class="archive" @loadedmetadata="seek" />
      <p v-if="selected" class="sub">定位到片段 {{ selected.offset.toFixed(2) }} 秒</p>
    </Modal>
  </Page>
</template>

<style scoped>
.layout{display:grid;gap:16px}.form{display:flex;flex-wrap:wrap;align-items:flex-end;gap:12px}
.form label{display:grid;gap:5px;min-width:150px}.form input{height:32px;border:1px solid hsl(var(--border));border-radius:6px;background:hsl(var(--background));padding:0 10px;color:inherit}
.jobs-layout{display:grid;grid-template-columns:minmax(210px,1fr) minmax(0,2.4fr);gap:16px}
.queued,.hit{display:flex;justify-content:space-between;align-items:center;gap:9px;width:100%;text-align:left;padding:11px;border:1px solid hsl(var(--border));border-radius:7px;margin:7px 0}
.queued.active{border-color:hsl(var(--primary));background:color-mix(in srgb,hsl(var(--primary)) 8%,transparent)}
small{display:block;opacity:.68;font-size:12px}.result-head{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
.sub,.gaps{opacity:.75;margin:7px 0 12px}.gaps summary{cursor:pointer}.gaps div{font-size:12px;padding:2px 0}
.archive{width:100%;max-height:60vh;border-radius:8px;background:#101724}
@media(max-width:850px){
  .jobs-layout{grid-template-columns:minmax(0,1fr)}
  .hit{padding-inline-end:30px}
  .hit > div{min-width:0;overflow-wrap:anywhere}
}
</style>
