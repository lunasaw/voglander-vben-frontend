<script setup lang="ts">
import type { Starter } from './graph';

import type {
  FlowEdge,
  FlowGraph,
  FlowNode,
  FlowPlugin,
} from '#/api/vision/plugin-flows';

import {
  computed,
  nextTick,
  onBeforeUnmount,
  ref,
  shallowRef,
  useId,
  watch,
} from 'vue';

import {
  ArrowDown,
  ChevronRight,
  Eye,
  GripVertical,
  ImagePlus,
  Inbox,
  Link2,
  Maximize,
  Plus,
  Sun,
  Unlink2,
  X,
} from '@vben/icons';

import { useResizeObserver } from '@vueuse/core';

import { analyze, binding, connect, moveNode, quickStart } from './graph';
import { iconFor, portLabel, t } from './labels';
import {
  displayGraph,
  frame,
  height,
  reversed,
  width,
  wireRoute,
} from './layout';

const props = defineProps<{
  plugins: FlowPlugin[];
  graph: FlowGraph;
  selected?: string;
  invalid?: string;
  compact: boolean;
  locked: boolean;
}>();
const emit = defineEmits<{
  choose: [id?: string];
  update: [graph: FlowGraph];
  openLibrary: [];
  preset: [key: Starter];
  drop: [plugin: FlowPlugin, x: number, y: number];
  remove: [id: string];
}>();
const viewport = ref<HTMLElement>();
const marker = useId();
const scale = ref(1);
const origin = ref('');
const feedback = ref('');
const edge = shallowRef<FlowEdge>();
const preview = shallowRef<FlowGraph>();
const ghost = shallowRef<{ name: string; x: number; y: number }>();
const displayed = computed(() => displayGraph(props.graph));
const rendered = computed(() => preview.value ?? displayed.value);
const stage = ref<HTMLElement>();
const analysis = computed(() => analyze(props.graph, props.plugins));
const entries = computed(() => {
  const list = rendered.value.nodes.map((node) => ({
    node,
    p: binding(props.plugins, node),
    index: analysis.value.order.indexOf(node.id),
  }));
  return props.compact
    ? list.toSorted(
        (a, b) => (a.index < 0 ? 99 : a.index) - (b.index < 0 ? 99 : b.index),
      )
    : list;
});
const extent = computed(() => ({
  w: Math.max(frame.w, ...rendered.value.nodes.map((n) => n.x + width + 68)),
  h: Math.max(frame.h, ...rendered.value.nodes.map((n) => n.y + height + 28)),
}));
const wires = computed(() =>
  rendered.value.edges.flatMap((link) => {
    const start = rendered.value.nodes.find((n) => n.id === link.from);
    const end = rendered.value.nodes.find((n) => n.id === link.to);
    return start && end ? [{ link, ...wireRoute(start, end) }] : [];
  }),
);
const presets = computed(() =>
  (['capture', 'metric', 'person'] as const).map((key) => ({
    key,
    available: !!quickStart(key, props.plugins),
  })),
);
function label(id: string) {
  return entries.value.find((e) => e.node.id === id)?.p?.name ?? id;
}
function focusNode(id: string) {
  const target = viewport.value?.querySelector<HTMLElement>(
    `[data-testid="flow-node-${id}"]`,
  );
  target?.focus({ preventScroll: true });
  target?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}
function fit() {
  const box = viewport.value;
  if (!box || props.compact) return;
  scale.value = Math.min(
    1,
    Math.max(
      0.1,
      Math.min(
        box.clientWidth / extent.value.w,
        box.clientHeight / extent.value.h,
      ),
    ),
  );
  void nextTick(() => box.scrollTo(0, 0));
}
useResizeObserver(viewport, () => {
  if (
    !preview.value &&
    displayed.value !== props.graph &&
    viewport.value?.clientWidth
  )
    fit();
});
function cancel() {
  origin.value = '';
  edge.value = undefined;
  feedback.value = '';
  cancelDrag?.();
}
function output(id: string) {
  if (props.locked) return;
  edge.value = undefined;
  feedback.value = '';
  origin.value = origin.value === id ? '' : id;
}
function input(id: string) {
  if (props.locked) return;
  if (!origin.value) {
    feedback.value = t('needOutput');
    return;
  }
  const linked = connect(props.graph, props.plugins, origin.value, id);
  if (!linked) {
    feedback.value = t('port');
    return;
  }
  emit('update', { ...props.graph, edges: [...props.graph.edges, linked] });
  cancel();
  void nextTick(() => focusNode(id));
}
function chooseEdge(link: FlowEdge) {
  cancel();
  edge.value = link;
}
function disconnect() {
  const from = edge.value?.from;
  if (!from || props.locked) return;
  emit('update', {
    ...props.graph,
    edges: props.graph.edges.filter((e) => e.from !== from),
  });
  cancel();
  void nextTick(() => focusNode(from));
}
function moveKey(event: KeyboardEvent, n: FlowNode) {
  if (props.locked) return;
  if (event.key === 'Delete' || event.key === 'Backspace') {
    event.preventDefault();
    emit('remove', n.id);
    return;
  }
  const offset = new Map<string, [number, number]>([
    ['ArrowDown', [0, 1]],
    ['ArrowLeft', [-1, 0]],
    ['ArrowRight', [1, 0]],
    ['ArrowUp', [0, -1]],
  ]);
  const delta = offset.get(event.key);
  if (!delta) return;
  event.preventDefault();
  const by = event.shiftKey ? 40 : 8;
  emit(
    'update',
    moveNode(displayed.value, n.id, n.x + delta[0] * by, n.y + delta[1] * by),
  );
  void nextTick(() => focusNode(n.id));
}
// The same pointer gesture moves nodes and places new plugins. Commit only on release.
let cancelDrag: (() => void) | undefined;
function drag(event: PointerEvent, item: FlowNode | FlowPlugin) {
  const box = viewport.value;
  if (
    !box ||
    props.compact ||
    props.locked ||
    event.button !== 0 ||
    !event.isPrimary
  )
    return;
  cancelDrag?.();
  const handle = event.currentTarget as HTMLElement;
  const sx = event.clientX + box.scrollLeft;
  const sy = event.clientY + box.scrollTop;
  let moved = false;
  const pid = event.pointerId;
  function cleanup() {
    handle.removeEventListener('pointermove', move);
    handle.removeEventListener('pointerup', finish);
    handle.removeEventListener('pointercancel', cleanup);
    handle.removeEventListener('lostpointercapture', cleanup);
    window.removeEventListener('blur', cleanup);
    if (handle.hasPointerCapture(pid)) handle.releasePointerCapture(pid);
    preview.value = undefined;
    ghost.value = undefined;
    cancelDrag = undefined;
  }
  function move(e: PointerEvent) {
    if (e.pointerId !== pid || !box) return;
    const dx = e.clientX + box.scrollLeft - sx;
    const dy = e.clientY + box.scrollTop - sy;
    if (!moved && Math.hypot(dx, dy) < 6) return;
    moved = true;
    if ('id' in item)
      preview.value = moveNode(
        displayed.value,
        item.id,
        item.x + dx / scale.value,
        item.y + dy / scale.value,
      );
    else ghost.value = { name: item.name, x: e.clientX, y: e.clientY };
  }
  function finish(e: PointerEvent) {
    if (e.pointerId !== pid || !box) return;
    move(e);
    const next = preview.value;
    cleanup();
    if (!moved || props.locked) return;
    // Pointer capture produces a synthetic click on the handle even after dragging.
    const suppress = (click: Event) => {
      click.stopImmediatePropagation();
      click.preventDefault();
    };
    handle.addEventListener('click', suppress, { capture: true, once: true });
    setTimeout(() => handle.removeEventListener('click', suppress, true), 0);
    if (next) emit('update', next);
    else if ('name' in item) {
      const bounds = box.getBoundingClientRect();
      const plane = stage.value?.getBoundingClientRect() ?? bounds;
      if (
        e.clientX >= bounds.left &&
        e.clientX < bounds.right &&
        e.clientY >= bounds.top &&
        e.clientY < bounds.bottom
      )
        emit(
          'drop',
          item,
          (e.clientX - plane.left) / scale.value - width / 2,
          (e.clientY - plane.top) / scale.value - height / 2,
        );
    }
  }
  handle.setPointerCapture(pid);
  cancelDrag = cleanup;
  handle.addEventListener('pointermove', move);
  handle.addEventListener('pointerup', finish);
  handle.addEventListener('pointercancel', cleanup);
  handle.addEventListener('lostpointercapture', cleanup);
  window.addEventListener('blur', cleanup);
}
watch(() => [props.compact, props.locked, props.graph], cancel);
onBeforeUnmount(cancel);
defineExpose({ drag, focusNode, fit, cancel });
</script>
<template>
  <section
    class="canvas"
    :class="{ compact }"
    data-testid="flow-canvas"
    :aria-label="t('canvas')"
    @keydown.esc="cancel"
  >
    <div
      ref="viewport"
      class="viewport"
      :class="{ dropping: ghost }"
      @click.self="
        cancel();
        emit('choose');
      "
    >
      <div v-if="!entries.length" class="empty">
        <div class="illustration" aria-hidden="true">
          <span><ImagePlus :size="23" /></span><i></i><b><Plus :size="21" /></b><i></i><span><Inbox :size="23" /></span>
        </div>
        <h3>{{ t('start') }}</h3>
        <p>{{ compact ? t('touchHint') : t('dragHint') }}</p>
        <button
          type="button"
          class="first"
          :disabled="locked"
          @click="emit('openLibrary')"
        >
          <Plus :size="16" />{{ t('first') }}
        </button>
        <div class="presets">
          <small>{{ t('starters') }}</small>
          <button
            v-for="s in presets"
            :key="s.key"
            type="button"
            :disabled="locked || !s.available"
            @click="emit('preset', s.key)"
          >
            <component
              :is="
                s.key === 'capture' ? ImagePlus : s.key === 'person' ? Eye : Sun
              "
              :size="16"
            />
            {{ t(s.key) }}<ChevronRight :size="13" />
          </button>
        </div>
      </div>
      <div
        v-else
        :style="
          compact
            ? undefined
            : {
                width: `${extent.w * scale}px`,
                height: `${extent.h * scale}px`,
              }
        "
        class="scroller"
      >
        <div
          ref="stage"
          class="stage"
          :style="
            compact
              ? undefined
              : {
                  width: `${extent.w}px`,
                  height: `${extent.h}px`,
                  transform: `translate(-50%, -50%) scale(${scale})`,
                }
          "
          @click.self="
            cancel();
            emit('choose');
          "
        >
          <svg
            v-if="!compact"
            width="100%"
            height="100%"
            class="wires"
            aria-hidden="true"
          >
            <defs>
              <marker
                :id="marker"
                markerWidth="6"
                markerHeight="6"
                refX="5"
                refY="3"
                orient="auto"
              >
                <path d="M0 0L6 3L0 6Z" fill="currentColor" />
              </marker>
            </defs>
            <path
              v-for="line in wires"
              :key="line.link.from"
              :d="line.path"
              :marker-end="`url(#${marker})`"
              fill="none"
              stroke="currentColor"
              :stroke-width="edge?.from === line.link.from ? 3 : 2"
            />
          </svg>
          <template v-for="{ node, p, index } in entries" :key="node.id">
            <div
              class="node"
              :style="
                compact
                  ? undefined
                  : {
                      left: `${node.x}px`,
                      top: `${node.y}px`,
                      width: `${width}px`,
                      height: `${height}px`,
                    }
              "
              :data-category="p?.category"
              :class="{
                selected: node.id === selected,
                problem: node.id === invalid || !p?.available,
                reverse: !compact && reversed(node),
              }"
            >
              <button
                class="body"
                type="button"
                :aria-label="p?.name ?? node.kind"
                :aria-pressed="node.id === selected"
                :disabled="locked"
                :data-testid="`flow-node-${node.id}`"
                :data-plugin-id="node.pluginId"
                @pointerdown="drag($event, node)"
                @keydown="moveKey($event, node)"
                @click="
                  cancel();
                  emit('choose', node.id);
                "
              >
                <span class="node-top"><span class="symbol"><component :is="iconFor(node.kind)" :size="17" /></span><strong>{{ p?.name ?? node.kind }}</strong><GripVertical v-if="!compact" :size="14" /><ChevronRight
                    v-else
                    :size="15"
                /></span>
                <small>{{ index < 0 ? t('unlinked') : `0${index + 1}`.slice(-2) }} ·
                  {{ node.version }} ·
                  {{
                    p?.runtime === 'BUILTIN' ? t('builtin') : node.instanceId
                  }}</small>
                <span class="detail">{{
                  !p?.available
                    ? t('binding')
                    : p.parameters.length
                      ? p.parameters
                          .map((v) => `${v.label} ${node.config[v.key] ?? '—'}`)
                          .join(' · ')
                      : [portLabel(p.input), portLabel(p.output)]
                          .filter(Boolean)
                          .join(' → ')
                }}</span>
              </button>
              <button
                v-if="p?.input"
                class="port in"
                :data-testid="`flow-in-${node.id}`"
                :data-port="p.input"
                type="button"
                :disabled="locked"
                :class="{
                  match: origin && connect(graph, plugins, origin, node.id),
                }"
                :aria-label="`${p.name} ${t('input')} ${p.input}`"
                :title="`${t('input')} · ${portLabel(p.input)}`"
                @click="input(node.id)"
              >
                <span v-if="compact">{{ t('input') }} · {{ portLabel(p.input) }}</span>
              </button>
              <button
                v-if="p?.output"
                class="port out"
                :data-testid="`flow-out-${node.id}`"
                :data-port="p.output"
                type="button"
                :disabled="locked"
                :aria-pressed="origin === node.id"
                :aria-label="`${p.name} ${t('output')} ${p.output}`"
                :title="`${t('output')} · ${portLabel(p.output)}`"
                @click="output(node.id)"
              >
                <span v-if="compact">{{ t('output') }} · {{ portLabel(p.output) }}</span>
              </button>
            </div>
            <button
              v-for="wire in wires.filter((w) => w.link.from === node.id)"
              :key="wire.link.to"
              class="edge"
              type="button"
              :disabled="locked"
              :data-testid="`flow-edge-${wire.link.from}-${wire.link.to}`"
              :aria-pressed="edge?.from === node.id"
              :aria-label="`${label(node.id)} → ${label(wire.link.to)} · ${wire.link.fromPort}`"
              :style="
                compact
                  ? undefined
                  : { left: `${wire.left}px`, top: `${wire.top}px` }
              "
              @click="chooseEdge(wire.link)"
            >
              <ArrowDown v-if="compact" :size="16" /><ChevronRight
                v-else
                :style="{ transform: `rotate(${wire.angle}deg)` }"
                :size="14"
              /><span v-if="compact">{{ portLabel(wire.link.fromPort) }} ·
                {{ label(wire.link.to) }}</span>
            </button>
          </template>
        </div>
      </div>
    </div>
    <div v-if="entries.length" class="bottom">
      <div v-if="!compact" class="zoom">
        <button
          type="button"
          :aria-label="t('zoomOut')"
          :disabled="scale <= 0.25"
          @click="scale = Math.max(0.25, scale - 0.1)"
        >
          −
        </button>
        <button type="button" @click="scale = 1">
          {{ Math.round(scale * 100) }}%
        </button>
        <button
          type="button"
          :aria-label="t('zoomIn')"
          :disabled="scale >= 1.5"
          @click="scale = Math.min(1.5, scale + 0.1)"
        >
          +
        </button>
        <button
          type="button"
          :aria-label="t('fit')"
          :title="t('fit')"
          @click="fit"
        >
          <Maximize :size="14" />
        </button>
      </div>
      <div class="prompt" role="status">
        <template v-if="edge">
          <span>{{ label(edge.from) }} → {{ label(edge.to) }}</span>
          <button type="button" :disabled="locked" @click="disconnect">
            <Unlink2 :size="15" />{{ t('disconnect') }}
          </button>
        </template>
        <template v-else>
          <Link2 :size="14" /><span :class="{ error: feedback }">{{
            feedback ||
            (origin
              ? `${label(origin)} · ${t('pending')}`
              : analysis.problem
                ? t('hints')
                : t('complete'))
          }}</span>
        </template>
        <button
          v-if="origin || feedback || edge"
          type="button"
          :aria-label="t('cancel')"
          @click="cancel"
        >
          <X :size="15" />
        </button>
      </div>
    </div>
    <Teleport to="body">
      <span
        v-if="ghost"
        class="ghost"
        :style="{ left: `${ghost.x}px`, top: `${ghost.y}px` }"
        >{{ ghost.name }}</span>
    </Teleport>
  </section>
</template>
<style scoped>
.canvas {
  position: relative;
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  background-color: hsl(var(--muted) / 52%);
  background-image: radial-gradient(
    hsl(var(--muted-foreground) / 23%) 1px,
    transparent 1px
  );
  background-size: 18px 18px;
}

.viewport {
  flex: 1;
  min-height: 0;
  overflow: auto;
  overscroll-behavior: contain;
}

.viewport.dropping {
  box-shadow: inset 0 0 0 2px hsl(var(--primary));
}

.empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  min-height: 100%;
  padding: 40px 16px;
  text-align: center;
}

.illustration {
  display: flex;
  align-items: center;
  margin-bottom: 24px;
  color: hsl(var(--primary));
}

.illustration span,
.illustration b {
  display: grid;
  place-items: center;
  width: 52px;
  height: 52px;
  background: hsl(var(--card));
  border: 1px solid hsl(var(--primary) / 32%);
  border-radius: 14px;
  box-shadow: 0 4px 12px hsl(var(--foreground) / 6%);
}

.illustration span:last-child {
  color: hsl(var(--success));
  border-color: hsl(var(--success) / 45%);
}

.illustration b {
  width: 36px;
  height: 36px;
  border-style: dashed;
  border-radius: 50%;
  box-shadow: none;
}

.illustration i {
  width: 40px;
  border-top: 2px dashed hsl(var(--primary) / 42%);
}

h3 {
  margin: 0;
  font-size: 19px;
  font-weight: 600;
}

.empty p {
  margin: 7px 0 16px;
  font-size: 13px;
  color: hsl(var(--muted-foreground));
}

button {
  display: inline-flex;
  gap: 5px;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}

button:disabled {
  cursor: default;
  opacity: 0.62;
}

button:focus-visible {
  outline: 2px solid hsl(var(--ring));
  outline-offset: 2px;
}

button:enabled:active {
  filter: brightness(0.91);
}

.first {
  padding: 8px 16px;
  font-weight: 500;
  color: hsl(var(--primary-foreground));
  background: hsl(var(--primary));
  border-radius: 8px;
}

.presets {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  justify-content: center;
  margin-top: 38px;
}

.presets small {
  flex-basis: 100%;
  margin-bottom: 3px;
  font-size: 12px;
  color: hsl(var(--muted-foreground));
}

.presets button {
  gap: 7px;
  padding: 8px 10px;
  font-size: 13px;
  background: hsl(var(--card));
  border: 1px solid hsl(var(--border));
  border-radius: 8px;
}

.presets button:enabled:hover {
  color: hsl(var(--primary));
  border-color: currentcolor;
}

.scroller {
  position: relative;
  min-width: 100%;
  min-height: 100%;
  overflow: clip;
}

.canvas:not(.compact) .stage {
  position: absolute;
  top: 50%;
  left: 50%;
  transform-origin: center;
}

.wires {
  position: absolute;
  inset: 0;
  overflow: visible;
  color: hsl(var(--primary));
  pointer-events: none;
}

.node {
  position: absolute;
  background: hsl(var(--card));
  border-radius: 12px;
  box-shadow:
    0 2px 6px hsl(var(--foreground) / 7%),
    0 0 0 1px hsl(var(--border));
}

.node.selected {
  z-index: 1;
  box-shadow:
    0 0 0 2px hsl(var(--primary)),
    0 0 0 6px hsl(var(--primary) / 11%);
}

.node.problem {
  box-shadow: 0 0 0 2px hsl(var(--destructive));
}

.body {
  display: flex;
  flex-direction: column;
  gap: 6px;
  align-items: stretch;
  justify-content: center;
  width: 100%;
  height: 100%;
  padding: 10px 14px;
  text-align: left;
  touch-action: none;
  cursor: grab;
  user-select: none;
  scroll-margin: 20px;
  border-radius: inherit;
}

.body:hover,
.body:focus-visible {
  background: hsl(var(--primary) / 5%);
}

.body:active {
  cursor: grabbing;
}

.node-top {
  display: flex;
  gap: 7px;
  align-items: center;
}

.node-top strong {
  flex: 1;
  font-weight: 600;
}

.body small,
.detail,
.node-top strong {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.body small,
.detail {
  font-size: 12px;
  line-height: 1.45;
  color: hsl(var(--muted-foreground));
}

.detail {
  color: hsl(var(--foreground));
}

.port {
  position: absolute;
  top: 50%;
  width: 30px;
  height: 34px;
  border-radius: 12px;
  transform: translateY(-50%);
}

.in {
  left: -15px;
}

.out {
  right: -15px;
}

.reverse .in {
  right: -15px;
  left: auto;
}

.reverse .out {
  right: auto;
  left: -15px;
}

.port::before {
  width: 13px;
  height: 13px;
  content: '';
  background: hsl(var(--card));
  border: 3px solid hsl(var(--primary));
  border-radius: 50%;
}

.port:is(.match, :hover, [aria-pressed='true'])::before {
  background: hsl(var(--primary));
  box-shadow: 0 0 0 5px hsl(var(--primary) / 18%);
}

.edge {
  position: absolute;
  width: 24px;
  height: 24px;
  color: hsl(var(--primary));
  background: hsl(var(--card));
  border: 1px solid hsl(var(--primary) / 52%);
  border-radius: 50%;
  transform: translate(-50%, -50%);
}

.edge:is(:hover, [aria-pressed='true']) {
  color: hsl(var(--primary-foreground));
  background: hsl(var(--primary));
}

.bottom,
.prompt,
.zoom {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  align-items: center;
}

.bottom {
  justify-content: space-between;
  padding: 10px 12px;
  font-size: 12px;
  background: hsl(var(--card));
  border-top: 1px solid hsl(var(--border));
}

.prompt {
  flex: 1;
  justify-content: flex-end;
  min-width: 0;
  color: hsl(var(--muted-foreground));
  overflow-wrap: anywhere;
}

.prompt button {
  color: hsl(var(--primary));
}

.error {
  color: hsl(var(--destructive));
}

.zoom {
  gap: 0;
  border: 1px solid hsl(var(--border));
  border-radius: 6px;
}

.zoom button,
.prompt button {
  min-width: 28px;
  height: 28px;
}

.zoom button:hover {
  background: hsl(var(--muted));
}

.ghost {
  position: fixed;
  z-index: 2000;
  padding: 8px 12px;
  pointer-events: none;
  background: hsl(var(--card));
  border: 1px solid hsl(var(--primary));
  border-radius: 8px;
  box-shadow: 0 6px 18px hsl(var(--foreground) / 12%);
  transform: translate(-50%, -50%);
}

.compact .empty {
  padding: 28px 12px;
}

.compact .presets {
  flex-direction: column;
  width: min(100%, 260px);
  margin-top: 24px;
}

.compact .presets button {
  justify-content: space-between;
  padding: 10px 14px;
}

.compact .stage {
  display: flex;
  flex-direction: column;
  gap: 9px;
  align-items: center;
  padding: 14px;
}

.compact .node {
  position: relative;
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  width: 100%;
  padding: 8px;
}

.compact .body {
  width: 100%;
  height: auto;
  padding: 4px 6px;
  touch-action: pan-y;
  cursor: pointer;
}

.compact .port,
.compact .edge {
  position: static;
  width: auto;
  height: auto;
  min-height: 36px;
  padding: 4px 9px;
  font-size: 12px;
  border-radius: 8px;
  transform: none;
}

.compact .port {
  flex: 1;
  background: hsl(var(--muted));
}

.compact .port::before {
  width: 10px;
  height: 10px;
  border-width: 2px;
}

.compact .zoom {
  display: none;
}

.compact .prompt {
  justify-content: center;
}

.compact .bottom {
  position: sticky;
  bottom: 0;
  z-index: 2;
}

@media (prefers-contrast: more) {
  .node,
  .presets button {
    outline: 1px solid currentcolor;
  }
}
</style>
