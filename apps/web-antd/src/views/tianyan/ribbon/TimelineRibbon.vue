<script lang="ts" setup>
import type { Observation } from '../api/types';
import type { TimelineNode } from '../state/model';

import { computed, nextTick, ref, watch } from 'vue';

import { observationLabel } from '../state/model';

const props = defineProps<{
  active?: Observation;
  before?: string;
  busy: boolean;
  nodes: TimelineNode[];
  pending: number;
  reviewing: boolean;
  taskRunning: boolean;
}>();
const emit = defineEmits<{
  history: [];
  latest: [];
  select: [observation: Observation];
}>();
const collapsed = ref(false);
const rail = ref<HTMLElement>();
const activeIndex = computed(() =>
  props.nodes.findIndex(
    (node) =>
      props.active && node.observationIds.includes(props.active.observationId),
  ),
);
const clock = (time: string) =>
  new Intl.DateTimeFormat('zh-CN', {
    hourCycle: 'h23',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).format(new Date(time));
function invoke(index: number, focus: boolean) {
  const node = props.nodes[index];
  if (!node) return;
  emit('select', node.last);
  if (focus)
    void nextTick(() => {
      const n = rail.value?.querySelectorAll<HTMLButtonElement>(
        '[data-observation-node]',
      )[index];
      n?.focus({ preventScroll: true });
      n?.scrollIntoView({
        block: 'nearest',
        inline: 'nearest',
        behavior: 'instant',
      });
    });
}
function keyboard(event: KeyboardEvent, i: number) {
  const key = event.key;
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(key)) return;
  event.preventDefault();
  invoke(
    key === 'Home'
      ? 0
      : key === 'End'
        ? props.nodes.length - 1
        : i + (key === 'ArrowRight' ? 1 : -1),
    true,
  );
}
watch(
  () => [props.nodes.length, props.reviewing, collapsed.value],
  async () => {
    await nextTick();
    if (!props.reviewing && rail.value)
      rail.value.scrollLeft = rail.value.scrollWidth;
  },
);
</script>

<template>
  <section
    class="ty-ribbon ty-panel"
    aria-label="跟踪时间轴"
    data-testid="tianyan-timeline"
  >
    <div class="ty-ribbon-head">
      <strong>跟踪时间轴</strong>
      <span role="status">{{
        !taskRunning
          ? '任务已结束'
          : reviewing
            ? `回看中${pending ? ` · +${pending} 条` : ''}`
            : '● 跟随最新'
      }}</span>
      <button
        v-if="reviewing"
        type="button"
        data-testid="tianyan-return-to-latest"
        @click="emit('latest')"
      >
        回到最新
      </button>
      <button
        v-if="before && !collapsed"
        type="button"
        :disabled="busy"
        @click="emit('history')"
      >
        {{ busy ? '加载中…' : '更早' }}
      </button>
      <button
        type="button"
        :aria-expanded="!collapsed"
        aria-controls="ty-ribbon-rail"
        @click="collapsed = !collapsed"
      >
        {{ collapsed ? '展开' : '收起' }}
      </button>
    </div>
    <div
      v-if="!collapsed"
      id="ty-ribbon-rail"
      ref="rail"
      class="ty-ribbon-rail"
      role="group"
      aria-label="观测记录，左右键切换"
    >
      <div v-if="!nodes.length" class="ty-ribbon-empty">
        {{ taskRunning ? '等待首次演练观测' : '没有可查看的观测' }}
      </div>
      <button
        v-for="(node, i) in nodes"
        :key="node.id"
        type="button"
        data-observation-node
        :data-testid="`tianyan-observation-${node.last.observationId}`"
        :class="[
          'ty-ribbon-node',
          {
            gap: node.last.kind !== 'HIT',
            error:
              node.last.kind === 'ERROR' || node.last.kind === 'SOURCE_GAP',
          },
        ]"
        :aria-current="i === activeIndex"
        :tabindex="i === activeIndex || (activeIndex < 0 && i === 0) ? 0 : -1"
        @click="invoke(i, false)"
        @keydown="keyboard($event, i)"
      >
        <time :datetime="node.last.observedAt"
          >{{ clock(node.first.observedAt)
          }}{{ node.count > 1 ? `–${clock(node.last.observedAt)}` : '' }}</time
        >
        <span class="ty-ribbon-dot" aria-hidden="true"></span>
        <span class="ty-ribbon-card">
          <strong>{{
            node.last.kind === 'HIT'
              ? node.last.cameraName || node.last.cameraId || '命中机位'
              : observationLabel[node.last.kind]
          }}</strong>
          <small>{{
            node.count > 1
              ? `${node.count} 次同类观测`
              : node.last.kind === 'HIT'
                ? '有机位观测'
                : '不更新位置'
          }}</small>
        </span>
      </button>
    </div>
  </section>
</template>

<style scoped>
.ty-ribbon {
  padding: 6px;
  min-width: 0;
}
.ty-ribbon-head {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 3px 5px 6px;
  border-bottom: 1px solid hsl(var(--border));
  font-size: 11px;
}
.ty-ribbon-head > strong {
  white-space: nowrap;
  font-size: 13px;
}
.ty-ribbon-head > span {
  margin-left: auto;
  color: #30988b;
  font-weight: 600;
}
.ty-ribbon-head button {
  white-space: nowrap;
  border: 1px solid hsl(var(--border));
  padding: 3px 5px;
  border-radius: 5px;
}
.ty-ribbon-rail {
  display: flex;
  overflow: auto;
  min-width: 0;
  padding: 6px 3px;
  overscroll-behavior-inline: contain;
  scrollbar-width: thin;
}
.ty-ribbon-empty {
  padding: 9px;
  color: hsl(var(--muted-foreground));
  font-size: 12px;
}
.ty-ribbon-node {
  position: relative;
  display: grid;
  grid-template-rows: 15px 17px auto;
  justify-items: center;
  flex: 1 0 119px;
  max-width: 153px;
  padding: 0 4px;
  white-space: nowrap;
  text-align: center;
}
.ty-ribbon-node time {
  font-size: 10px;
  color: hsl(var(--muted-foreground));
  font-variant-numeric: tabular-nums;
}
.ty-ribbon-dot {
  position: relative;
  display: grid;
  place-items: center;
  width: 100%;
}
.ty-ribbon-dot::before {
  content: '';
  position: absolute;
  height: 1px;
  background: hsl(var(--border));
  width: calc(100% + 8px);
}
.ty-ribbon-dot::after {
  content: '';
  z-index: 1;
  border-radius: 100%;
  width: 9px;
  height: 9px;
  background: #4db5a8;
}
.ty-ribbon-node.gap .ty-ribbon-dot::after {
  border: 2px solid #bb895d;
  border-radius: 2px;
  transform: rotate(45deg);
  background: hsl(var(--card));
}
.ty-ribbon-node.error .ty-ribbon-dot::after {
  border-color: #929ba0;
}
.ty-ribbon-node[aria-current='true'] .ty-ribbon-dot::after {
  background: #dd5968;
}
.ty-ribbon-card {
  display: grid;
  width: 100%;
  border: 1px solid hsl(var(--border));
  border-radius: 6px;
  background: hsl(var(--muted));
  padding: 4px;
  line-height: 1.2;
}
.ty-ribbon-card strong {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  font-size: 11px;
}
.ty-ribbon-card small {
  font-size: 9px;
  color: hsl(var(--muted-foreground));
}
.ty-ribbon-node.gap .ty-ribbon-card {
  border-style: dashed;
}
.ty-ribbon-node[aria-current='true'] .ty-ribbon-card {
  border: 1px solid #dd5968;
}
.ty-ribbon-node:focus-visible {
  outline: 2px solid hsl(var(--ring));
  outline-offset: -2px;
  border-radius: 5px;
}
</style>
