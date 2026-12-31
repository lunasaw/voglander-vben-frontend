<script setup lang="ts">
import type { GraphEditor } from './use-graph-editor';

import type {
  FlowDocument,
  FlowEdge,
  FlowNode,
  NodeId,
} from '#/api/vision/liteflow';

import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  shallowRef,
  useId,
  watch,
} from 'vue';

import {
  Check,
  ChevronRight,
  CircleAlert,
  CircleCheckBig,
  Eye,
  Grid,
  GripVertical,
  ImagePlus,
  Inbox,
  LayoutGrid,
  Link2,
  Plus,
  Redo2,
  Settings,
  Undo2,
  X,
} from '@vben/icons';

import { Button, InputNumber } from 'ant-design-vue';

import { $t } from '#/locales';

import {
  canLink,
  maxX,
  maxY,
  missing,
  order,
  plugins,
  position,
  validThreshold,
} from './graph';

const props = defineProps<{
  document: FlowDocument;
  editor?: GraphEditor;
  locked: boolean;
  pluginVersion?: string;
  validationAttempt?: number;
}>();

const icon = {
  snap: ImagePlus,
  asset: Inbox,
  person: Eye,
  confidence: Settings,
  publishEvent: Link2,
};
const title = (id: NodeId) => $t(`liteflow.nodes.${id}`);
const board = ref<HTMLElement>();
const libraryButton = ref<InstanceType<typeof Button>>();
const library = ref(false);
const uid = useId();
const selected = ref<NodeId>('person');
const selectedEdge = ref<FlowEdge>();
const origin = ref<NodeId>();
const notice = ref('');
const active = computed(() =>
  props.document.nodes.find((n) => n.id === selected.value),
);
const gaps = computed(() => missing(props.document));
const ready = computed(
  () => gaps.value.nodes.length === 0 && gaps.value.edges.length === 0,
);
const bypass = computed(
  () =>
    props.document.nodes.some((n) => n.id === 'confidence') &&
    props.document.edges.some(
      (e) => e.from === 'person' && e.to === 'publishEvent',
    ),
);
const editable = computed(() => !!props.editor && !props.locked);
const invalidNode = computed(() =>
  props.document.nodes.find(
    (n) =>
      plugins[n.id].threshold !== undefined &&
      !validThreshold(n.config.confidenceMin),
  ),
);
const inputId = computed(() =>
  selected.value === 'person' ? 'pipeline-threshold' : 'pipeline-filter',
);

function describe(edge: FlowEdge) {
  return `${title(edge.from)} → ${title(edge.to)}`;
}
function focusNode(id?: NodeId) {
  void nextTick(() => {
    if (id)
      board.value
        ?.querySelector<HTMLButtonElement>(`[data-node="${id}"]`)
        ?.focus();
    else libraryButton.value?.$el?.focus();
  });
}
function select(id: NodeId) {
  selected.value = id;
  selectedEdge.value = undefined;
  notice.value = '';
}
function focusInvalid() {
  const node = invalidNode.value;
  if (!node || !editable.value) return;
  select(node.id);
  void nextTick(() =>
    document.querySelector<HTMLElement>(`#${inputId.value}`)?.focus(),
  );
}
watch(() => props.validationAttempt, focusInvalid);
function selectEdge(edge: FlowEdge) {
  cancel();
  selectedEdge.value = edge;
  notice.value = '';
}
function add(id: NodeId) {
  if (!editable.value) return;
  props.editor?.add(id);
  select(id);
  library.value = false;
  focusNode(id);
}
function remove() {
  if (!editable.value) return;
  const edge = selectedEdge.value;
  if (edge) {
    props.editor?.disconnect(edge.from, edge.to);
    select(edge.from);
    focusNode(edge.from);
  } else if (active.value) {
    const index = props.document.nodes.indexOf(active.value);
    const next =
      props.document.nodes[index + 1] ?? props.document.nodes[index - 1];
    props.editor?.remove(active.value.id);
    if (next) select(next.id);
    focusNode(next?.id);
  }
  cancel();
}

function output(from: NodeId) {
  if (!editable.value) return;
  select(from);
  if (origin.value === from) {
    cancel();
    return;
  }
  if (props.document.edges.some((e) => e.from === from)) {
    cancel();
    notice.value = $t('liteflow.occupied');
    return;
  }
  origin.value = from;
  library.value = false;
  props.editor?.setInteracting(true);
}
function input(to: NodeId) {
  if (!editable.value) return;
  if (!origin.value) {
    notice.value = $t('liteflow.startOutput');
    return;
  }
  if (!props.editor?.connect(origin.value, to)) {
    notice.value = $t('liteflow.incompatible');
    return;
  }
  cancel();
  select(to);
  focusNode(to);
}
function editThreshold(value: unknown) {
  if (editable.value)
    props.editor?.threshold(
      selected.value,
      typeof value === 'number' ? value : null,
    );
}
function command(action: 'layout' | 'redo' | 'undo') {
  if (!editable.value) return;
  cancel();
  props.editor?.[action]();
  if (action === 'layout')
    void nextTick(() => {
      const el = board.value;
      if (el && active.value)
        el.scrollTo({
          top: 0,
          left: left(active.value) + (width - el.clientWidth) / 2,
        });
    });
}
function shortcut(event: KeyboardEvent) {
  if (
    !editable.value ||
    event.isComposing ||
    event.target instanceof HTMLInputElement ||
    (event.target instanceof HTMLElement && event.target.isContentEditable)
  )
    return;
  if (event.key === 'Escape' && (origin.value || drag.value || library.value)) {
    event.stopPropagation();
    event.preventDefault();
    cancel();
    library.value = false;
  }
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
    event.preventDefault();
    command(event.shiftKey ? 'redo' : 'undo');
  }
}
function moveKey(event: KeyboardEvent, node: FlowNode) {
  if (!editable.value) return;
  if (event.key === 'Delete' || event.key === 'Backspace') {
    event.preventDefault();
    select(node.id);
    remove();
    return;
  }
  const step = event.shiftKey ? 64 : 8;
  const dx =
    Number(event.key === 'ArrowRight') - Number(event.key === 'ArrowLeft');
  const dy =
    Number(event.key === 'ArrowDown') - Number(event.key === 'ArrowUp');
  if (!dx && !dy) return;
  event.preventDefault();
  select(node.id);
  props.editor?.move(node.id, node.x + dx * step, node.y + dy * step);
  const target = event.currentTarget as HTMLElement;
  void nextTick(() =>
    target.scrollIntoView({ block: 'nearest', inline: 'nearest' }),
  );
}

interface Drag {
  node: FlowNode;
  pointer: number;
  target: HTMLElement;
  startX: number;
  startY: number;
  left: number;
  top: number;
}
const drag = shallowRef<Drag>();
const preview = shallowRef<FlowNode>();
const nodes = computed(() =>
  props.document.nodes.map((n) =>
    preview.value?.id === n.id ? preview.value : n,
  ),
);
function startDrag(event: PointerEvent, node: FlowNode) {
  if (
    !editable.value ||
    event.button !== 0 ||
    !event.isPrimary ||
    origin.value ||
    !board.value
  )
    return;
  const target = event.currentTarget as HTMLElement;
  select(node.id);
  target.setPointerCapture(event.pointerId);
  drag.value = {
    node,
    pointer: event.pointerId,
    target,
    startX: event.clientX,
    startY: event.clientY,
    left: board.value.scrollLeft,
    top: board.value.scrollTop,
  };
  props.editor?.setInteracting(true);
}
function moveDrag(event: PointerEvent) {
  const d = drag.value;
  if (!d || d.pointer !== event.pointerId || !board.value) return;
  const x = event.clientX - d.startX + board.value.scrollLeft - d.left;
  const y = event.clientY - d.startY + board.value.scrollTop - d.top;
  if (!preview.value && Math.hypot(x, y) < 5) return;
  preview.value = {
    ...d.node,
    x: Math.max(0, Math.min(maxX, Math.round(d.node.x + x / scale.value))),
    y: Math.max(0, Math.min(maxY, Math.round(d.node.y + y))),
  };
}
function endDrag(event: PointerEvent) {
  if (event.pointerId !== drag.value?.pointer) return;
  moveDrag(event);
  const moved = preview.value;
  if (moved && editable.value) props.editor?.move(moved.id, moved.x, moved.y);
  cancel();
}
function cancel() {
  const d = drag.value;
  drag.value = undefined;
  preview.value = undefined;
  origin.value = undefined;
  notice.value = '';
  props.editor?.setInteracting(false);
  if (d?.target.hasPointerCapture(d.pointer))
    d.target.releasePointerCapture(d.pointer);
}
watch(
  () => props.locked,
  (locked) => {
    if (locked) cancel();
  },
);
watch(
  () => props.document,
  (doc) => {
    if (!active.value && doc.nodes[0]) select(doc.nodes[0].id);
    const edge = selectedEdge.value;
    if (
      edge &&
      !doc.edges.some((e) => e.from === edge.from && e.to === edge.to)
    )
      selectedEdge.value = undefined;
  },
  { immediate: true },
);
// Keep text at full size. Only compress horizontal gaps on wide screens.
const width = 164;
const height = 100;
const boardWidth = ref(0);
const scale = computed(() => {
  const fit = (boardWidth.value - width - 40) / position(order.length - 1).x;
  return fit >= 0.865 && props.document.nodes.length === order.length
    ? Math.min(1, fit)
    : 1;
});
const left = (node: FlowNode) => Math.round(node.x * scale.value);
let resize: ResizeObserver | undefined;
onMounted(() => {
  const el = board.value;
  if (!el) return;
  resize = new ResizeObserver(() => {
    boardWidth.value = el.clientWidth;
  });
  resize.observe(el);
  boardWidth.value = el.clientWidth;
  if (active.value) {
    el.scrollLeft = left(active.value) + (width - el.clientWidth) / 2;
    el.scrollTop = active.value.y + (height - el.clientHeight) / 2;
  }
});
onBeforeUnmount(() => {
  resize?.disconnect();
  cancel();
});
const extent = computed(() => ({
  width: `${Math.max(0, ...nodes.value.map((n) => left(n) + width + 40))}px`,
  height: `${Math.max(268, ...nodes.value.map((n) => n.y + height + 32))}px`,
}));
const lines = computed(() =>
  props.document.edges.flatMap((edge) => {
    const start = nodes.value.find((n) => n.id === edge.from);
    const end = nodes.value.find((n) => n.id === edge.to);
    if (!start || !end) return [];
    const x1 = left(start) + width;
    const y1 = start.y + height / 2;
    const x2 = left(end);
    const y2 = end.y + height / 2;
    const x = (x1 + x2) / 2;
    const detour = (edge.from === 'person' && bypass.value) || x2 - x1 < 42;
    const y = detour
      ? Math.max(20, Math.min(start.y, end.y) - 40)
      : (y1 + y2) / 2;
    const bend = (x2 - x1) / 2;
    const path = detour
      ? `M${x1} ${y1} C${x1 + 36} ${y1} ${x1 + 20} ${y} ${x} ${y} S${x2 - 36} ${y2} ${x2} ${y2}`
      : `M${x1} ${y1} C${x1 + bend} ${y1} ${x2 - bend} ${y2} ${x2} ${y2}`;
    return [
      { edge, path, x, y, selected: selectedEdge.value?.from === edge.from },
    ];
  }),
);
</script>

<template>
  <section
    id="pipeline-graph"
    data-testid="lf-canvas"
    class="flow"
    :aria-label="$t('liteflow.title')"
    @keydown="shortcut"
  >
    <div class="toolbar">
      <div class="status" data-testid="lf-status" role="status">
        <strong class="brand">LiteFlow</strong>
        <CircleCheckBig v-if="ready" class="ok" />
        <CircleAlert v-else class="warn" />
        <strong>{{
          $t(ready ? 'liteflow.complete' : 'liteflow.partial')
        }}</strong>
        <span class="hint">{{
          $t('liteflow.count', { nodes: nodes.length, edges: lines.length })
        }}</span>
      </div>
      <div v-if="editor" class="tools">
        <Button
          ref="libraryButton"
          data-testid="lf-library"
          :aria-expanded="library"
          :aria-controls="uid"
          :disabled="locked || !!origin"
          @click="library = !library"
        >
          <span class="tool"><Plus />{{ $t('liteflow.library') }}</span>
        </Button>
        <Button
          data-testid="lf-undo"
          :aria-label="$t('liteflow.undo')"
          :title="$t('liteflow.undo')"
          :disabled="locked || !editor.canUndo"
          @click="command('undo')"
        >
          <Undo2 class="symbol" />
        </Button>
        <Button
          data-testid="lf-redo"
          :aria-label="$t('liteflow.redo')"
          :title="$t('liteflow.redo')"
          :disabled="locked || !editor.canRedo"
          @click="command('redo')"
        >
          <Redo2 class="symbol" />
        </Button>
        <Button
          data-testid="lf-layout"
          :disabled="locked || !nodes.length"
          @click="command('layout')"
        >
          <span class="tool"><LayoutGrid />{{ $t('liteflow.layout') }}</span>
        </Button>
      </div>
    </div>
    <div v-if="editor && library" :id="uid" class="library">
      <button
        v-for="id in order"
        :key="id"
        type="button"
        :disabled="locked || nodes.some((n) => n.id === id)"
        :aria-label="$t('liteflow.add', { name: title(id) })"
        :data-testid="`lf-add-${id}`"
        @click="add(id)"
      >
        <component :is="icon[id]" />
        <span>{{ title(id) }}</span>
        <Check v-if="nodes.some((n) => n.id === id)" /><Plus v-else />
      </button>
    </div>
    <div
      ref="board"
      class="board"
      role="region"
      :aria-label="$t('liteflow.title')"
      tabindex="0"
    >
      <div class="surface" :style="extent">
        <svg aria-hidden="true" class="wires" width="100%" height="100%">
          <g v-for="line in lines" :key="line.edge.from">
            <path :d="line.path" :class="{ emphasis: line.selected }" />
            <path :d="line.path" class="hit" @click="selectEdge(line.edge)" />
          </g>
        </svg>
        <button
          v-for="line in lines"
          :key="line.edge.from"
          type="button"
          class="edge"
          :style="{ left: `${line.x}px`, top: `${line.y}px` }"
          :data-testid="`lf-edge-${line.edge.from}-${line.edge.to}`"
          :aria-label="$t('liteflow.edge', { name: describe(line.edge) })"
          :aria-pressed="line.selected"
          @click="selectEdge(line.edge)"
          @keydown.delete.prevent="
            selectEdge(line.edge);
            remove();
          "
        >
          <ChevronRight />
        </button>
        <div
          v-for="node in nodes"
          :key="node.id"
          class="node"
          :class="{
            chosen: !selectedEdge && node.id === selected,
            moving: preview?.id === node.id,
          }"
          :style="{
            transform: `translate(${left(node)}px,${node.y}px)`,
            width: `${width}px`,
            height: `${height}px`,
          }"
        >
          <button
            type="button"
            class="handle"
            :class="{ movable: editable }"
            :data-node="node.id"
            :data-testid="`lf-node-${node.id}`"
            :data-x="node.x"
            :data-y="node.y"
            :aria-label="title(node.id)"
            :aria-pressed="!selectedEdge && node.id === selected"
            @click="select(node.id)"
            @keydown="moveKey($event, node)"
            @pointerdown="startDrag($event, node)"
            @pointermove="moveDrag"
            @pointerup="endDrag"
            @pointercancel="cancel"
            @lostpointercapture="drag && cancel()"
            @blur="drag && cancel()"
          >
            <span class="node-title"><component :is="icon[node.id]" />{{ title(node.id)
              }}<GripVertical v-if="editor" class="grip" /></span>
            <span class="kind">{{ node.kind }}</span>
            <span
              v-if="plugins[node.id].threshold !== undefined"
              :class="{ invalid: !validThreshold(node.config.confidenceMin) }"
            >
              {{ $t('liteflow.minimum') }}
              {{ node.config.confidenceMin ?? '—' }}
            </span>
            <span v-else class="hint">{{
              $t(`liteflow.roles.${node.id}`)
            }}</span>
          </button>
          <button
            v-if="plugins[node.id].input"
            class="port input"
            type="button"
            :class="{ available: origin && canLink(document, origin, node.id) }"
            :disabled="!editable"
            :data-testid="`lf-in-${node.id}`"
            :aria-label="
              $t('liteflow.input', {
                name: title(node.id),
                port: plugins[node.id].input,
              })
            "
            @click="input(node.id)"
          ></button>
          <button
            v-if="plugins[node.id].output"
            class="port output"
            type="button"
            :disabled="!editable"
            :aria-pressed="origin === node.id"
            :data-testid="`lf-out-${node.id}`"
            :aria-label="
              $t('liteflow.output', {
                name: title(node.id),
                port: plugins[node.id].output,
              })
            "
            @click="output(node.id)"
          ></button>
        </div>
      </div>
      <div v-if="!nodes.length" class="blank">
        <Grid />{{ $t('liteflow.empty') }}
      </div>
    </div>
    <div v-if="editor" class="guidance" role="status">
      <span v-if="notice" class="invalid">{{ notice }}</span>
      <span v-else-if="origin">{{
        $t('liteflow.chooseInput', { name: title(origin) })
      }}</span>
      <span v-else-if="bypass">{{ $t('liteflow.bypass') }}</span>
      <span v-else-if="gaps.nodes.length">{{
        $t('liteflow.missingNodes', {
          names: gaps.nodes.map(title).join(' / '),
        })
      }}</span>
      <span v-else-if="gaps.edges.length">{{
        $t('liteflow.missingEdges', {
          names: gaps.edges.map(describe).join(' / '),
        })
      }}</span>
      <span v-else class="hint">{{ $t('liteflow.guide') }}</span>
      <Button v-if="origin" size="small" @click="cancel">
        {{ $t('liteflow.cancelLink') }}
      </Button>
    </div>
    <div v-if="active || selectedEdge" class="inspector">
      <div v-if="selectedEdge" class="summary">
        <strong>{{ describe(selectedEdge) }}</strong>
        <span class="hint">{{
          $t('liteflow.portType', { port: selectedEdge.fromPort })
        }}</span>
      </div>
      <template v-else-if="active">
        <div class="summary">
          <strong>{{ title(active.id) }}
            <span v-if="active.id === 'person'">{{
              pluginVersion
            }}</span></strong>
          <span class="hint">{{ $t(`liteflow.help.${active.id}`) }}</span>
          <span class="kind">{{ active.kind }} · X {{ active.x }} · Y {{ active.y }}</span>
        </div>
        <div
          v-if="plugins[active.id].threshold !== undefined"
          :key="active.id"
          class="parameter"
        >
          <label :for="inputId">{{
            $t(
              active.id === 'person'
                ? 'pipeline.versions.threshold'
                : 'liteflow.filter',
            )
          }}</label>
          <InputNumber
            :id="inputId"
            :aria-invalid="!validThreshold(active.config.confidenceMin)"
            :aria-describedby="
              invalidNode?.id === active.id ? `${uid }-error` : undefined
            "
            :value="active.config.confidenceMin"
            :step="0.01"
            :disabled="!editable"
            :status="
              validThreshold(active.config.confidenceMin) ? undefined : 'error'
            "
            @change="editThreshold"
            @blur="editor?.finishInput()"
          />
        </div>
      </template>
      <Button
        v-if="editor"
        danger
        type="text"
        data-testid="lf-remove"
        :disabled="locked"
        @click="remove"
      >
        <span class="tool"><X />{{
            $t(selectedEdge ? 'liteflow.unlink' : 'liteflow.delete')
          }}</span>
      </Button>
    </div>
    <div
      v-if="invalidNode"
      :id="`${uid }-error`"
      role="alert"
      class="invalid error"
    >
      <button type="button" @click="focusInvalid">
        {{ title(invalidNode.id) }} ·
        {{ $t('pipeline.versions.thresholdHint') }}
      </button>
    </div>
  </section>
</template>

<style scoped>
.flow {
  --ink: hsl(var(--foreground));
  --accent: hsl(var(--primary));
  --line: hsl(var(--border));
  --paper: hsl(var(--background));

  min-width: 0;
  color: var(--ink);
  overflow-wrap: anywhere;
  background: var(--paper);
  border: 1px solid var(--line);
  border-radius: 0.75rem;
}

.brand {
  padding-inline-end: 0.625rem;
  margin-inline-end: 0.125rem;
  font-size: 0.9375rem;
  letter-spacing: -0.02em;
  border-inline-end: 1px solid var(--line);
}

.toolbar,
.tools,
.tool,
.status,
.node-title,
.inspector,
.guidance,
.library button {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
  align-items: center;
}

.toolbar,
.inspector,
.guidance {
  justify-content: space-between;
  padding: 0.75rem 1rem;
}

.tool,
.node-title {
  flex-wrap: nowrap;
}

.tools {
  gap: 0.375rem;
}

.tools :deep(.ant-btn) {
  padding-inline: 0.625rem;
}

.library {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(11rem, 100%), 1fr));
  gap: 0.5rem;
  padding: 0 1rem 0.875rem;
}

.library button {
  justify-content: space-between;
  padding: 0.625rem;
  border: 1px solid var(--line);
  border-radius: 0.5rem;
}

.library button:disabled {
  opacity: 0.55;
}

.library button:enabled:hover {
  color: var(--accent);
  border-color: currentcolor;
}

.symbol,
.toolbar svg,
.library svg,
.tool svg,
.node-title svg,
.edge svg {
  display: block;
  flex-shrink: 0;
  width: 1rem;
  height: 1rem;
}

.ok {
  color: hsl(var(--success));
}

.warn {
  color: hsl(var(--warning));
}

.hint,
.kind,
.guidance {
  font-size: 0.8125rem;
  line-height: 1.5;
  color: hsl(var(--muted-foreground));
}

.kind {
  font-family: ui-monospace, monospace;
  font-size: 0.75rem;
}

.board {
  position: relative;
  max-height: clamp(17rem, 38vh, 28rem);
  overflow: auto;
  overscroll-behavior-inline: contain;
  scroll-padding: 1.25rem;
  background-color: hsl(var(--muted) / 50%);
  background-image: radial-gradient(
    hsl(var(--muted-foreground) / 22%) 1px,
    transparent 1px
  );
  background-attachment: local;
  background-size: 16px 16px;
  border-block: 1px solid var(--line);
}

.surface {
  position: relative;
  min-width: 100%;
}

.blank {
  position: absolute;
  inset: 0;
  display: grid;
  gap: 0.75rem;
  place-content: center;
  justify-items: center;
  padding: 1rem;
  text-align: center;
}

.wires {
  position: absolute;
  inset: 0;
  fill: none;
  stroke: hsl(var(--muted-foreground) / 75%);
  stroke-width: 2;
}

.wires .emphasis {
  stroke: var(--accent);
  stroke-width: 3;
}

.wires .hit {
  cursor: pointer;
  stroke: transparent;
  stroke-width: 22;
}

.edge,
.port {
  position: absolute;
  display: grid;
  place-items: center;
  width: 40px;
  height: 44px;
  transform: translate(-50%, -50%);
}

.edge svg {
  width: 20px;
  height: 20px;
  color: hsl(var(--muted-foreground));
  background: var(--paper);
  border: 1px solid var(--line);
  border-radius: 50%;
}

.edge:hover svg,
.edge[aria-pressed='true'] svg {
  color: var(--paper);
  background: var(--accent);
  border-color: var(--accent);
}

.node {
  position: absolute;
  top: 0;
  left: 0;
}

.node.chosen,
.node:focus-within {
  z-index: 1;
}

.handle {
  display: flex;
  flex-direction: column;
  gap: 4px;
  justify-content: center;
  width: 100%;
  min-height: 100%;
  padding: 0.75rem 1rem;
  font-size: 0.8125rem;
  line-height: 1.35;
  text-align: left;
  user-select: none;
  background: var(--paper);
  border: 1px solid hsl(var(--muted-foreground) / 35%);
  border-radius: 0.75rem;
  box-shadow: 0 2px 5px hsl(var(--foreground) / 5%);
}

.handle.movable {
  touch-action: none;
  cursor: grab;
}

.handle.movable:active,
.moving .handle {
  cursor: grabbing;
}

.chosen .handle,
.handle:hover {
  border-color: var(--accent);
  box-shadow: 0 0 0 3px hsl(var(--primary) / 13%);
}

.node-title {
  width: 100%;
  font-size: 0.875rem;
  font-weight: 600;
}

.node-title svg {
  color: var(--accent);
}

.node-title .grip {
  margin-left: auto;
  color: hsl(var(--muted-foreground));
}

.port {
  top: 50%;
}

.input {
  left: 0;
}

.output {
  left: 100%;
}

.port::after {
  width: 13px;
  height: 13px;
  content: '';
  background: var(--paper);
  border: 2px solid var(--accent);
  border-radius: 50%;
}

.port.output::after {
  background: var(--accent);
  box-shadow: inset 0 0 0 2px var(--paper);
}

.port:enabled:hover::after,
.port[aria-pressed='true']::after,
.port.available::after {
  background: var(--accent);
  box-shadow: 0 0 0 6px hsl(var(--primary) / 18%);
}

.guidance {
  padding-block: 0.5rem;
  color: var(--ink);
  border-bottom: 1px solid var(--line);
}

.inspector {
  gap: 1rem;
}

.summary {
  display: grid;
  flex: 1 1 16rem;
  gap: 0.125rem;
  min-width: 0;
}

.parameter {
  flex: 0 1 10rem;
}

.parameter label {
  display: block;
  margin-bottom: 0.25rem;
  font-size: 0.8125rem;
  font-weight: 500;
}

.parameter :deep(.ant-input-number) {
  width: 100%;
}

.invalid {
  color: hsl(var(--destructive));
}

.error {
  margin: 0 1rem 0.75rem;
}

button:focus-visible,
.board:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

@media (max-width: 600px) {
  .toolbar,
  .guidance,
  .inspector {
    padding-inline: 0.625rem;
  }

  .tools {
    gap: 0.25rem;
  }

  .tools :deep(.ant-btn) {
    min-height: 2.5rem;
    padding-inline: 0.5rem;
  }

  .inspector {
    gap: 0.5rem;
  }

  .summary {
    flex-basis: 100%;
  }

  .parameter {
    flex: 1 1 7rem;
  }
}
</style>
