<script lang="ts" setup>
import type { RegionCatalogEntry } from '#/api/region-catalog';

import type { EventRow } from './api/types';
import type { WorkbenchBasemap } from './map/base-layers';
import type { MapPin } from './map/WorkbenchMap.vue';

import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';

import { useAccess } from '@vben/access';
import { preferences } from '@vben/preferences';
import { useAccessStore, useUserStore } from '@vben/stores';

import RegionCatalogSearch from '#/components/RegionCatalogSearch.vue';

import { lookupTianyanRegions } from './api';
import EvidencePane from './evidence/EvidencePane.vue';
import EvidenceThumb from './evidence/EvidenceThumb.vue';
import WorkbenchMap from './map/WorkbenchMap.vue';
import { resolveBasemap, supportsNormalWebGL } from './map/webgl';
import TimelineRibbon from './ribbon/TimelineRibbon.vue';
import { choosePlatformReturn, isTianyanMapFocus } from './state/layout';
import { observationLabel } from './state/model';
import { useWorkbench } from './state/useWorkbench';

const {
  actionError,
  activeObservation,
  applyRegion,
  autoLocked,
  before,
  browseRegion,
  bubblePaused,
  buckets,
  cameraEvidence,
  cameraHits,
  capabilities,
  clearTask,
  createTask,
  dragging,
  eventBusy,
  eventCursor,
  eventDetail,
  eventKind,
  eventRows,
  eventSearch,
  evidenceId,
  follow,
  followLatest,
  historyBusy,
  initialize,
  isRunning,
  issue,
  loadEvents,
  loadHistory,
  loadRegions,
  latestHit,
  loading,
  mapTarget,
  mutation,
  nodes,
  notice,
  openEvent,
  openRecent,
  pending,
  popup,
  ready,
  recentRows,
  regionBusy,
  regionNext,
  regionPath,
  regionQ,
  regions,
  review,
  routeBusy,
  routes,
  selectedObservation,
  selectedRegion,
  selectTask,
  setViewport,
  stopTask,
  targetRef,
  targetSamples,
  targetType,
  task,
  tasks,
} = useWorkbench();
const route = useRoute();
const router = useRouter();
const access = useAccessStore();
const { hasAccessByCodes } = useAccess();
const user = useUserStore();
const mapFocus = computed(() => isTianyanMapFocus(route));
const browserWebGL = supportsNormalWebGL();
const darkAvailable = ref(browserWebGL);
const layer = ref<WorkbenchBasemap>(resolveBasemap('dark', browserWebGL));
function applyDarkAvailability(available: boolean) {
  darkAvailable.value = available;
  layer.value = resolveBasemap(layer.value, available);
}
const rotation = ref(0);
const cardFocus = ref(false);
const narrow = ref(false);
let timer: ReturnType<typeof setInterval>;
let size: MediaQueryList | undefined;
const resize = () => {
  narrow.value = size?.matches ?? false;
};
const tiles = computed(() => {
  if (task.value || eventDetail.value) return [];
  const unique = [
    ...new Map(recentRows.value.map((row) => [row.cameraId, row])).values(),
  ];
  const index = unique.length ? rotation.value % unique.length : 0;
  const rotated = [...unique.slice(index), ...unique.slice(0, index)];
  return rotated.slice(0, narrow.value ? 3 : 5);
});
const pins = computed<MapPin[]>(() => {
  if (task.value)
    return cameraHits.value.map((row) => ({
      id: row.observationId,
      position: row.position,
      selected: row.observationId === activeObservation.value?.observationId,
      title: row.cameraName || row.cameraId || '机位',
    }));
  return eventRows.value
    .filter((x) => x.position)
    .map((row) => ({
      id: row.eventId,
      position: row.position,
      selected: row.eventId === eventDetail.value?.eventId,
      title: row.cameraName || row.title,
    }));
});
const regionName = computed(
  () => selectedRegion.value?.label ?? '全部授权区域',
);
const title = computed(
  () =>
    eventDetail.value?.title ??
    (task.value
      ? task.value.targetType === 'PERSON_DEMO'
        ? '人员演练 · ' + task.value.targetRef
        : '车辆演练 · ' + task.value.targetRef
      : '事件证据'),
);
const formatTime = (value: string) =>
  new Date(value).toLocaleTimeString('zh-CN', {
    hourCycle: 'h23',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
const listAtCurrentLevel = computed(
  () =>
    !!eventSearch.value.trim() ||
    [
      'CITY',
      'DISTRICT',
      'PREFECTURE',
      'city',
      'district',
      'prefecture',
    ].includes(selectedRegion.value?.level ?? ''),
);
const followLabel = {
  'catching-up': '正在追平',
  closed: '未连接',
  offline: '暂时离线',
  ready: '实时已追平',
};
const taskLabel: Record<string, string> = {
  FAILED: '失败',
  POLICY_REVOKED: '授权已撤回',
  RUNNING: '跟踪中',
  STARTING: '启动中',
  STOPPED: '已停止',
  STOPPING: '停止中',
};

function open(which: NonNullable<typeof popup.value>) {
  if (popup.value === which) {
    popup.value = undefined;
    return;
  }
  popup.value = which;
  if (which === 'region') browseRegion();
}
function openBucket(code: string, label: string) {
  popup.value = 'region';
  browseRegion();
  if (selectedRegion.value) browseRegion(selectedRegion.value);
  browseRegion({
    code,
    label,
    hasChildren: true,
    level: selectedRegion.value ? 'CITY' : 'PROVINCE',
  });
}
function browseLookupRegion(entry: RegionCatalogEntry, version: string) {
  if (version !== capabilities.value?.regionVersion) return;
  browseRegion(entry, undefined, true);
}

const collectionRegion = computed(
  () => regionPath.value.at(-1) ?? selectedRegion.value,
);
const canOpenRegionCollection = computed(
  () =>
    !!collectionRegion.value &&
    !!capabilities.value?.regionVersion &&
    hasAccessByCodes(['Image:Collection:Query']),
);
async function openRegionCollection() {
  const regionCode = collectionRegion.value?.code;
  const regionVersion = capabilities.value?.regionVersion;
  if (!canOpenRegionCollection.value || !regionCode || !regionVersion) return;
  await router.push({
    path: '/image/collection',
    query: { regionCode, regionVersion },
  });
}
function clickPin(id: string) {
  if (task.value) {
    const item = cameraHits.value.find((row) => row.observationId === id);
    if (item) review(item);
  } else {
    const item = eventRows.value.find((row) => row.eventId === id);
    if (item) openEvent(item);
  }
}
async function switchPlatformLayout() {
  const query = { ...route.query };
  if (!mapFocus.value) {
    delete query.layout;
    await router.replace({ path: route.path, query });
    return;
  }
  const target = choosePlatformReturn(
    [
      router.options.history.state.back,
      user.userInfo?.homePath,
      preferences.app.defaultHomePath,
    ],
    (path) => !!access.getMenuByPath(path),
  );
  if (target) await router.push(target);
  else
    await router.replace({
      path: route.path,
      query: { ...query, layout: 'console' },
    });
}
function keyboard(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    popup.value = undefined;
    return;
  }
  if (
    event.key !== '/' ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    (event.target instanceof HTMLElement &&
      (['INPUT', 'TEXTAREA', 'SELECT'].includes(event.target.tagName) ||
        event.target.isContentEditable))
  )
    return;
  event.preventDefault();
  popup.value = 'search';
  requestAnimationFrame(() =>
    document.querySelector<HTMLInputElement>('#ty-search')?.focus(),
  );
}
const byKey = (row: EventRow) => row.eventId;
onMounted(() => {
  size = matchMedia('(max-width: 740px)');
  size.addEventListener('change', resize);
  resize();
  timer = setInterval(() => {
    if (
      !bubblePaused.value &&
      !cardFocus.value &&
      !eventDetail.value &&
      !selectedObservation.value &&
      !document.hidden &&
      !document.querySelector('.ty-workspace :focus-visible')
    )
      rotation.value++;
  }, 9000);
  window.addEventListener('keydown', keyboard);
});
onBeforeUnmount(() => {
  clearInterval(timer);
  size?.removeEventListener('change', resize);
  window.removeEventListener('keydown', keyboard);
});
</script>

<template>
  <main
    class="ty-workspace"
    :class="{ 'ty-map-focus': mapFocus }"
    aria-label="天眼演练工作台"
    data-testid="tianyan-workspace"
  >
    <section v-if="loading && !ready" class="ty-gate ty-panel" role="status">
      正在读取演练配置…
    </section>
    <section v-else-if="!ready" class="ty-gate ty-panel">
      <h1>天眼演练工作台</h1>
      <button
        type="button"
        data-testid="tianyan-return-platform"
        @click="switchPlatformLayout"
      >
        {{ mapFocus ? '返回平台' : '地图模式' }}
      </button>
      <p>
        {{ issue || capabilities?.reason || '当前未启用演练，请联系管理员。' }}
      </p>
      <button v-if="issue" type="button" @click="initialize()">重试</button>
    </section>
    <template v-else>
      <WorkbenchMap
        :browser-webgl="browserWebGL"
        @dark-available="applyDarkAvailability"
        :layer="layer"
        :pins="pins"
        :routes="routes"
        :target="mapTarget"
        @drag="dragging = $event"
        @pin="clickPin"
        @viewport="setViewport"
      />
      <div class="ty-left">
        <nav class="ty-tools ty-panel" aria-label="地图控件">
          <button
            type="button"
            data-testid="tianyan-region-open"
            :aria-expanded="popup === 'region'"
            @click="open('region')"
          >
            ⌖ {{ regionName }}
          </button>
          <button
            type="button"
            :aria-expanded="popup === 'search'"
            @click="open('search')"
          >
            搜索 <kbd>/</kbd>
          </button>
          <button
            type="button"
            :aria-expanded="popup === 'layers'"
            @click="open('layers')"
          >
            图层
          </button>
          <button
            type="button"
            :aria-expanded="popup === 'tasks'"
            @click="open('tasks')"
          >
            跟踪
          </button>
          <button
            v-if="selectedRegion"
            type="button"
            data-testid="tianyan-neighbor-lock"
            :aria-pressed="autoLocked"
            @click="autoLocked = !autoLocked"
          >
            {{ autoLocked ? '已锁定' : '锁定' }}
          </button>
          <button
            type="button"
            data-testid="tianyan-return-platform"
            @click="switchPlatformLayout"
          >
            {{ mapFocus ? '返回平台' : '地图模式' }}
          </button>
        </nav>
        <section
          v-if="popup === 'region'"
          class="ty-popup ty-panel"
          aria-label="行政区域筛选"
        >
          <strong>行政区域筛选</strong>
          <RegionCatalogSearch
            :lookup="lookupTianyanRegions"
            :region-version="capabilities?.regionVersion"
            @select="browseLookupRegion"
          />
          <div class="ty-path">
            <button type="button" @click="browseRegion()">全部</button>
            <button
              v-for="(part, i) in regionPath"
              :key="part.code"
              type="button"
              @click="browseRegion(undefined, i + 1)"
            >
              {{ part.label }}
            </button>
          </div>
          <input
            v-model="regionQ"
            type="search"
            placeholder="按名称或编码筛选"
            aria-label="筛选本级行政区"
          />
          <div class="ty-rows">
            <button
              v-for="region in regions"
              :key="region.code"
              type="button"
              :data-testid="`tianyan-region-${region.code}`"
              @click="browseRegion(region)"
            >
              {{ region.label }}
              <small
                >{{ region.code }}{{ region.hasChildren ? ' ›' : '' }}</small
              >
            </button>
            <span v-if="regionBusy">加载行政区域…</span>
            <button v-if="regionNext" type="button" @click="loadRegions(true)">
              更多
            </button>
          </div>
          <button
            type="button"
            class="ty-primary"
            data-testid="tianyan-region-apply"
            @click="applyRegion"
          >
            应用范围
          </button>
          <button
            v-if="canOpenRegionCollection"
            type="button"
            data-testid="tianyan-open-region-collection"
            @click="openRegionCollection"
          >
            查看该区域的图像采集
          </button>
        </section>
        <section
          v-if="popup === 'search'"
          class="ty-popup ty-panel"
          aria-label="事件搜索"
        >
          <strong>近期事件</strong>
          <input
            id="ty-search"
            v-model="eventSearch"
            type="search"
            placeholder="搜索事件、机位、行政代码"
            aria-label="关键词"
          />
          <input
            v-model="eventKind"
            type="search"
            placeholder="按事件类型筛选（可选）"
            aria-label="事件类型"
          />
          <div class="ty-rows">
            <template v-if="listAtCurrentLevel">
              <button
                v-for="row in eventRows"
                :key="byKey(row)"
                type="button"
                @click="openEvent(row)"
              >
                {{ row.title }}
                <small
                  >{{ formatTime(row.occurredAt) }} ·
                  {{ row.cameraName || row.cameraId }}</small
                >
              </button>
              <button
                v-if="eventCursor"
                :disabled="eventBusy"
                type="button"
                @click="loadEvents(true)"
              >
                更多事件
              </button>
            </template>
            <template v-else>
              <button
                v-for="bucket in buckets"
                :key="bucket.regionCode"
                type="button"
                @click="openBucket(bucket.regionCode, bucket.label)"
              >
                {{ bucket.label }} <small>{{ bucket.count }} 条 ›</small>
              </button>
            </template>
            <span v-if="eventBusy">请求事件中…</span>
            <span
              v-else-if="
                !(listAtCurrentLevel ? eventRows.length : buckets.length)
              "
              >当前条件没有事件</span
            >
          </div>
        </section>
        <section
          v-if="popup === 'layers'"
          class="ty-popup ty-panel"
          aria-label="地图图层"
        >
          <button
            type="button"
            :aria-pressed="layer === 'standard'"
            @click="layer = 'standard'"
          >
            标准
          </button>
          <button
            type="button"
            :aria-pressed="layer === 'satellite'"
            @click="layer = 'satellite'"
          >
            卫星
          </button>
          <button
            type="button"
            :aria-pressed="layer === 'dark'"
            :disabled="!darkAvailable"
            :title="darkAvailable ? undefined : '深色需要 WebGL'"
            @click="layer = 'dark'"
          >
            深色
          </button>
          <p v-if="!darkAvailable" role="status">
            深色需要 WebGL；当前仍可使用标准或卫星。
          </p>
        </section>
        <section
          v-if="popup === 'tasks'"
          class="ty-popup ty-panel"
          aria-label="跟踪任务"
        >
          <strong>新建演练跟踪</strong>
          <label
            >对象
            <select v-model="targetType" data-testid="tianyan-task-target-type">
              <option value="VEHICLE_DEMO">车辆演练</option>
              <option value="PERSON_DEMO">人员演练</option>
            </select>
          </label>
          <label
            >演练样本
            <select v-model="targetRef" data-testid="tianyan-task-target-id">
              <option
                v-for="sample in targetSamples"
                :key="sample"
                :value="sample"
              >
                {{ sample }}
              </option>
            </select>
          </label>
          <p>
            {{
              selectedRegion
                ? `创建时固定机位范围：${selectedRegion.label}`
                : '先选择行政区域再创建任务。'
            }}
          </p>
          <button
            type="button"
            class="ty-primary"
            data-testid="tianyan-task-create"
            :disabled="mutation || !selectedRegion"
            @click="createTask"
          >
            开始跟踪
          </button>
          <p v-if="actionError" role="alert">{{ actionError }}</p>
          <div class="ty-rows">
            <button
              v-for="item in tasks"
              :key="item.taskId"
              :data-testid="`tianyan-task-${item.taskId}`"
              type="button"
              @click="selectTask(item.taskId)"
            >
              {{ item.targetRef }}
              <small>{{ taskLabel[item.state] || item.state }}</small>
            </button>
          </div>
        </section>
      </div>

      <aside
        v-if="task || eventDetail"
        class="ty-current ty-panel"
        :aria-label="title"
      >
        <header>
          <div>
            <small>{{
              task ? taskLabel[task.state] || task.state : '事件详情'
            }}</small>
            <h1>{{ title }}</h1>
          </div>
          <button
            type="button"
            aria-label="收起证据和任务面板"
            @click="eventDetail ? (eventDetail = undefined) : clearTask()"
          >
            ×
          </button>
        </header>
        <p v-if="eventDetail">
          {{ formatTime(eventDetail.occurredAt) }} ·
          {{ eventDetail.cameraName || eventDetail.cameraId }}
        </p>
        <p v-else-if="activeObservation">
          {{ formatTime(activeObservation.observedAt) }} ·
          {{
            activeObservation.kind === 'HIT'
              ? activeObservation.cameraName || activeObservation.cameraId
              : observationLabel[activeObservation.kind]
          }}
        </p>
        <p v-if="task && latestHit" class="ty-secondary">
          最后一次命中：{{ latestHit.cameraName || latestHit.cameraId }} ·
          {{ formatTime(latestHit.observedAt) }}
        </p>
        <EvidencePane :evidence-id="evidenceId" :title="title" />
        <div v-if="task" class="ty-current-actions">
          <button
            v-if="selectedObservation"
            type="button"
            @click="followLatest"
          >
            回到最新
          </button>
          <button
            v-if="isRunning"
            type="button"
            data-testid="tianyan-task-stop"
            :disabled="mutation || task.state === 'STOPPING'"
            @click="stopTask"
          >
            停止跟踪
          </button>
        </div>
        <p v-if="actionError" role="alert">{{ actionError }}</p>
        <small v-if="task"
          >{{ task.targetType === 'PERSON_DEMO' ? '步行' : '驾车' }}参考路线 ·
          非实际轨迹
          {{
            routeBusy
              ? ' · 规划中'
              : routes.some((x) => x.status !== 'READY')
                ? ' · 部分路线不可用'
                : ''
          }}
        </small>
      </aside>

      <section
        v-if="tiles.length || (task && cameraEvidence.length)"
        :class="['ty-cards', { 'ty-camera-cards': task }]"
        aria-label="机位抓拍"
        @mouseenter="cardFocus = true"
        @mouseleave="cardFocus = false"
        @focusin="cardFocus = true"
        @focusout="cardFocus = false"
      >
        <template v-if="task">
          <button
            v-for="row in cameraEvidence.slice(0, narrow ? 3 : 5)"
            :key="row.cameraId || row.observationId"
            type="button"
            class="ty-panel"
            @click="review(row)"
          >
            <EvidenceThumb
              :evidence-id="row.evidenceId!"
              :alt="row.cameraName || '机位抓拍'"
            />
            <strong>{{ row.cameraName || row.cameraId }}</strong
            ><small>最后可用截图 · {{ formatTime(row.observedAt) }}</small>
          </button>
        </template>
        <template v-else>
          <button
            v-for="row in tiles"
            :key="row.eventId"
            type="button"
            class="ty-panel"
            @click="openRecent(row)"
          >
            <EvidenceThumb
              :evidence-id="row.evidenceId"
              :alt="row.cameraName || '事件抓拍'"
            />
            <strong>{{ row.title || row.cameraName || row.cameraId }}</strong
            ><small
              >{{ formatTime(row.occurredAt) }} ·
              {{ row.cameraName || row.cameraId }}</small
            >
          </button>
        </template>
      </section>

      <TimelineRibbon
        v-if="task"
        class="ty-ribbon-slot"
        :active="activeObservation"
        :before="before"
        :busy="historyBusy"
        :nodes="nodes"
        :pending="pending"
        :reviewing="!!selectedObservation"
        :task-running="isRunning"
        @history="loadHistory"
        @latest="followLatest"
        @select="review"
      />
      <div class="ty-foot">
        <span
          class="ty-status ty-panel"
          role="status"
          data-testid="tianyan-feed-status"
          >{{ followLabel[follow] }}</span
        >
        <button
          v-if="!task && tiles.length"
          type="button"
          class="ty-panel"
          :aria-pressed="bubblePaused"
          @click="bubblePaused = !bubblePaused"
        >
          {{ bubblePaused ? '继续滚动' : '暂停滚动' }}
        </button>
      </div>
      <p v-if="notice" class="ty-notice ty-panel" role="status">
        {{ notice }}
        <button type="button" aria-label="关闭提示" @click="notice = ''">
          ×
        </button>
      </p>
    </template>
  </main>
</template>

<style scoped>
.ty-workspace {
  position: relative;
  isolation: isolate;
  min-height: calc(100dvh - 64px);
  min-width: 0;
  overflow: hidden;
  background: hsl(var(--background));
  color: hsl(var(--foreground));
}
.ty-workspace.ty-map-focus {
  min-height: 100dvh;
}
.ty-panel {
  background: hsl(var(--card));
  border: 1px solid hsl(var(--border));
  border-radius: 10px;
  box-shadow: 0 4px 18px #10192535;
  color: hsl(var(--foreground));
}
.ty-gate {
  position: relative;
  margin: 16dvh auto 0;
  width: min(440px, 94%);
  padding: 18px;
}
.ty-left {
  position: absolute;
  top: 12px;
  left: 12px;
  max-width: calc(100% - 24px);
  z-index: 5;
}
.ty-tools {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  padding: 5px;
}
.ty-tools button,
.ty-popup button,
.ty-current button,
.ty-foot button,
.ty-notice button {
  border: 1px solid hsl(var(--border));
  border-radius: 6px;
  padding: 4px 7px;
  font-size: 12px;
}
.ty-tools kbd {
  font-size: 10px;
  color: hsl(var(--muted-foreground));
}
.ty-tools button[aria-pressed='true'],
.ty-popup button[aria-pressed='true'] {
  background: hsl(var(--muted));
  font-weight: 700;
}
.ty-popup {
  width: min(355px, calc(100vw - 24px));
  max-height: min(60dvh, 460px);
  overflow: auto;
  margin-top: 7px;
  padding: 9px;
  display: grid;
  gap: 7px;
  font-size: 12px;
}
.ty-popup input,
.ty-popup select {
  width: 100%;
  max-width: 100%;
  padding: 5px 7px;
  border-radius: 5px;
  border: 1px solid hsl(var(--border));
  background: hsl(var(--background));
}
.ty-popup label {
  display: grid;
  grid-template-columns: 65px 1fr;
  align-items: center;
}
.ty-path {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}
.ty-rows {
  display: grid;
  gap: 3px;
  min-width: 0;
}
.ty-rows button {
  text-align: left;
  overflow: hidden;
  text-overflow: ellipsis;
}
.ty-rows small {
  margin-left: 5px;
  color: hsl(var(--muted-foreground));
}
.ty-primary {
  background: hsl(var(--primary));
  color: hsl(var(--primary-foreground));
}
.ty-current {
  position: absolute;
  z-index: 4;
  top: 12px;
  right: 12px;
  width: min(335px, 33%);
  padding: 10px;
  display: grid;
  gap: 6px;
  max-height: calc(100% - 185px);
  overflow: auto;
  font-size: 12px;
}
.ty-current header {
  display: flex;
  justify-content: space-between;
  align-items: start;
  gap: 5px;
}
.ty-current h1 {
  font-size: 17px;
}
.ty-current small,
.ty-secondary {
  color: hsl(var(--muted-foreground));
}
.ty-current-actions {
  display: flex;
  gap: 5px;
}
.ty-cards {
  position: absolute;
  bottom: 55px;
  left: 12px;
  right: 12px;
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(130px, 182px));
  max-width: 940px;
  gap: 7px;
  z-index: 3;
}
.ty-cards.ty-camera-cards {
  bottom: 168px;
  right: 36%;
}
.ty-cards button {
  display: grid;
  min-width: 0;
  overflow: hidden;
  text-align: left;
}
.ty-cards strong,
.ty-cards small {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  padding: 2px 5px;
  font-size: 11px;
}
.ty-cards small {
  color: hsl(var(--muted-foreground));
}
.ty-ribbon-slot {
  position: absolute;
  bottom: 41px;
  left: 12px;
  right: 12px;
  max-width: min(850px, calc(100% - 365px));
  z-index: 4;
}
.ty-foot {
  position: absolute;
  bottom: 9px;
  left: 12px;
  display: flex;
  gap: 4px;
  z-index: 4;
  font-size: 11px;
}
.ty-status {
  padding: 3px 6px;
}
.ty-notice {
  position: absolute;
  left: 12px;
  top: 53px;
  max-width: min(475px, calc(100vw - 24px));
  padding: 5px 8px;
  z-index: 4;
  font-size: 11px;
}
.ty-workspace button:focus-visible,
.ty-workspace input:focus-visible,
.ty-workspace select:focus-visible {
  outline: 2px solid hsl(var(--ring));
  outline-offset: 1px;
}
.ty-workspace button:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}
@media (max-width: 740px) {
  .ty-workspace {
    min-height: calc(100dvh - 54px);
    display: flex;
    flex-direction: column;
    justify-content: flex-end;
    gap: 6px;
    padding: 340px 8px 8px;
  }
  .ty-current,
  .ty-cards,
  .ty-cards.ty-camera-cards,
  .ty-ribbon-slot,
  .ty-foot {
    position: relative;
    inset: auto;
    width: 100%;
    max-width: none;
    max-height: none;
  }
  .ty-current {
    order: 4;
  }
  .ty-cards {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
  .ty-ribbon-slot {
    order: 3;
  }
  .ty-foot {
    order: 5;
  }
  .ty-left {
    left: 8px;
    right: 8px;
  }
}
</style>
