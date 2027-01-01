<script setup lang="ts">
import type { RuntimeProps } from './use-flow-runtime';

import type {
  FlowNode,
  FlowRecord,
  FlowWorkerAction,
} from '#/api/vision/plugin-flows';

import { computed, ref, useTemplateRef, watch } from 'vue';

import {
  Alert,
  Button,
  Empty,
  Input,
  Modal,
  Pagination,
  Tag,
} from 'ant-design-vue';

import { $t } from '#/locales';
import { formatDateTime } from '#/views/image/shared/image-presentation';

import {
  displayGraph,
  height as nodeHeight,
  width as nodeWidth,
  wireRoute,
} from '../designer/layout';
import { nodeName, stateColor } from './flow-selection';
import { useFlowRuntime } from './use-flow-runtime';

const props = withDefaults(defineProps<RuntimeProps>(), { active: true });
const emit = defineEmits<{
  busy: [pending: boolean];
  forbidden: [];
  newTask: [];
}>();
const {
  applyQuery,
  askTask,
  askWorker,
  attempt,
  attempts,
  back,
  binding,
  canOperate,
  chooseAttempt,
  chooseFrame,
  confirm,
  denied,
  detail,
  dismiss,
  error,
  execution,
  expired,
  feedback,
  filters,
  findReferences,
  frameId,
  frames,
  invocationId,
  isPython,
  latest,
  loading,
  narrow,
  nodeId,
  nodes,
  page,
  pluginOptions,
  query,
  records,
  refresh,
  refreshWorker,
  reset,
  restoreFocus,
  savedFilters,
  search,
  selectNode,
  selectRecord,
  selectedId,
  showDetail,
  showExecution,
  showTask,
  submit,
  taskDenied,
  unconfirmed,
  worker,
  workerError,
  workerLoading,
  writing,
} = useFlowRuntime(
  props,
  (value) => emit('busy', value),
  () => emit('forbidden'),
  useTemplateRef<HTMLElement>('focusTitle'),
);

const t = (key: string) => $t(`pluginFlow.${key}`);
const taskLabels = {
  PAUSE: 'pauseTask',
  RESUME: 'resumeTask',
  STOP: 'stopTask',
};
const workerLabels = {
  START: 'start',
  STOP: 'stop',
  RESTART: 'restart',
  RETRY: 'retry',
};
const actionLabel = computed(() => {
  const command = confirm.value;
  if (!command) return '';
  if (command.kind === 'task') return t(taskLabels[command.action]);
  return t(
    command.kind === 'inference' ? 'recompute' : workerLabels[command.action],
  );
});
const workerActions = computed(() =>
  worker.value?.actions.filter((a) => a !== 'RETRY'),
);
const task = computed(() => detail.value?.task);
const filtered = computed(() =>
  Boolean(query.value.keyword || query.value.pluginId),
);
const health = computed(() => {
  const value = task.value?.health;
  return value && ['DEGRADED', 'FAILED', 'HEALTHY', 'PENDING'].includes(value)
    ? t(value)
    : value;
});
const placeholder = computed(() => {
  if (loading.value) return 'loading';
  if (page.value?.items.length) return 'pick';
  return filtered.value ? 'noMatch' : 'empty';
});

// Render the saved graph only while open. A closed details panel can leave
// transitions on its hidden status tags suspended when the execution changes.
const layoutVisible = ref(false);
watch([() => task.value?.taskId, () => task.value?.releaseId], () => {
  layoutVisible.value = false;
});
function toggleLayout(event: Event) {
  const panel = event.currentTarget as HTMLDetailsElement;
  if (panel.isConnected) layoutVisible.value = panel.open;
}

// Match the editor's folded grid and port direction, including manual moves.
const layout = computed(() => {
  const graph = detail.value && displayGraph(detail.value.graph);
  const items = graph?.nodes ?? [];
  const positioned = new Map(items.map((n) => [n.id, n]));
  const edges = graph?.edges.flatMap((e) => {
    const from = positioned.get(e.from);
    const to = positioned.get(e.to);
    return from && to ? [{ id: from.id, path: wireRoute(from, to).path }] : [];
  });
  return {
    edges,
    items,
    width: Math.max(1, ...items.map((n) => n.x + nodeWidth + 68)),
    height: Math.max(1, ...items.map((n) => n.y + nodeHeight + 32)),
  };
});
const labels = computed(
  () => new Map(nodes.value.map((n) => [n.id, nodeName(n)])),
);
function resultText(item: FlowRecord) {
  if (item.summary) return item.summary;
  if (!item.metric || item.value === undefined) return item.errorCode || '—';
  const parts = [`${t(item.metric)} ${item.value}`];
  if (item.threshold !== undefined)
    parts.push(`${t('threshold')} ${item.threshold}`);
  if (item.belowThreshold !== undefined)
    parts.push(t(item.belowThreshold ? 'below' : 'above'));
  return parts.join(' · ');
}

function jump(id: string) {
  const element = document.querySelector<HTMLElement>(`#flow-${id}`);
  element?.focus({ preventScroll: true });
  element?.scrollIntoView?.({ block: 'start' });
}
function output(node: FlowNode) {
  return detail.value?.graph.edges.find((e) => e.from === node.id)?.fromPort;
}
function workerAction(action: FlowWorkerAction) {
  return t(action === 'RETRY' ? 'retryOperation' : workerLabels[action]);
}
function stateLabel(state: string) {
  return [
    'CANCELLED',
    'CANCELLING',
    'COMPLETED',
    'FAILED',
    'PARTIAL_COMPLETED',
    'PAUSED',
    'RUNNING',
    'SCHEDULED',
  ].includes(state)
    ? t(state)
    : state;
}
function frameChange(event: Event) {
  chooseFrame((event.target as HTMLSelectElement).value);
}
function attemptChange(event: Event) {
  chooseAttempt(Number((event.target as HTMLSelectElement).value));
}
</script>

<template>
  <div class="flow-runtime" data-testid="flow-runtime">
    <div class="line between">
      <Button v-if="narrow && selectedId" :disabled="writing" @click="back">
        {{ t('back') }}
      </Button>
      <h2 v-else>{{ t('runtime') }}</h2>
      <div class="line">
        <Button
          :loading="loading && !writing"
          :disabled="writing"
          @click="refresh"
        >
          {{ t('refresh') }}
        </Button>
        <Button
          v-if="!denied && (!narrow || !selectedId)"
          type="primary"
          :disabled="writing"
          @click="emit('newTask')"
        >
          {{ t('new') }}
        </Button>
      </div>
    </div>
    <Alert v-if="error" type="error" show-icon role="alert" :message="error" />
    <Alert
      v-if="feedback"
      type="success"
      show-icon
      role="status"
      :message="feedback"
    />
    <template v-if="!denied">
      <form
        v-show="!narrow || !selectedId"
        class="search-grid"
        @submit.prevent="search"
      >
        <label>{{ t('keyword')
          }}<Input v-model:value="filters.keyword" :maxlength="128" allow-clear /></label>
        <label>{{ t('plugin')
          }}<Input
            v-model:value="filters.pluginId"
            :maxlength="128"
            list="flow-plugin-names"
            :placeholder="t('filterPlugin')"
            allow-clear
        /></label>
        <datalist id="flow-plugin-names">
          <option
            v-for="item in pluginOptions"
            :key="item.id"
            :value="item.id"
            :label="item.name"
          ></option>
        </datalist>
        <label>{{ t('version')
          }}<Input v-model:value="filters.version" :maxlength="48" allow-clear /></label>
        <div class="line">
          <Button html-type="submit" :disabled="writing">
            {{ t('query') }}
          </Button>
          <Button :disabled="writing" @click="reset">
            {{ t(savedFilters ? 'backFilter' : 'reset') }}
          </Button>
        </div>
      </form>
      <div class="workspace" :class="{ 'single-pane': narrow }">
        <aside v-show="!narrow || !selectedId" class="sidebar">
          <div class="panel list-panel">
            <h3>
              {{ t('tasks') }}
              <span class="muted">{{ page?.total ?? '—' }}</span>
            </h3>
            <p v-if="!page?.items.length" class="muted">{{ t(placeholder) }}</p>
            <button
              v-for="item in page?.items"
              :id="`flow-row-${item.taskId}`"
              :key="item.taskId"
              type="button"
              :data-testid="`flow-task-${item.taskId}`"
              class="selectable task-row"
              :aria-pressed="selectedId === item.taskId"
              :disabled="writing"
              @click="showTask(item)"
            >
              <span class="line between"><strong>{{ item.taskName }}</strong><Tag :color="stateColor(item.state)">{{
                  t(item.state)
                }}</Tag></span>
              <span>{{ item.deviceName || item.deviceId }} ·
                {{ item.channelName || item.channelId }}</span>
              <small v-if="item.source === 'PERSON_TEMPLATE'">{{
                t('legacy')
              }}</small>
            </button>
            <Pagination
              v-if="page && page.total > query.pageSize"
              simple
              :disabled="writing"
              :current="query.pageNum"
              :page-size="query.pageSize"
              :total="page.total"
              @change="(pageNum: number) => applyQuery({ ...query, pageNum })"
            />
          </div>
          <nav
            v-if="task && binding && !narrow"
            class="panel trail"
            :aria-label="t('selected')"
          >
            <h3>{{ t('selected') }}</h3>
            <button type="button" @click="jump('task')">
              <small>{{ t('tasks') }}</small><strong>{{ task.taskName }}</strong>
            </button>
            <button type="button" @click="jump('graph')">
              <small>{{ t('plugin') }}</small><strong>{{ nodeName(binding) }} · {{ binding.version }}</strong>
            </button>
            <button type="button" @click="jump('history')">
              <small>{{ t('history') }}</small>
              <strong v-if="execution">{{ t(execution.state)
                }}<template v-if="attempt">
                  · {{ t('attempt') }} {{ attempt }}</template></strong>
              <strong v-else>{{ t('noExecution') }}</strong>
            </button>
            <button
              type="button"
              @click="jump(isPython ? 'instance' : 'calls')"
            >
              <small>{{ t('binding') }}</small>
              <strong v-if="isPython">{{ binding.instanceId
                }}<template v-if="worker">
                  · {{ t(worker.state) }}</template></strong>
              <strong v-else>{{ t('process') }} ·
                {{ t(latest.get(binding.id)?.state ?? 'noRecord') }}</strong>
            </button>
          </nav>
        </aside>
        <div v-show="showDetail" class="detail">
          <template v-if="task && detail">
            <article id="flow-task" tabindex="-1" class="panel">
              <div class="line between">
                <div class="line">
                  <h2 ref="focusTitle" tabindex="-1">{{ task.taskName }}</h2>
                  <Tag :color="stateColor(task.state)">{{ t(task.state) }}</Tag>
                  <Tag
                    v-if="task.health !== 'PENDING'"
                    :color="stateColor(task.health)"
                  >
                    {{ health }}
                  </Tag>
                </div>
                <div v-if="task.source === 'DESIGNER'" class="line">
                  <Button
                    v-for="action in task.actions"
                    :key="action"
                    :danger="action === 'STOP'"
                    :disabled="loading || taskDenied"
                    @click="askTask(action)"
                  >
                    {{ t(taskLabels[action]) }}
                  </Button>
                </div>
                <Tag v-else>{{ t('legacy') }}</Tag>
              </div>
              <p class="line muted">
                <span>{{ task.deviceName || task.deviceId }} /
                  {{ task.channelName || task.channelId }}</span>
                <span>{{
                  $t('pluginFlow.interval', { n: task.intervalSeconds })
                }}</span>
                <span>{{
                  $t('pluginFlow.frames', { n: task.frameCount })
                }}</span>
                <span v-if="task.lastFrameAt !== undefined">{{ t('last') }} {{ formatDateTime(task.lastFrameAt) }}</span>
              </p>
              <dl class="identity">
                <dt>{{ t('taskId') }}</dt>
                <dd>{{ task.taskId }}</dd>
                <dt>{{ t('release') }}</dt>
                <dd>{{ task.releaseId }}</dd>
              </dl>
            </article>
            <article id="flow-graph" tabindex="-1" class="panel">
              <div class="line between">
                <h3>{{ t('graph') }}</h3>
                <Button
                  v-if="binding"
                  size="small"
                  type="link"
                  :disabled="loading"
                  @click="findReferences(binding)"
                >
                  {{ t('references') }}
                </Button>
              </div>
              <ol class="pipeline">
                <li v-for="(node, index) in nodes" :key="node.id">
                  <button
                    type="button"
                    class="selectable step"
                    :disabled="loading"
                    :aria-pressed="nodeId === node.id"
                    :data-testid="`flow-binding-${node.id}`"
                    :data-plugin-id="node.pluginId"
                    @click="selectNode(node)"
                  >
                    <span class="step-title"><span class="ordinal">{{ index + 1 }}</span><strong>{{ nodeName(node) }}</strong></span>
                    <small>{{ node.version }}</small>
                    <Tag :color="stateColor(latest.get(node.id)?.state ?? '')">
                      {{ t(latest.get(node.id)?.state ?? 'noRecord') }}
                    </Tag>
                  </button>
                  <span
                    v-if="output(node)"
                    class="connector"
                    :data-port="output(node)"
                    >{{ t(`${output(node)}Port`)
                    }}<span aria-hidden="true">{{
                      narrow ? '↓' : '→'
                    }}</span></span>
                </li>
              </ol>
              <details
                :key="task.releaseId"
                :open="layoutVisible"
                @toggle="toggleLayout"
              >
                <summary>{{ t('layout') }}</summary>
                <div v-if="layoutVisible" class="layout">
                  <div
                    class="canvas"
                    :style="{
                      width: `${layout.width}px`,
                      minWidth: `${layout.width * 0.54}px`,
                      height: `${layout.height}px`,
                    }"
                  >
                    <svg
                      aria-hidden="true"
                      :viewBox="`0 0 ${layout.width} ${layout.height}`"
                      preserveAspectRatio="none"
                      width="100%"
                      :height="layout.height"
                    >
                      <defs>
                        <marker
                          id="flow-tip"
                          markerWidth="6"
                          markerHeight="6"
                          refX="5"
                          refY="3"
                          orient="auto"
                        >
                          <path d="M0 0L6 3L0 6" fill="currentColor" />
                        </marker>
                      </defs>
                      <path
                        v-for="line in layout.edges"
                        :key="line.id"
                        :d="line.path"
                        stroke="currentColor"
                        stroke-width="2"
                        fill="none"
                        marker-end="url(#flow-tip)"
                      />
                    </svg>
                    <button
                      v-for="node in layout.items"
                      :key="node.id"
                      type="button"
                      class="selectable layout-node"
                      :aria-pressed="node.id === nodeId"
                      :disabled="loading"
                      :style="{
                        left: `${(100 * node.x) / layout.width}%`,
                        top: `${node.y}px`,
                        width: `${(100 * nodeWidth) / layout.width}%`,
                        height: `${nodeHeight}px`,
                      }"
                      @click="selectNode(node)"
                    >
                      <strong>{{ nodeName(node) }}</strong><small>{{ node.version }}</small>
                      <Tag
                        :color="stateColor(latest.get(node.id)?.state ?? '')"
                      >
                        {{ t(latest.get(node.id)?.state ?? 'noRecord') }}
                      </Tag>
                    </button>
                  </div>
                </div>
              </details>
              <div v-if="binding" id="flow-binding-current" class="binding">
                <strong :title="binding.id">{{ nodeName(binding) }}</strong>
                <span v-if="isPython">{{ binding.pluginId }} · {{ binding.version }}</span>
                <span>{{ t('binding') }} {{ binding.instanceId }}</span>
                <span v-if="!isPython" class="muted">{{ t('builtin') }}</span>
                <span v-if="binding.config.threshold !== undefined">{{ t('threshold') }} {{ binding.config.threshold }}</span>
                <span v-if="binding.config.confidenceMin !== undefined">{{ t('minimumConfidence') }}
                  {{ binding.config.confidenceMin }}</span>
              </div>
            </article>

            <article id="flow-history" tabindex="-1" class="panel">
              <h3>{{ t('history') }}</h3>
              <p v-if="!detail.executions.length" class="muted">
                {{ t('noExecution') }}
              </p>
              <div v-else class="execution-list">
                <button
                  v-for="item in detail.executions"
                  :key="item.executionId"
                  type="button"
                  class="selectable execution"
                  :data-testid="`flow-execution-${item.executionId}`"
                  :aria-pressed="
                    item.executionId === detail.selectedExecutionId
                  "
                  :disabled="writing"
                  @click="showExecution(item.executionId)"
                >
                  <span class="line"><Tag :color="stateColor(item.state)">{{
                      t(item.state)
                    }}</Tag><small>{{ t('runId') }} {{ item.executionId }}</small></span>
                  <small v-if="item.startedAt !== undefined">{{ t('started') }}
                    {{ formatDateTime(item.startedAt) }}</small>
                  <small v-if="item.finishedAt !== undefined">{{ t('ended') }}
                    {{ formatDateTime(item.finishedAt) }}</small>
                  <small v-if="item.errorCode">{{ item.errorCode }}</small>
                </button>
              </div>
              <div class="line between">
                <h3 id="flow-calls" tabindex="-1">{{ t('calls') }}</h3>
                <div class="line">
                  <label v-if="attempts.length">{{ t('attempt') }}
                    <select
                      :value="attempt"
                      :disabled="loading"
                      @change="attemptChange"
                    >
                      <option
                        v-for="value in attempts"
                        :key="value"
                        :value="value"
                      >
                        {{ value }}
                      </option>
                    </select>
                  </label>
                  <label v-if="frames.length">{{ t('frame') }}
                    <select
                      :value="frameId"
                      :disabled="loading"
                      @change="frameChange"
                    >
                      <option
                        v-for="value in frames"
                        :key="value"
                        :value="value"
                      >
                        {{ value }}
                      </option>
                    </select>
                  </label>
                </div>
              </div>
              <p class="muted">
                {{
                  $t('pluginFlow.latest', {
                    n: detail.recordLimit,
                    time: formatDateTime(detail.windowStartedAt),
                  })
                }}
                <Tag v-if="detail.truncated" color="warning">
                  {{ t('truncated') }}
                </Tag>
              </p>
              <Alert
                v-if="expired"
                type="warning"
                show-icon
                :message="t('expired')"
              />
              <p v-if="!records.length" class="empty-line">
                {{ t(execution?.state === 'PENDING' ? 'queued' : 'noCalls') }}
              </p>
              <ol v-else class="calls">
                <li v-for="item in records" :key="item.invocationId">
                  <button
                    type="button"
                    class="selectable call"
                    :data-testid="`flow-record-${item.invocationId}`"
                    :data-attempt="item.attempt"
                    :aria-pressed="invocationId === item.invocationId"
                    :disabled="loading"
                    @click="selectRecord(item)"
                  >
                    <span class="call-meta"><strong :title="item.nodeId">{{
                        labels.get(item.nodeId) || item.nodeId
                      }}</strong>
                      <small>{{ t(item.source) }}</small>
                      <Tag :color="stateColor(item.state)">{{
                        t(item.state)
                      }}</Tag>
                    </span>
                    <span>
                      <span :class="{ metric: item.metric }">{{
                        resultText(item)
                      }}</span>
                      <small v-if="item.errorCode && item.summary">{{
                        item.errorCode
                      }}</small>
                      <small
                        :class="
                          invocationId === item.invocationId
                            ? 'call-id'
                            : 'sr-only'
                        "
                        >{{ t('callId') }} {{ item.invocationId }}</small>
                      <small v-if="item.retryOf">{{ t('original') }} {{ item.retryOf }}</small>
                    </span>
                    <span class="timing">
                      <span v-if="item.durationMs !== undefined">{{ item.durationMs }} ms</span>
                      <small>{{ formatDateTime(item.startedAt) }}</small>
                    </span>
                  </button>
                  <Button
                    v-if="
                      item.retryable &&
                      unconfirmed?.retryOf !== item.invocationId &&
                      item.state === 'FAILED' &&
                      canOperate &&
                      nodeId === item.nodeId &&
                      worker?.actions.includes('RETRY')
                    "
                    :disabled="workerLoading || loading"
                    @click="askWorker('RETRY', undefined, item)"
                  >
                    {{ t('recompute') }}
                  </Button>
                  <small
                    v-else-if="unconfirmed?.retryOf === item.invocationId"
                    >{{ t('unconfirmed') }}</small>
                  <small
                    v-else-if="
                      item.state === 'FAILED' &&
                      !item.retryable &&
                      invocationId === item.invocationId
                    "
                    >{{ t('cannotRetry') }}</small>
                </li>
              </ol>
            </article>

            <article
              v-if="isPython"
              id="flow-instance"
              tabindex="-1"
              class="panel"
              data-testid="flow-worker"
            >
              <div class="line between">
                <div class="line">
                  <h3>{{ t('worker') }}</h3>
                  <Tag v-if="worker" :color="stateColor(worker.state)">
                    {{ t(worker.state) }}
                  </Tag>
                </div>
                <Button
                  :loading="workerLoading"
                  :disabled="loading"
                  @click="refreshWorker()"
                >
                  {{ t('refreshWorker') }}
                </Button>
              </div>
              <Alert
                v-if="workerError"
                type="warning"
                show-icon
                :message="workerError"
                role="alert"
              />
              <template v-if="worker">
                <p>
                  {{ worker.instanceId }} · {{ t('revision') }}
                  {{ worker.revision }}
                </p>
                <p v-if="worker.reason">{{ worker.reason }}</p>
                <p>
                  {{ $t('pluginFlow.shared', { n: worker.affectedTotal }) }}
                </p>
                <p v-if="!canOperate" class="muted">{{ t('readOnly') }}</p>
                <p v-else-if="!worker.actions.length" class="muted">
                  {{ t('noActions') }}
                </p>
                <div v-else class="line">
                  <Button
                    v-for="action in workerActions"
                    :key="action"
                    :disabled="loading || workerLoading"
                    :danger="action === 'STOP'"
                    @click="askWorker(action)"
                  >
                    {{ workerAction(action) }}
                  </Button>
                </div>
                <p v-if="worker.state === 'STOPPED'" class="muted">
                  {{ t('manualStop') }}
                </p>
                <h4>{{ t('operations') }}</h4>
                <p v-if="!worker.operations.length" class="muted">
                  {{ t('noRecord') }}
                </p>
                <div
                  v-for="item in worker.operations"
                  :key="item.operationId"
                  class="line operation"
                >
                  <strong>{{ workerAction(item.action) }}</strong>
                  <Tag :color="stateColor(item.state)">{{ t(item.state) }}</Tag>
                  <span>{{ item.operationId }}</span>
                  <span v-if="item.retryOf">{{ t('original') }} {{ item.retryOf }}</span>
                  <span>{{ formatDateTime(item.startedAt) }} ·
                    {{ item.durationMs }} ms</span>
                  <span v-if="item.errorCode">{{ item.errorCode }}</span>
                  <Button
                    v-if="
                      item.retryable &&
                      item.state === 'FAILED' &&
                      worker.actions.includes('RETRY') &&
                      canOperate
                    "
                    :disabled="loading || workerLoading"
                    @click="askWorker('RETRY', item.operationId)"
                  >
                    {{ t('retry') }}
                  </Button>
                </div>
              </template>
            </article>
          </template>
          <Empty v-else-if="!error" :description="t(placeholder)" />
        </div>
      </div>
    </template>
    <Modal
      :open="Boolean(confirm)"
      :title="$t('pluginFlow.confirmTitle', { action: actionLabel })"
      :ok-text="actionLabel"
      :cancel-text="t('cancel')"
      :ok-button-props="{ danger: confirm?.action === 'STOP' }"
      :cancel-button-props="{ disabled: writing }"
      :confirm-loading="writing"
      :closable="!writing"
      :mask-closable="!writing"
      :keyboard="!writing"
      :after-close="restoreFocus"
      @cancel="dismiss"
      @ok="submit"
    >
      <div v-if="confirm" class="confirmation">
        <template v-if="confirm.kind === 'task'">
          <strong>{{ confirm.target.taskName }}</strong>
          <p>{{ confirm.target.taskId }}</p>
          <p>{{ t('taskScope') }}</p>
          <p v-if="confirm.action === 'STOP'">{{ t('stopWarning') }}</p>
        </template>
        <template v-else>
          <strong>{{ confirm.target.instanceId }} ·
            {{ confirm.target.version }}</strong>
          <p>
            {{ confirm.target.pluginId }} · {{ t('revision') }}
            {{ confirm.target.revision }}
          </p>
          <p>
            {{ t(confirm.kind === 'inference' ? 'recomputeScope' : 'impact') }}
          </p>
          <p v-if="confirm.retryOf">
            {{ t('original') }} {{ confirm.retryOf }}
          </p>
          <p v-if="confirm.action === 'STOP'">{{ t('manualStop') }}</p>
          <strong>{{
            $t('pluginFlow.shared', { n: confirm.target.affectedTotal })
          }}</strong>
          <ul>
            <li v-for="item in confirm.target.affected" :key="item.taskId">
              {{ item.taskName }} · {{ stateLabel(item.state)
              }}<small>{{ item.deviceName }} {{ item.channelName }} ·
                {{ item.taskId }}</small>
            </li>
          </ul>
          <p
            v-if="confirm.target.affectedTotal > confirm.target.affected.length"
          >
            {{
              $t('pluginFlow.limited', { n: confirm.target.affected.length })
            }}
          </p>
        </template>
      </div>
    </Modal>
  </div>
</template>

<style scoped>
.flow-runtime,
.detail,
.panel,
.execution-list,
.confirmation {
  display: grid;
  gap: 14px;
  align-content: start;
  min-width: 0;
  overflow-wrap: anywhere;
}

.flow-runtime,
.detail,
.panel,
.confirmation {
  grid-template-columns: minmax(0, 1fr);
}

.flow-runtime :is(h2, h3, h4, p, dl, dd, ol),
.confirmation :is(p, ul) {
  margin: 0;
}

.flow-runtime h2 {
  font-size: 1rem;
  font-weight: 600;
}

.flow-runtime :is(h3, h4, strong),
.confirmation strong {
  font-weight: 600;
}

.flow-runtime small,
.confirmation small,
.muted {
  font-size: 0.8125rem;
  line-height: 1.55;
  color: hsl(var(--muted-foreground));
}

.flow-runtime small,
.confirmation small {
  display: block;
}

.line {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
}

.line > * {
  min-width: 0;
}

.between {
  justify-content: space-between;
}

.search-grid {
  display: grid;
  grid-template-columns: minmax(0, 1.4fr) minmax(0, 1fr) minmax(0, 0.8fr) auto;
  gap: 12px;
  align-items: end;
}

.search-grid label {
  display: grid;
  gap: 5px;
  min-width: 0;
  font-size: 0.8125rem;
}

.workspace {
  display: grid;
  grid-template-columns: clamp(215px, 23%, 320px) minmax(0, 1fr);
  gap: 14px;
  align-items: start;
}

.panel {
  gap: 12px;
  padding: 16px;
  background: hsl(var(--card));
  border: 1px solid hsl(var(--border));
  border-radius: 12px;
}

.sidebar {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 14px;
  min-width: 0;
}

.trail {
  gap: 0;
}

.trail h3 {
  margin-bottom: 8px;
}

.trail button {
  position: relative;
  padding: 6px 4px 6px 24px;
  text-align: left;
  border-radius: 6px;
}

.trail button:hover {
  background: hsl(var(--muted));
}

.trail button::before {
  position: absolute;
  top: 13px;
  left: 4px;
  width: 9px;
  height: 9px;
  content: '';
  border: 2px solid hsl(var(--primary));
  border-radius: 50%;
}

.trail button:not(:last-child)::after {
  position: absolute;
  top: 24px;
  bottom: -11px;
  left: 8px;
  width: 1px;
  content: '';
  background: hsl(var(--primary) / 35%);
}

.trail strong {
  font-size: 0.875rem;
}

.trail small {
  font-size: 0.75rem;
}

.detail :is(article, h3, .step, .call) {
  scroll-margin-block-start: 16px;
}

@media (min-width: 801px) {
  .sidebar {
    position: sticky;
    top: 12px;
    max-height: calc(100dvh - var(--vben-header-height, 88px) - 32px);
    overflow: auto;
  }

  .list-panel {
    max-height: 40dvh;
    overflow: auto;
  }
}

.list-panel {
  gap: 5px;
  padding: 10px;
}

.list-panel h3 {
  padding: 5px 8px;
}

.list-panel p {
  padding: 12px 8px;
}

.selectable {
  display: grid;
  gap: 4px;
  min-width: 0;
  padding: 10px;
  text-align: start;
  background: hsl(var(--card));
  border: 1px solid transparent;
  border-radius: 8px;
}

.selectable:hover {
  background: hsl(var(--muted));
}

.selectable[aria-pressed='true'] {
  background: hsl(var(--primary) / 7%);
  border-color: hsl(var(--primary) / 70%);
}

.selectable:active {
  background: hsl(var(--primary) / 14%);
}

.selectable:disabled {
  cursor: default;
}

.flow-runtime :is(button, select, summary):focus-visible {
  outline: 2px solid hsl(var(--ring));
  outline-offset: 1px;
}

.task-row > span:nth-child(2) {
  font-size: 0.8125rem;
  color: hsl(var(--muted-foreground));
}

.identity {
  display: grid;
  grid-template-columns: max-content minmax(0, 1fr);
  gap: 4px 12px;
  font-size: 0.8125rem;
}

.identity dt {
  color: hsl(var(--muted-foreground));
}

.identity dd,
.timing,
.metric {
  font-variant-numeric: tabular-nums;
}

.pipeline,
.calls,
.confirmation ul {
  padding: 0;
  list-style: none;
}

.pipeline {
  display: flex;
  padding: 3px 3px 8px;
  overflow-x: auto;
}

.pipeline li {
  display: flex;
  flex: 1 0 auto;
  align-items: center;
}

.step {
  flex: 1;
  gap: 6px;
  justify-items: start;
  border-color: hsl(var(--border));
}

.step-title {
  display: flex;
  gap: 6px;
  align-items: center;
}

.ordinal {
  display: grid;
  place-content: center;
  width: 20px;
  height: 20px;
  font-size: 0.75rem;
  background: hsl(var(--muted));
  border-radius: 50%;
}

.step[aria-pressed='true'] .ordinal {
  color: hsl(var(--primary-foreground));
  background: hsl(var(--primary));
}

.connector {
  display: grid;
  gap: 4px;
  place-items: center;
  min-width: 46px;
  font-size: 0.6875rem;
  color: hsl(var(--muted-foreground));
}

.connector span {
  font-size: 1.25rem;
  line-height: 1;
}

.binding {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 16px;
  padding-block-start: 12px;
  font-size: 0.8125rem;
  border-top: 1px solid hsl(var(--border));
}

.binding span {
  min-width: 0;
}

summary {
  font-size: 0.8125rem;
  color: hsl(var(--primary));
  cursor: pointer;
}

.layout {
  max-height: 60dvh;
  overflow: auto;
}

.canvas {
  position: relative;
  max-width: 100%;
  margin-inline: auto;
  color: hsl(var(--muted-foreground));
  background-image: radial-gradient(hsl(var(--border)) 1px, transparent 1px);
  background-size: 16px 16px;
}

.layout-node {
  position: absolute;
  align-content: center;
  justify-items: start;
  color: hsl(var(--foreground));
  border-color: hsl(var(--border));
}

.execution-list,
.calls {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 6px;
}

.execution {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 16px;
  align-items: center;
  border-color: hsl(var(--border));
}

.flow-runtime select {
  max-width: 190px;
  min-height: 32px;
  padding: 3px 8px;
  margin-inline-start: 4px;
  background: hsl(var(--card));
  border: 1px solid hsl(var(--border));
  border-radius: 6px;
}

.empty-line {
  padding: 16px;
  text-align: center;
  background: hsl(var(--muted));
  border-radius: 8px;
}

.call {
  grid-template-columns: minmax(132px, 1fr) minmax(0, 1.65fr) minmax(90px, 1fr);
  gap: 8px;
  align-items: center;
  width: 100%;
}

.call small.call-id {
  margin-top: 3px;
  font-size: 0.75rem;
}

.call-meta {
  display: grid;
  grid-template-columns: max-content max-content;
  gap: 3px 8px;
  align-items: center;
}

.call-meta small {
  grid-area: 2/1/3/3;
}

.timing {
  text-align: end;
}

.metric {
  display: block;
  color: hsl(var(--primary));
}

.calls li + li,
.operation,
.confirmation li {
  padding-block-start: 6px;
  border-top: 1px solid hsl(var(--border));
}

.confirmation {
  max-height: 58dvh;
  padding-inline-end: 6px;
  overflow: auto;
}

.confirmation li {
  padding-block: 8px;
}

.workspace.single-pane {
  grid-template-columns: minmax(0, 1fr);
}

/* Leave the last result readable next to Vben's floating back-to-top button. */
.operation:last-child {
  padding-inline-end: 40px;
}

@media (min-width: 801px) {
  .call {
    padding-block: 5px;
    padding-inline-end: 36px;
  }

  .calls {
    gap: 3px;
  }

  .calls li + li {
    padding-block-start: 3px;
  }
}

@media (max-width: 800px) {
  .detail {
    padding-block-end: 48px;
  }

  .search-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px;
  }

  .search-grid label:first-child,
  .search-grid .line {
    grid-column: 1/-1;
  }

  .panel {
    padding: 12px;
  }

  .pipeline {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
  }

  .pipeline li {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
  }

  .step {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
  }

  .connector {
    display: flex;
    flex-direction: row-reverse;
    gap: 8px;
    justify-content: flex-end;
    min-height: 30px;
    padding-inline-start: 14px;
  }

  .call {
    grid-template-columns: minmax(0, 1fr);
  }

  .timing {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    justify-content: space-between;
    padding-inline-end: 28px;
    text-align: start;
  }

  .identity {
    grid-template-columns: minmax(0, 1fr);
    gap: 2px;
  }

  .identity dd + dt {
    margin-block-start: 4px;
  }
}
</style>
