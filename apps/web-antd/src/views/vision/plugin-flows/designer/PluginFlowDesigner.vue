<script setup lang="ts">
import type { Problem, Starter } from './graph';

import type {
  FlowCreated,
  FlowGraph,
  FlowPlugin,
} from '#/api/vision/plugin-flows';

import { computed, nextTick, ref, watch } from 'vue';

import { useVbenDrawer } from '@vben/common-ui';
import {
  ChevronDown,
  CircleCheckBig,
  LayoutGrid,
  Plus,
  Redo2,
  RotateCw,
  Settings,
  Undo2,
} from '@vben/icons';

import { useEventListener, useMediaQuery } from '@vueuse/core';
import { Alert, Button, Dropdown, Menu, Modal, Spin } from 'ant-design-vue';

import FlowCanvas from './FlowCanvas.vue';
import FlowInspector from './FlowInspector.vue';
import FlowLibrary from './FlowLibrary.vue';
import {
  analyze,
  makeNode,
  moveNode,
  position,
  quickStart,
  rebind,
} from './graph';
import { iconFor, t } from './labels';
import { automatic, displayGraph, slot } from './layout';
import { useFlowEditor } from './use-flow-editor';
import { useFlowSubmission } from './use-flow-submission';

const props = withDefaults(defineProps<{ active?: boolean }>(), {
  active: true,
});
const emit = defineEmits<{
  busy: [pending: boolean];
  created: [result: FlowCreated];
  dirty: [changed: boolean];
  forbidden: [];
  pluginNames: [names: Map<string, string>];
}>();
const editor = useFlowEditor();
const selected = ref('');
const panel = ref<'library' | 'settings'>('settings');
const starter = ref<Starter>();
const canvas = ref<InstanceType<typeof FlowCanvas>>();
const inspector = ref<InstanceType<typeof FlowInspector>>();
const root = ref<HTMLElement>();
const compact = useMediaQuery('(max-width: 1100px)');
const graph = computed(() => editor.draft.graph);
const node = computed(() =>
  graph.value.nodes.find((n) => n.id === selected.value),
);
const {
  canRefresh,
  canSubmit,
  catalog,
  checking,
  closeReview,
  deactivate,
  dialog,
  feedback,
  load,
  loading,
  locked,
  problem,
  retryWarning,
  serviceError,
  snapshot,
  submit,
  submitting,
  uncertain,
  check,
} = useFlowSubmission(editor, {
  busy: (pending) => emit('busy', pending),
  created: (result) => emit('created', result),
  forbidden: () => {
    selected.value = '';
    starter.value = undefined;
    void drawer.close();
    emit('forbidden');
  },
  locate,
});
const plugins = computed(() => catalog.value?.plugins ?? []);
watch(plugins, (items) => {
  if (props.active)
    emit(
      'pluginNames',
      new Map(items.map(({ pluginId, name }) => [pluginId, name])),
    );
});
const status = computed(() => {
  const data = catalog.value;
  if (!data) return '';
  if (!data.creationEnabled) return data.reason || t('off');
  if (data.channels.length === 0) return t('none');
  if (!data.plugins.some((p) => p.available)) return t('noPlugins');
  return '';
});
const drawerOpen = ref(false);
const [Drawer, drawer] = useVbenDrawer({
  destroyOnClose: true,
  openAutoFocus: true,
  onOpenChange(open) {
    drawerOpen.value = open;
  },
  onOpened() {
    if (problem.value?.field || problem.value?.code === 'parameter')
      inspector.value?.focusProblem();
  },
  onConfirm() {
    void drawer.close();
  },
});

// The library can be dismissed even while the drawer is entering. Let the
// settings drawer handle Escape itself so an open Select gets first refusal.
useEventListener('keydown', (event: KeyboardEvent) => {
  if (
    event.key === 'Escape' &&
    props.active &&
    drawerOpen.value &&
    panel.value === 'library'
  )
    void drawer.close();
});
function showSettings(id = '') {
  selected.value = id;
  panel.value = 'settings';
  if (compact.value) drawer.open();
}
function showLibrary() {
  panel.value = 'library';
  if (compact.value) drawer.open();
  else
    root.value
      ?.querySelector<HTMLElement>(
        '[data-testid="flow-catalog"] button:enabled',
      )
      ?.focus();
}
function locate(issue: Problem) {
  if (issue.field || issue.code === 'parameter' || issue.code === 'binding') {
    showSettings(issue.nodeId);
    void nextTick(() => inspector.value?.focusProblem());
  } else if (issue.nodeId) {
    if (compact.value) showSettings(issue.nodeId);
    else {
      selected.value = issue.nodeId;
      void nextTick(() => canvas.value?.focusNode(selected.value));
    }
  } else if (issue.code === 'source' || issue.code === 'empty') showLibrary();
}
function updateGraph(value: FlowGraph) {
  if (!locked.value) editor.update({ graph: value });
}
function add(p: FlowPlugin, x?: number, y?: number) {
  const graphNow = x === undefined ? graph.value : displayGraph(graph.value);
  if (
    locked.value ||
    !p.available ||
    graphNow.nodes.length >= 12 ||
    graphNow.nodes.some((n) => n.pluginId === p.pluginId)
  )
    return;
  const item = makeNode(p, graphNow.nodes.length);
  let offset = 0;
  while (graphNow.nodes.some((n) => n.id === item.id))
    item.id = `step${++offset}`;
  if (x === undefined || y === undefined) {
    const place = automatic(graphNow) ? position : slot;
    let col = graphNow.nodes.length;
    Object.assign(item, place(col));
    while (
      graphNow.nodes.some(
        (n) => Math.abs(n.x - item.x) < 180 && Math.abs(n.y - item.y) < 116,
      )
    ) {
      Object.assign(item, place(++col));
    }
  }
  const next = { ...graphNow, nodes: [...graphNow.nodes, item] };
  updateGraph(
    x === undefined || y === undefined ? next : moveNode(next, item.id, x, y),
  );
  selected.value = item.id;
  if (compact.value) void drawer.close();
  else
    void nextTick(() => {
      if (automatic(next)) canvas.value?.fit();
      canvas.value?.focusNode(item.id);
    });
}
function remove(id: string) {
  if (locked.value) return;
  const { nodes, edges } = graph.value;
  const index = nodes.findIndex((n) => n.id === id);
  const next = {
    nodes: nodes.filter((n) => n.id !== id),
    edges: edges.filter((e) => e.from !== id && e.to !== id),
  };
  updateGraph(next);
  selected.value = '';
  if (compact.value) void drawer.close();
  void nextTick(() => {
    const fallback = next.nodes[index] ?? next.nodes.at(-1);
    if (fallback) canvas.value?.focusNode(fallback.id);
    else
      root.value
        ?.querySelector<HTMLElement>(
          '[data-testid="flow-canvas"] button:enabled',
        )
        ?.focus();
  });
}
function changeBinding(p: FlowPlugin) {
  if (!node.value || !p.available) return;
  updateGraph(rebind(graph.value, node.value, p));
  feedback.value = t('changed');
}
function moveSelected(distance: number) {
  const item = node.value;
  if (item)
    updateGraph(moveNode(graph.value, item.id, item.x, item.y + distance));
}
const inspectorEvents = {
  task: () => showSettings(),
  remove: () => remove(selected.value),
  bind: changeBinding,
  update: editor.update,
  finish: editor.finishInput,
  move: moveSelected,
};
function arrange() {
  const { nodes, edges } = graph.value;
  const order = analyze(graph.value, plugins.value).order;
  const ids = [
    ...order,
    ...nodes.map((n) => n.id).filter((id) => !order.includes(id)),
  ];
  updateGraph({
    nodes: nodes.map((n) => ({ ...n, ...position(ids.indexOf(n.id)) })),
    edges,
  });
  void nextTick(() => canvas.value?.fit());
}
function preset(key: Starter, confirmed = false) {
  if (locked.value) return;
  if (graph.value.nodes.length > 0 && !confirmed) {
    starter.value = key;
    return;
  }
  starter.value = undefined;
  const next = quickStart(key, plugins.value);
  if (!next) return;
  updateGraph(next);
  selected.value = '';
  void nextTick(() => canvas.value?.fit());
}
function shortcut(event: KeyboardEvent) {
  if (event.key === 'Escape') canvas.value?.cancel();
  const target = event.target;
  if (
    locked.value ||
    !(event.ctrlKey || event.metaKey) ||
    !(target instanceof HTMLElement) ||
    target.closest('input,textarea,select,[contenteditable],.ant-select')
  )
    return;
  const key = event.key.toLowerCase();
  if (key === 'z' || key === 'y') {
    event.preventDefault();
    if (key === 'y' || event.shiftKey) editor.redo();
    else editor.undo();
  }
}
watch(
  () => editor.dirty,
  (dirty) => emit('dirty', dirty),
  { flush: 'sync' },
);
watch(node, (value) => {
  if (!value) selected.value = '';
});
watch(compact, () => {
  void drawer.close();
});
watch(
  () => props.active,
  (active) => {
    if (active) void load();
    else {
      deactivate();
      starter.value = undefined;
      void drawer.close();
    }
  },
  { immediate: true },
);
</script>

<template>
  <section
    ref="root"
    data-testid="flow-designer"
    class="designer"
    :class="{ compact }"
    @keydown="shortcut"
  >
    <header class="top">
      <h2>{{ t('title') }}</h2>
      <small v-if="catalog">{{ graph.nodes.length }} {{ t('node') }} · {{ graph.edges.length }}
        {{ t('connection') }}</small>
      <div class="tools">
        <Button
          type="text"
          :aria-label="t('refresh')"
          :title="t('refresh')"
          :disabled="!canRefresh"
          @click="load"
        >
          <RotateCw :size="16" />
        </Button>
        <Button
          v-if="uncertain && !dialog"
          type="primary"
          @click="dialog = true"
        >
          {{ retryWarning ? t('viewOriginal') : t('retry') }}
        </Button>
        <Button
          v-else
          type="primary"
          :disabled="locked || !!status"
          :loading="checking"
          @click="check"
        >
          <template #icon><CircleCheckBig :size="15" /></template>{{ t('check') }}
        </Button>
      </div>
    </header>
    <Alert
      v-if="serviceError"
      type="error"
      :message="serviceError"
      :description="uncertain ? t('unknown') : undefined"
      show-icon
    />
    <div v-else-if="loading && !catalog" class="loading">
      <Spin />{{ t('loading') }}
    </div>
    <template v-else-if="catalog">
      <Alert v-if="status" :message="status" type="info" show-icon />
      <Alert
        v-if="feedback || uncertain"
        :message="uncertain ? t('unknown') : feedback"
        :description="retryWarning || undefined"
        :type="feedback === t('changed') ? 'info' : 'warning'"
        show-icon
      />
      <div class="workspace">
        <aside v-if="!compact" class="sidebar">
          <h3>{{ t('library') }}</h3>
          <FlowLibrary
            :plugins="plugins"
            :graph="graph"
            :locked="locked"
            @add="add"
            @drag="(e, p) => canvas?.drag(e, p)"
          />
        </aside>
        <section class="middle">
          <div class="toolbar">
            <template v-if="compact">
              <Button :disabled="locked" @click="showLibrary">
                <Plus :size="14" />{{ t('add') }}
              </Button>
              <Button :disabled="locked" @click="showSettings()">
                <Settings :size="14" />{{ t('settings') }}
              </Button>
            </template>
            <h3 v-else>{{ t('canvas') }}</h3>
            <Dropdown
              v-if="graph.nodes.length"
              :trigger="['click']"
              :disabled="locked"
            >
              <Button type="text">
                {{ t('starters') }}<ChevronDown :size="14" />
              </Button>
              <template #overlay>
                <Menu>
                  <Menu.Item
                    v-for="key in ['capture', 'metric', 'person'] as const"
                    :key="key"
                    :disabled="!quickStart(key, plugins)"
                    @click="preset(key)"
                  >
                    {{ t(key) }}
                  </Menu.Item>
                </Menu>
              </template>
            </Dropdown>
            <div class="tools">
              <Button
                type="text"
                :aria-label="t('undo')"
                :title="t('undo')"
                :disabled="locked || !editor.canUndo"
                @click="editor.undo"
              >
                <Undo2 :size="16" />
              </Button>
              <Button
                type="text"
                :aria-label="t('redo')"
                :title="t('redo')"
                :disabled="locked || !editor.canRedo"
                @click="editor.redo"
              >
                <Redo2 :size="16" />
              </Button>
              <Button
                type="text"
                :aria-label="t('layout')"
                :title="t('layout')"
                :disabled="locked || !graph.nodes.length"
                @click="arrange"
              >
                <LayoutGrid :size="15" /><span v-if="!compact">{{
                  t('layout')
                }}</span>
              </Button>
            </div>
          </div>
          <FlowCanvas
            ref="canvas"
            :graph="graph"
            :plugins="plugins"
            :selected="selected"
            :invalid="problem?.nodeId"
            :compact="compact"
            :locked="locked"
            @update="updateGraph"
            @open-library="showLibrary"
            @preset="preset"
            @drop="add"
            @choose="(id) => (id ? showSettings(id) : (selected = ''))"
            @remove="remove"
          />
        </section>
        <FlowInspector
          v-if="!compact"
          ref="inspector"
          :node="node"
          :catalog="catalog"
          :draft="editor.draft"
          :locked="locked"
          :compact="false"
          :problem="problem"
          v-on="inspectorEvents"
        />
      </div>
      <Drawer
        v-if="compact"
        class="w-full max-w-[26rem]"
        :title="
          panel === 'library'
            ? t('library')
            : node
              ? t('configure')
              : t('settings')
        "
        :confirm-text="t('done')"
        :show-cancel-button="false"
      >
        <FlowLibrary
          v-if="panel === 'library'"
          :plugins="plugins"
          :graph="graph"
          :locked="locked"
          @add="add"
        />
        <FlowInspector
          v-else
          ref="inspector"
          :node="node"
          :catalog="catalog"
          :draft="editor.draft"
          :locked="locked"
          compact
          :problem="problem"
          v-on="inspectorEvents"
        />
        <Alert
          v-if="feedback && panel === 'settings'"
          type="warning"
          :message="feedback"
          show-icon
        />
      </Drawer>
    </template>

    <Modal
      :open="!!starter"
      :title="t('replace')"
      :ok-text="t('replaceNow')"
      :cancel-text="t('cancel')"
      @cancel="starter = undefined"
      @ok="starter && preset(starter, true)"
    >
      {{ t('keepFields') }}
    </Modal>
    <Modal
      :open="dialog"
      :title="uncertain ? t('original') : t('review')"
      :width="560"
      :closable="!submitting"
      :mask-closable="!submitting"
      :keyboard="!submitting"
      :ok-text="uncertain ? t('retry') : t('create')"
      :cancel-text="t('cancel')"
      :cancel-button-props="{ disabled: submitting }"
      :ok-button-props="{ disabled: !canSubmit }"
      :confirm-loading="submitting"
      @cancel="closeReview"
      @ok="submit"
    >
      <div v-if="snapshot" data-testid="flow-review" class="review">
        <Alert
          v-if="uncertain"
          :message="t('unknown')"
          type="warning"
          show-icon
        >
          <template v-if="retryWarning" #description>
            <span role="status">{{ retryWarning }}</span>
            <Button
              type="link"
              size="small"
              :disabled="!canRefresh"
              @click="load"
            >
              {{ t('refresh') }}
            </Button>
          </template>
        </Alert>
        <h3>{{ snapshot.draft.taskName }}</h3>
        <p>
          {{ snapshot.channelName }} · {{ snapshot.draft.intervalSeconds }}
          {{ t('seconds') }}
        </p>
        <h4>{{ t('order') }}</h4>
        <ol>
          <li
            v-for="{ item, p } in snapshot.ordered"
            :key="item.id"
            :data-category="p.category"
          >
            <span class="symbol"><component :is="iconFor(item.kind)" :size="17" /></span>
            <div>
              <strong>{{ p.name }} · {{ item.version }}</strong>
              <span v-for="param in p.parameters" :key="param.key">
                · {{ param.label }} {{ item.config[param.key] }}</span>
              <small>{{ item.instanceId }}</small>
            </div>
          </li>
        </ol>
        <p v-if="!retryWarning">
          {{ t('retention') }}
          {{
            snapshot.ordered.some((n) => n.p.runtime === 'PYTHON')
              ? t('worker')
              : ''
          }}
        </p>
      </div>
    </Modal>
  </section>
</template>
<style scoped>
.designer {
  min-width: 0;
  overflow: hidden;
  color: hsl(var(--foreground));
  background: hsl(var(--card));
  border: 1px solid hsl(var(--border));
  border-radius: 12px;
}

.top,
.toolbar,
.tools,
.loading {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
}

.top {
  padding: 13px 16px;
  border-bottom: 1px solid hsl(var(--border));
}

h2,
h3,
h4 {
  margin: 0;
  font-weight: 600;
}

h2,
.review h3 {
  font-size: 17px;
}

h3 {
  font-size: 15px;
}

.top small,
.review small,
.review p {
  color: hsl(var(--muted-foreground));
}

.top small {
  font-size: 13px;
  font-variant-numeric: tabular-nums;
}

.tools {
  gap: 4px;
  margin-inline-start: auto;
}

.tools :deep(.ant-btn),
.toolbar :deep(.ant-btn) {
  display: inline-flex;
  gap: 5px;
  align-items: center;
  justify-content: center;
  padding-inline: 9px;
}

.tools :deep(.ant-btn-primary) {
  padding-inline: 15px;
}

.tools :deep(.ant-btn-primary svg + span) {
  margin-inline-start: 0;
}

.loading {
  justify-content: center;
  min-height: 350px;
}

.workspace {
  display: grid;
  grid-template-columns: clamp(205px, 17vw, 248px) minmax(0, 1fr) clamp(
      246px,
      21vw,
      310px
    );
  height: clamp(530px, calc(100dvh - 284px), 790px);
}

.sidebar,
.middle {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
}

.sidebar h3 {
  padding: 15px 16px 4px;
}

.middle {
  border-inline: 1px solid hsl(var(--border));
}

.middle :deep(.canvas) {
  flex: 1;
}

.toolbar {
  padding: 9px 12px;
  border-bottom: 1px solid hsl(var(--border));
}

.toolbar h3 {
  margin-inline-end: 4px;
}

.compact .workspace {
  display: block;
  height: auto;
}

.compact .middle {
  border-inline: none;
}

.compact .top,
.compact .toolbar {
  gap: 6px;
  padding: 10px;
}

.compact .top small {
  font-size: 12px;
}

.compact .tools {
  gap: 0;
}

.compact .toolbar :deep(.ant-btn),
.compact .tools :deep(.ant-btn) {
  padding-inline: 7px;
}

.compact .toolbar {
  justify-content: space-between;
}

.review {
  max-height: calc(100dvh - 240px);
  overflow: auto;
  overflow-wrap: anywhere;
}

.review h3 {
  margin-top: 12px;
}

.review p {
  margin: 4px 0 16px;
  font-size: 13px;
}

.review h4 {
  margin-bottom: 6px;
}

.review ol {
  padding: 0;
  margin: 0 0 12px;
  list-style: none;
  counter-reset: step;
}

.review li {
  display: flex;
  gap: 10px;
  align-items: center;
  padding: 9px 0;
  counter-increment: step;
  border-top: 1px solid hsl(var(--border));
}

.review li::before {
  font-variant-numeric: tabular-nums;
  color: hsl(var(--muted-foreground));
  content: counter(step, decimal-leading-zero);
}

.review small {
  display: block;
}
</style>
<style>
:where(
    [data-testid='flow-catalog'],
    [data-testid='flow-inspector'],
    [data-testid='flow-canvas'],
    [data-testid='flow-review']
  )
  .symbol {
  display: inline-grid;
  flex: none;
  place-items: center;
  width: 32px;
  height: 32px;
  color: hsl(var(--primary));
  background: hsl(var(--primary) / 10%);
  border-radius: 9px;
}

:where(
    [data-testid='flow-catalog'],
    [data-testid='flow-inspector'],
    [data-testid='flow-canvas'],
    [data-testid='flow-review']
  )
  :is([data-category='STORAGE'], [data-category='OUTPUT'])
  .symbol {
  color: color-mix(in srgb, hsl(var(--success)) 67%, hsl(var(--foreground)));
  background: hsl(var(--success) / 13%);
}

:where(
    [data-testid='flow-catalog'],
    [data-testid='flow-inspector'],
    [data-testid='flow-canvas'],
    [data-testid='flow-review']
  )
  [data-category='FILTER']
  .symbol {
  color: color-mix(in srgb, hsl(var(--warning)) 66%, hsl(var(--foreground)));
  background: hsl(var(--warning) / 13%);
}

@media (prefers-reduced-motion: reduce) {
  [data-testid='flow-designer'] * {
    transition-duration: 0s;
  }
}
</style>
