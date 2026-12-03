<script lang="ts" setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';

import { Page } from '@vben/common-ui';
import { useAccessStore } from '@vben/stores';

import {
  Alert, Button, Card, Empty, Input, Modal, Select, Space, Steps, Switch, Tag,
} from 'ant-design-vue';

import { baseRequestClient, requestClient } from '#/api/request';

interface Source { id: string; name: string; zone: string }
interface Character { color: string; id: string; name: string }
interface Run {
  created: string; error: string; id: string; source: string;
  state: 'analyzing' | 'capturing' | 'complete' | 'failed';
}
interface Status {
  characters: Character[]; enabled: boolean; ready: boolean;
  runs: Run[]; sources: Source[]; version: string;
}
interface Hit {
  begin: number; created: string; end: number; id: string; name: string;
  score: number; source: string; zone: string;
}

const api = '/api/v1/synthetic-vision';
const accessStore = useAccessStore();
const status = ref<Status>();
const source = ref('north');
const query = ref('');
const results = ref<Hit[]>([]);
const searched = ref(false);
const loading = ref(false);
const searching = ref(false);
const offline = ref(false);
const selected = ref<Hit>();
const videoUrl = ref('');
const playbackLoading = ref(false);
const playbackError = ref(false);
let playbackRevision = 0;
let poll: ReturnType<typeof setInterval> | undefined;
let epoch = 0;

const running = computed(() => status.value?.runs.some(
  (r) => r.state === 'capturing' || r.state === 'analyzing',
) ?? false);
const latest = computed(() => status.value?.runs[0]);
const stage = computed(() => ['capturing', 'analyzing', 'complete']
  .indexOf(latest.value?.state ?? ''));
const activeZone = computed(() => selected.value?.source ?? results.value[0]?.source);
const options = computed(() => (status.value?.sources ?? []).map(
  (item) => ({ label: `${item.name} · ${item.zone}`, value: item.id }),
));
const stateText = {
  analyzing: '模型推理', capturing: '采集录像', complete: '已完成', failed: '失败',
};

async function refresh(silent = false) {
  if (silent && loading.value) return;
  const request = ++epoch;
  try {
    const state = await requestClient.get<Status>(`${api}/status`, { suppressGlobalError: silent });
    if (request !== epoch) return;
    const finished = running.value && state.runs[0]?.state === 'complete';
    status.value = state;
    offline.value = false;
    if (finished && searched.value && query.value.trim() && !searching.value) await search();
  } catch {
    if (request === epoch) offline.value = true;
  }
}

async function toggle(value: boolean | number | string) {
  loading.value = true;
  try {
    status.value = await requestClient.post<Status>(`${api}/setting`, { enabled: value === true });
  } catch {
    await refresh(true);
  } finally {
    loading.value = false;
  }
}

async function run() {
  loading.value = true;
  try {
    await requestClient.post(`${api}/run`, { source: source.value });
  } catch {
    // The shared request client reports the server error. Refresh actual job state.
  } finally {
    loading.value = false;
    await refresh(true);
  }
}

async function search(term = query.value) {
  const q = term.trim();
  if (!q || searching.value) return;
  query.value = q;
  searching.value = true;
  try {
    results.value = await requestClient.get<Hit[]>(`${api}/results`, { params: { q } });
    searched.value = true;
  } catch {
    searched.value = false;
    results.value = [];
  } finally {
    searching.value = false;
  }
}

function close() {
  playbackRevision++;
  selected.value = undefined;
  if (videoUrl.value) URL.revokeObjectURL(videoUrl.value);
  videoUrl.value = '';
}

async function open(hit: Hit) {
  close();
  selected.value = hit;
  const revision = playbackRevision;
  playbackLoading.value = true;
  playbackError.value = false;
  try {
    const response = await baseRequestClient.get<{ data: Blob }>(`${api}/media/${hit.id}`, {
      headers: { Authorization: `Bearer ${accessStore.accessToken}` },
      responseType: 'blob',
    });
    if (revision === playbackRevision) videoUrl.value = URL.createObjectURL(response.data);
  } catch {
    if (revision === playbackRevision) playbackError.value = true;
  } finally {
    if (revision === playbackRevision) playbackLoading.value = false;
  }
}

function seek(event: Event) {
  const video = event.currentTarget as HTMLVideoElement;
  if (selected.value) video.currentTime = Math.min(selected.value.begin, video.duration);
}
function timestamp(value: string) {
  return new Intl.DateTimeFormat('zh-CN', { dateStyle: 'short', timeStyle: 'medium' })
    .format(new Date(value));
}

onMounted(() => {
  void refresh();
  poll = setInterval(() => void refresh(true), 2200);
});
onBeforeUnmount(() => {
  clearInterval(poll);
  close();
});
</script>

<template>
  <Page title="合成视频检索" description="按角色定位录像中的出现区域与时间">
    <div class="vision-layout">
      <Alert
        v-if="offline"
        type="error"
        show-icon
        message="分析插件服务未就绪"
        description="检查是否启用了合成分析部署配置，或刷新后重试。"
      />
      <div class="vision-grid">
        <Card title="分析插件" class="vision-card">
          <template #extra>
            <Tag :color="status?.enabled ? 'green' : undefined">{{ status?.enabled ? '已启用' : '未启用' }}</Tag>
          </template>
          <div class="plugin-head">
            <div class="plugin-icon" aria-hidden="true">◎</div>
            <div>
              <strong>合成角色检测 · YOLO</strong>
              <div class="muted">固定模型 · CPU 推理 · v{{ status?.version ?? '—' }}</div>
            </div>
            <Switch
              class="plugin-switch"
              aria-label="启用合成分析插件"
              :checked="status?.enabled ?? false"
              :disabled="!status?.ready || loading || running || offline"
              @change="toggle"
            />
          </div>
          <div class="source-row">
            <Select v-model:value="source" aria-label="选择模拟视频源" :options="options" :disabled="running || offline" />
            <Button type="primary" :loading="loading || running" :disabled="!status?.enabled || offline" @click="run">
              开始分析
            </Button>
          </div>
          <Steps size="small" :current="stage" :status="stage === 2 ? 'finish' : 'process'"
            :items="[{ title: '拉流录像' }, { title: '模型推理' }, { title: '结果入库' }]" />
          <Alert v-if="latest?.state === 'failed'" type="warning" show-icon :message="latest.error" class="run-alert" />
          <div class="muted boundary">仅处理内置 FFmpeg 合成流，不接收照片或外部摄像头。</div>
        </Card>
        <Card title="点位图" class="vision-card">
          <template #extra><Tag>模拟场地 · 一层</Tag></template>
          <div class="floor" role="group" aria-label="模拟场地点位">
            <div
              v-for="item in status?.sources ?? []" :key="item.id" class="zone"
              :class="{ 'zone-active': activeZone === item.id }" :data-zone="item.id"
            >
              <div class="zone-marker" aria-hidden="true"></div>
              <strong>{{ item.name }}</strong>
              <small>{{ activeZone === item.id ? '结果点位' : item.zone.split(' · ')[1] }}</small>
            </div>
          </div>
          <p class="muted boundary">点亮的是录像发生的摄像头区域，不代表角色当前位置。</p>
        </Card>
      </div>

      <Card title="角色检索">
        <Input.Search v-model:value="query" aria-label="输入合成角色" placeholder="输入合成角色，例如 阿特拉斯 或 atlas"
          enter-button="检索" :max-length="40" :loading="searching" :disabled="offline" @search="search" />
        <Space wrap class="shortcuts">
          <Button v-for="character in status?.characters ?? []" :key="character.id" size="small"
            :disabled="offline || searching" @click="search(character.id)">
            <span class="character-dot" :style="{ background: character.color }"></span>{{ character.name }}
          </Button>
        </Space>
        <div v-if="results.length" class="results" aria-live="polite">
          <div v-for="(hit, index) in results" :key="hit.id" class="result">
            <div>
              <strong>{{ hit.name }} · {{ hit.zone }}</strong>
              <Tag v-if="index === 0" color="blue">最近一次</Tag>
              <div class="muted">任务 {{ timestamp(hit.created) }} · 片段 {{ hit.begin.toFixed(2) }}s · 置信度 {{ Math.round(hit.score * 100) }}%</div>
            </div>
            <Button @click="open(hit)">跳到录像</Button>
          </div>
        </div>
        <Empty v-else :description="searched ? '未找到该角色的出现记录' : '先运行一次合成分析，再检索角色'" />
      </Card>

      <Card title="最近任务">
        <div v-if="status?.runs.length" class="results results-compact">
          <div v-for="item in status.runs" :key="item.id" class="result">
            <span>{{ status.sources.find((s) => s.id === item.source)?.name }} <span class="muted">· {{ timestamp(item.created) }}</span></span>
            <Tag :color="item.state === 'failed' ? 'red' : item.state === 'complete' ? 'green' : 'processing'">{{ stateText[item.state] }}</Tag>
          </div>
        </div>
        <Empty v-else description="暂无分析任务" />
      </Card>
    </div>

    <Modal :open="!!selected" :title="`${selected?.name ?? ''} · ${selected?.zone ?? ''}`" :footer="null" @cancel="close">
      <p v-if="playbackLoading">加载录像中…</p>
      <Alert v-else-if="playbackError" type="error" show-icon message="录像加载失败或已过期" />
      <video v-else-if="videoUrl" :src="videoUrl" controls playsinline class="archive" @loadedmetadata="seek" />
      <p v-if="selected" class="muted boundary">定位到片段 {{ selected.begin.toFixed(2) }} 秒</p>
    </Modal>
  </Page>
</template>

<style scoped>
.vision-layout { display: grid; gap: 16px; }
.vision-grid { display: grid; grid-template-columns: minmax(0, 1.12fr) minmax(0, 1fr); gap: 16px; }
.vision-card { min-width: 0; }
.muted { opacity: .66; font-size: 13px; }
.plugin-head { display: flex; gap: 12px; align-items: center; }
.plugin-icon { display: grid; width: 46px; height: 46px; place-items: center; border-radius: 10px;
  background: color-mix(in srgb, hsl(var(--primary)) 12%, transparent); color: hsl(var(--primary)); font-size: 26px; }
.plugin-switch { margin-inline-start: auto; }
.source-row { display: grid; gap: 8px; grid-template-columns: minmax(0, 1fr) auto; margin: 22px 0 16px; }
.boundary { margin: 14px 0 0; }
.run-alert { margin-top: 12px; }
.floor { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; min-height: 134px; align-items: center;
  padding: 12px; border: 1px dashed hsl(var(--border)); border-radius: 12px; background: hsl(var(--background)); }
.zone { display: grid; min-height: 93px; align-content: center; justify-items: center; gap: 4px;
  border: 1px solid hsl(var(--border)); border-radius: 9px; text-align: center; }
.zone small { opacity: .66; }
.zone-marker, .character-dot { display: inline-block; width: 8px; height: 8px; border-radius: 50%; background: currentColor; }
.zone-marker { opacity: .35; }
.zone-active { border-color: hsl(var(--primary)); color: hsl(var(--primary));
  background: color-mix(in srgb, hsl(var(--primary)) 9%, transparent); }
.zone-active .zone-marker { opacity: 1; }
.character-dot { margin-inline-end: 5px; }
.shortcuts { margin-top: 12px; }
.results { display: grid; gap: 8px; margin-top: 16px; }
.results-compact { margin-top: 0; }
.result { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 12px;
  border: 1px solid hsl(var(--border)); border-radius: 8px; }
.result strong { margin-inline-end: 8px; }
.archive { display: block; width: 100%; max-height: 62vh; background: #101724; border-radius: 8px; }
@media (max-width: 820px) { .vision-grid { grid-template-columns: 1fr; } }
</style>
