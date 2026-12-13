<script setup lang="ts">
import type { OnlineResult, VisionJob, VisionState } from './workspace';

import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';

import { Page } from '@vben/common-ui';

import { Alert, Button, Card, Empty, Progress, Select, Tag } from 'ant-design-vue';

import { evidence, search, time } from './workspace';

const state = ref<VisionState>();
const job = ref<VisionJob<OnlineResult>>();
const role = ref('atlas');
const jobId = ref('');
const submitting = ref(false);
const offline = ref(false);
const selected = ref('');
const capture = ref('');
const expired = ref(false);
let timer: ReturnType<typeof setInterval>;
let version = 0;
let loading = false;
const ongoing = computed(() => submitting.value || (!!jobId.value && (!job.value || ['queued', 'running'].includes(job.value.state))));
const cameras = computed<OnlineResult[]>(() => state.value?.cameras.map((c) =>
  job.value?.rows.find((item) => item.id === c.id) ?? { ...c, state: c.online && ongoing.value ? 'scanning' : 'offline' }) ?? []);
const focus = computed(() => cameras.value.find((c) => c.id === selected.value));
const hits = computed(() => cameras.value.filter((c) => c.state === 'hit'));
const options = computed(() => state.value?.characters.map((c) => ({ label: c.name, value: c.id })) ?? []);
function filterRole(input: string, option?: { label?: unknown; value?: unknown }) {
  const term = input.trim().toLowerCase();
  return String(option?.label ?? '').includes(term) || String(option?.value ?? '').includes(term);
}
const captions = { failed:'抓拍失败', hit:'已命中', miss:'未命中', offline:'待检索', scanning:'扫描中', unavailable:'状态未知' };

async function refresh() {
  if (loading) return;
  loading = true;
  try {
    state.value = await search.status();
    if (jobId.value) {
      const current = jobId.value;
      const result = await search.get<OnlineResult>('online', current);
      if (current === jobId.value) {
        job.value = result;
        if (!selected.value) selected.value = result.rows.find((c) => c.state === 'hit')?.id ?? '';
      }
    }
    offline.value = false;
  } catch {
    offline.value = true;
  } finally {
    loading = false;
  }
}
async function start() {
  submitting.value = true;
  try {
    const result = await search.create('online', { role: role.value });
    selected.value = '';
    job.value = undefined;
    jobId.value = result.id;
    sessionStorage.setItem('vog-online-job', result.id);
    await refresh();
  } finally {
    submitting.value = false;
  }
}
function choose(id: string) { selected.value = id; }
watch(() => focus.value?.photo, async (id) => {
  const current = ++version;
  if (capture.value) URL.revokeObjectURL(capture.value);
  capture.value = '';
  expired.value = false;
  if (id) {
    try {
      const url = await evidence(id);
      if (current === version) capture.value = url;
      else URL.revokeObjectURL(url);
    } catch {
      if (current === version) expired.value = true;
    }
  }
});
onMounted(() => {
  jobId.value = sessionStorage.getItem('vog-online-job') ?? '';
  void refresh();
  timer = setInterval(() => void refresh(), 850);
});
onBeforeUnmount(() => {
  clearInterval(timer);
  version++;
  if (capture.value) URL.revokeObjectURL(capture.value);
});
</script>

<template>
  <Page title="在线检索" description="全机位并行抓拍，在地图上定位合成角色出现的摄像头">
    <div class="layout">
      <Alert v-if="offline" type="error" message="连接中断，等待服务恢复" show-icon />
      <Alert v-else-if="state && !state.enabled" type="warning" message="请先在左侧「插件管理」启用分析插件" show-icon />
      <Card>
        <div class="control">
          <Select v-model:value="role" :options="options" aria-label="合成角色" show-search :filter-option="filterRole" :disabled="ongoing" />
          <Button type="primary" :disabled="!state?.enabled || offline" :loading="ongoing" @click="start">扫描在线机位</Button>
          <div class="metrics"><Tag color="blue">在线 {{ state?.cameras.filter((c) => c.online).length ?? 0 }}</Tag>
            <Tag color="red">命中 {{ hits.length }}</Tag>
            <Tag v-if="job?.failed" color="warning">失败 {{ job.failed }}</Tag>
          </div>
        </div>
        <Progress v-if="ongoing && job?.planned" class="progress" size="small" :percent="Math.round(job.done / job.planned * 100)" />
        <p class="note" v-if="job?.state === 'failed'">{{ job.error }}</p>
        <p v-else-if="job?.state === 'complete' && job.planned === 0" class="note">发起时没有可用的在线机位。</p>
        <p v-else-if="job?.state === 'complete' && !hits.length" class="note">已完成抓拍，未搜到该角色。</p>
      </Card>
      <div class="columns">
        <Card title="机位地图" class="map-card">
          <template #extra><Tag color="geekblue">一层 · 合成园区</Tag></template>
          <div class="deck" :class="{ scanning: ongoing }" aria-label="合成园区一层机位地图">
            <div class="map-world" :class="{ locked: focus?.state === 'hit' }"
              :style="{ transformOrigin: `${focus?.x ?? 50}% ${focus?.y ?? 50}%` }">
            <svg viewBox="0 0 800 520" preserveAspectRatio="none" class="blueprint" aria-hidden="true">
              <defs><pattern id="vision-grid" width="24" height="24" patternUnits="userSpaceOnUse"><path d="M24 0H0V24" fill="none" stroke="#cde2ff" opacity=".10"/></pattern></defs>
              <rect width="800" height="520" fill="url(#vision-grid)"/>
              <path d="M95 42h545l80 76v285l-64 64H92L46 421V95z" fill="#13273c" stroke="#52809d" stroke-width="2"/>
              <path d="M109 71h270v128H109Z M465 92h202v235H465Z M112 296h304v132H112Z" fill="#1a3249" stroke="#486e8f" stroke-width="2"/>
              <path d="M230 201v68h322v-44m-234 44v28m102-28v173h203" fill="none" stroke="#4c6c86" stroke-width="17" opacity=".4"/>
              <path d="M38 77h68m-22-37v67m614 315h58m-27-30v65" stroke="#80b0d5" fill="none" opacity=".55"/>
              <text x="490" y="315" fill="#97b5d0" font-size="15" letter-spacing="4">RESEARCH</text>
              <text x="118" y="118" fill="#97b5d0" font-size="14" letter-spacing="3">NORTH ACCESS</text>
              <text x="129" y="405" fill="#97b5d0" font-size="14" letter-spacing="3">SOUTH LOBBY</text>
            </svg>
            <div v-if="ongoing" class="sweep" aria-hidden="true"></div>
            <button v-for="camera in cameras" :key="camera.id" type="button" class="pin" :class="[camera.state, { focus: focus?.id === camera.id }]"
              :style="{ left: `${camera.x}%`, top: `${camera.y}%` }" :data-state="camera.state" :data-camera="camera.id"
              :aria-label="`${camera.name} · ${captions[camera.state]}`" @click="choose(camera.id)">
              <i></i><span>{{ camera.name }}</span>
            </button>
            </div>
            <div class="map-label">{{ ongoing ? '扫描在线机位' : '摄像头点位 · 非角色实时坐标' }}</div>
          </div>
          <p class="note"><span class="dot red"></span> 命中 <span class="dot blue"></span> 未命中／待检索 <span class="dot amber"></span> 抓拍失败</p>
        </Card>
        <Card title="抓拍证据">
          <template #extra><Tag v-if="focus?.state === 'hit'" color="red">已锁定</Tag></template>
          <template v-if="focus">
            <strong>{{ focus.zone }}</strong>
            <p class="note">{{ captions[focus.state] }} · {{ time(focus.at) }}</p>
            <div v-if="capture" class="snapshot">
              <img :src="capture" :alt="`${focus.name}当轮原始抓拍`" />
              <div v-if="focus.box" class="detection" :style="{
                left: `${focus.box[0]! * 100}%`, top: `${focus.box[1]! * 100}%`,
                width: `${(focus.box[2]! - focus.box[0]!) * 100}%`, height: `${(focus.box[3]! - focus.box[1]!) * 100}%`,
              }"><span>{{ Math.round((focus.score ?? 0) * 100) }}%</span></div>
            </div>
            <Empty v-else :description="expired ? '抓拍文件已过期或无法读取' : focus.error ?? '暂无抓拍画面'" />
          </template>
          <Empty v-else description="选择点位，查看该摄像头的抓拍证据" />
        </Card>
      </div>
    </div>
  </Page>
</template>

<style scoped>
.layout{display:grid;grid-template-columns:minmax(0,1fr);gap:16px}
.control{display:flex;flex-wrap:wrap;align-items:center;gap:10px}.control :deep(.ant-select){min-width:170px}
.metrics{margin-inline-start:auto}.progress{margin-top:10px}
.columns{display:grid;grid-template-columns:minmax(0,2.25fr) minmax(270px,1fr);gap:16px}
.deck{position:relative;isolation:isolate;overflow:hidden;border:1px solid #335c7b;border-radius:11px;background:#0b1829;aspect-ratio:800/520;min-height:340px}
.map-world{position:absolute;inset:0;transition:transform 440ms ease,transform-origin 440ms ease}.map-world.locked{transform:scale(1.09)}
.blueprint{position:absolute;inset:0;width:100%;height:100%}
.note{opacity:.73;font-size:13px;margin:12px 0 0}
.map-label{position:absolute;bottom:12px;inset-inline-start:14px;color:#a7c1d6;font-size:11px;letter-spacing:.08em}
.pin{position:absolute;display:flex;align-items:center;gap:7px;transform:translate(-12px,-12px);padding:3px 7px;border-radius:6px;
  white-space:nowrap;color:#bbcddd;background:#0b1829;border:1px solid #37546b;cursor:pointer;z-index:2}
.pin i,.dot{display:inline-block;width:9px;height:9px;border-radius:50%;background:#87a7c0}
.pin.hit{color:#fff1f1;border-color:#fb5a73;box-shadow:0 0 24px #fe365e66;background:#471927}
.pin.hit i,.red{background:#ff4962}.pin.hit i{box-shadow:0 0 8px #ff586f;animation:pulse 1.5s 2}
.pin.failed i,.amber{background:#efa64b}.pin.scanning i,.blue{background:#5dc8ff}.pin.focus{outline:2px solid #eee;outline-offset:2px}
.dot{margin-right:4px;margin-left:9px}
.sweep{position:absolute;inset:0 auto 0 0;width:16%;border-right:1px solid #6cc8ff;background:linear-gradient(90deg,transparent,#5fc0ff40);animation:scan 1.65s linear infinite;pointer-events:none}
.snapshot{position:relative;margin-top:13px;aspect-ratio:1;overflow:hidden;border-radius:9px;background:#0b1829}
.snapshot img{display:block;width:100%;height:100%}
.detection{position:absolute;border:2px solid #ff4962}.detection span{position:absolute;bottom:100%;left:-2px;background:#bd2946;color:white;font-size:12px;padding:1px 5px}
@keyframes scan{from{transform:translateX(-100%)}to{transform:translateX(620%)}}
@keyframes pulse{50%{box-shadow:0 0 0 6px #ff586f33}}
@media(max-width:960px){.layout{padding-bottom:60px}.columns{grid-template-columns:minmax(0,1fr)}.deck{width:100%;min-height:260px}}
@media(prefers-reduced-motion:reduce){.pin.hit i,.sweep{animation:none}.map-world{transition:none}}
</style>
