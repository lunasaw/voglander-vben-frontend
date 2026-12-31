<script lang="ts" setup>
import type { Field } from './use-grant-picker';

import type { Change, Draft } from '#/api/vision/pipeline';

import { computed } from 'vue';

import { Page } from '@vben/common-ui';

import {
  Alert,
  Button,
  Card,
  Checkbox,
  Empty,
  Pagination,
  Popconfirm,
  Select,
  Tag,
} from 'ant-design-vue';

import { pageSize } from '#/api/vision/pipeline';
import { canEditLabels, isOrganized } from '#/api/vision/pipeline-tasks';
import { $t } from '#/locales';
import { formatDateTime } from '#/views/image/shared/image-presentation';

import LiteFlowDraftEditor from './liteflow/LiteFlowDraftEditor.vue';
import LiteFlowReleaseViewer from './liteflow/LiteFlowReleaseViewer.vue';
import { actionsFor, analysisOf, latestChange } from './presentation';
import TaskBatchPanel from './TaskBatchPanel.vue';
import TaskFilters from './TaskFilters.vue';
import TaskLabelFields from './TaskLabelFields.vue';
import { usePipeline } from './use-pipeline';

const {
  Drawer,
  drawer,
  mode,
  catalog,
  template,
  drafts,
  pendingCanvas,
  discardPendingCanvas,
  selectRelease,
  listDrafts,
  openLiteFlow,
  openDraft,
  sourceMismatch,
  canCreateDraft,
  createDraft,
  commitDraft,
  grants,
  grantsReady,
  canList,
  taskPage,
  organized,
  toggleOrganized,
  filterTasks,
  batch,
  labels,
  saveLabels,
  rereadLabels,
  listPending,
  tasks,
  taskTotal,
  channelKey,
  channelOptions,
  result,
  ready,
  selectedTask,
  selectedEvent,
  changes,
  changePage,
  changeTotal,
  image,
  zoomed,
  error,
  notice,
  busy,
  writing,
  picker,
  grantFields,
  invalidGrant,
  refresh,
  publish,
  listTasks,
  openPanel,
  loadPanel,
  more,
  choose,
  saveGrant,
  updateGrant,
  selectChannel,
  testFrame,
  badImage,
  start,
  control,
  listChanges,
  showOriginal,
  clearImage,
} = usePipeline();

const panels = {
  batch: ['pipeline.batch.title', 'pipeline.batch.hint'],
  grant: ['pipeline.grant', 'pipeline.grantHint'],
  labels: ['pipeline.labels.edit', 'pipeline.labels.hint'],
  review: ['pipeline.events', 'pipeline.eventsHint'],
  start: ['pipeline.startTitle', 'pipeline.startHint'],
  versions: ['pipeline.versions.title', 'pipeline.versions.hint'],
} as const;
const panel = computed(() => panels[mode.value ?? 'start']);
const labelsLocked = computed(
  () =>
    busy.value ||
    !!labels.pending ||
    listPending.value ||
    labels.conflict ||
    !labels.current ||
    !canEditLabels(labels.current),
);

function versionText(key: string) {
  return $t(`pipeline.versions.${key}`);
}
function identity(row: Draft) {
  return $t('pipeline.versions.identity', {
    mode: versionText(row.mode),
    revision: row.revision,
    version: row.version,
  });
}
const draftLocked = computed(
  () => busy.value || !!drafts.pendingId || drafts.draft?.state === 'PUBLISHED',
);
const sourceOptions = computed(() =>
  drafts.versions
    .filter((row) => row.current)
    .map((row) => ({
      value: row.releaseId,
      label: `${row.templateName} v${row.revision} · ${row.releaseId}`,
    })),
);
const releaseOptions = computed(() =>
  catalog.value?.items.map((row) => ({
    value: row.releaseId,
    label: `${row.templateName} · ${row.releaseId}`,
  })),
);

function presence(value?: boolean) {
  if (value === undefined) return $t('pipeline.waiting');
  return $t(value ? 'pipeline.present' : 'pipeline.absent');
}
function changeText(
  change?: Pick<Change, 'afterHasPerson' | 'beforeHasPerson'>,
) {
  return change
    ? `${presence(change.beforeHasPerson)} → ${presence(change.afterHasPerson)}`
    : $t('pipeline.noChanges');
}
function updateField(field: Field, value: unknown) {
  if (typeof value === 'string') choose(field, value);
}
</script>

<template>
  <Page :title="$t('pipeline.title')" :description="$t('pipeline.description')">
    <div class="grid min-w-0 gap-4">
      <Alert
        v-if="!mode && error"
        type="warning"
        show-icon
        :message="error"
        role="alert"
      />
      <Alert
        v-if="!mode && notice"
        type="success"
        show-icon
        :message="notice"
        role="status"
      />
      <Card v-if="catalog?.canManage || canList" size="small" class="min-w-0">
        <div
          v-if="catalog && catalog.items.length > 1"
          class="mb-3 grid min-w-0 grid-cols-1 gap-1"
        >
          <label for="pipeline-release">{{ versionText('release') }}</label>
          <Select
            id="pipeline-release"
            class="w-full min-w-0"
            :value="template?.releaseId"
            :options="releaseOptions"
            show-search
            option-filter-prop="label"
            :disabled="busy"
            @change="selectRelease(String($event))"
          />
        </div>
        <div class="split">
          <div>
            <div class="actions">
              <h2>{{ template?.templateName || $t('pipeline.builtin') }}</h2>
              <Tag
                v-if="catalog?.canManage"
                :color="template ? 'success' : 'default'"
              >
                {{
                  $t(template ? 'pipeline.published' : 'pipeline.unpublished')
                }}
              </Tag>
              <Button
                v-if="catalog?.canManage && template"
                type="link"
                class="!inline-flex items-center gap-1.5 !px-0"
                data-testid="liteflow-open"
                :disabled="busy"
                @click="openLiteFlow"
              >
                <svg
                  aria-hidden="true"
                  viewBox="0 0 24 24"
                  width="16"
                  height="16"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.8"
                  stroke-linejoin="round"
                >
                  <rect x="3" y="3" width="7" height="7" rx="2" />
                  <path d="M6.5 10v4.5a3 3 0 0 0 3 3H14" />
                  <rect x="14" y="14" width="7" height="7" rx="2" />
                </svg>
                {{ versionText('liteflow') }}
              </Button>
            </div>
            <p class="hint">
              {{
                template
                  ? $t('pipeline.interval', {
                      seconds: template.intervalSeconds,
                    })
                  : $t('pipeline.publishHint')
              }}
            </p>
          </div>
          <div class="actions">
            <Button :disabled="busy" @click="refresh">
              {{ $t('pipeline.refresh') }}
            </Button>
            <Button
              v-if="catalog?.canManage && !template"
              type="primary"
              :loading="writing"
              :disabled="busy"
              @click="publish"
            >
              {{ $t('pipeline.publish') }}
            </Button>
            <Button
              v-if="catalog?.canManage && template"
              :disabled="busy"
              @click="openPanel('versions', $event)"
            >
              {{ versionText('title') }}
            </Button>
            <Button
              v-if="template?.canUse"
              :disabled="busy"
              data-testid="batch-open"
              @click="openPanel('batch', $event)"
            >
              {{ $t('pipeline.batch.title') }}
            </Button>
            <Button
              v-if="template?.canUse"
              type="primary"
              :disabled="busy"
              @click="openPanel('start', $event)"
            >
              {{ $t('pipeline.startTitle') }}
            </Button>
          </div>
        </div>
      </Card>
      <div v-else class="grid justify-items-center gap-3 py-4">
        <span v-if="busy" role="status">{{ $t('pipeline.loading') }}</span>
        <template v-else>
          <Empty v-if="!error" :description="$t('pipeline.noAccess')" />
          <Button @click="refresh">{{ $t('pipeline.refresh') }}</Button>
        </template>
      </div>

      <Card
        v-if="catalog?.canManage && template"
        :key="template.releaseId"
        size="small"
      >
        <div class="split">
          <h2>{{ $t('pipeline.grantTitle') }}</h2>
          <Button
            type="primary"
            :disabled="busy || !grantsReady"
            @click="openPanel('grant', $event)"
          >
            {{ $t('pipeline.grant') }}
          </Button>
        </div>
        <Empty
          v-if="grantsReady && !grants.length && !busy && !error"
          :description="$t('pipeline.grantEmpty')"
        />
        <div
          v-for="grant of grants"
          :key="JSON.stringify([grant.userId, grant.deviceId, grant.channelId])"
          class="split item"
          data-testid="grant"
        >
          <div>
            <strong>{{ $t('pipeline.account', { id: grant.userId }) }}</strong>
            <div class="hint">{{ grant.deviceId }} / {{ grant.channelId }}</div>
          </div>
          <div class="actions">
            <Tag v-if="grant.canUse" color="blue">{{ $t('pipeline.use') }}</Tag>
            <Tag v-if="grant.canReview" color="green">
              {{ $t('pipeline.review') }}
            </Tag>
            <Popconfirm
              :title="$t('pipeline.revokeHint')"
              :ok-text="$t('pipeline.confirmRevoke')"
              :cancel-text="$t('common.cancel')"
              @confirm="
                updateGrant({ ...grant, canUse: false, canReview: false })
              "
            >
              <Button danger :disabled="busy">
                {{ $t('pipeline.revoke') }}
              </Button>
            </Popconfirm>
          </div>
        </div>
      </Card>

      <Card
        v-if="canList"
        size="small"
        :data-testid="organized ? 'organized-panel' : undefined"
      >
        <div class="split">
          <div class="actions">
            <h2>{{ $t('pipeline.tasks') }}</h2>
            <Tag v-if="organized">{{ $t('pipeline.labels.title') }}</Tag>
          </div>
          <div class="actions">
            <Button
              :disabled="busy"
              data-testid="organize-open"
              :aria-pressed="organized"
              @click="toggleOrganized"
            >
              {{
                $t(
                  organized
                    ? 'pipeline.labels.normal'
                    : 'pipeline.labels.title',
                )
              }}
            </Button>
            <Button
              id="pipeline-tasks-refresh"
              :disabled="busy"
              @click="listTasks(taskPage)"
            >
              {{ $t('pipeline.updateTasks') }}
            </Button>
          </div>
        </div>
        <template v-if="organized">
          <TaskFilters
            :busy="busy"
            :releases="releaseOptions ?? []"
            @query="filterTasks"
          />
          <p class="hint" role="status">
            {{
              busy
                ? $t('pipeline.loading')
                : $t('pipeline.labels.total', { count: taskTotal })
            }}
          </p>
        </template>
        <Empty
          v-if="!tasks.length && !busy && !error"
          :description="
            $t(organized ? 'pipeline.labels.empty' : 'pipeline.emptyTasks')
          "
        />
        <article
          v-for="task in tasks"
          :key="task.taskId"
          class="item grid gap-3"
          :class="{ 'organized-controls': organized && task.canControl }"
          :data-testid="organized ? 'organized-task' : 'task'"
          :data-task-id="task.taskId"
          :data-release-id="task.releaseId"
          :data-label-version="
            organized && isOrganized(task) ? task.labelVersion : undefined
          "
        >
          <div class="split">
            <div class="actions">
              <h3>
                {{ task.deviceName || task.deviceId }} /
                {{ task.channelName || task.channelId }}
              </h3>
              <Tag
                :color="task.status === 'RUNNING' ? 'processing' : 'default'"
              >
                {{ $t(`pipeline.status.${task.status}`) }}
              </Tag>
              <Tag :color="task.health === 'HEALTHY' ? 'success' : 'warning'">
                {{ $t(`pipeline.health.${task.health}`) }}
              </Tag>
            </div>
            <div class="hint flex flex-wrap gap-x-3">
              <span>{{ task.templateName }}</span>
              <span v-if="organized">{{ task.releaseId }}</span>
              <span>{{ task.taskId }}</span>
            </div>
          </div>
          <div v-if="organized && isOrganized(task)" class="actions metadata">
            <strong>{{
              task.groupName || $t('pipeline.labels.ungrouped')
            }}</strong>
            <Tag v-for="tag in task.tags" :key="tag">{{ tag }}</Tag>
            <span v-if="!task.tags.length" class="hint">{{
              $t('pipeline.labels.noTags')
            }}</span>
            <Button
              v-if="canEditLabels(task)"
              type="link"
              class="!px-0"
              :disabled="busy"
              @click="openPanel('labels', $event, task)"
            >
              {{ $t('pipeline.labels.edit') }}
            </Button>
            <span v-else class="hint">{{
              $t('pipeline.labels.readOnly')
            }}</span>
          </div>
          <div class="split">
            <div class="grid gap-1">
              <div>
                {{ $t('pipeline.analysis') }} · {{ presence(analysisOf(task)) }}
                <time v-if="task.lastAnalysisTime">{{
                  formatDateTime(task.lastAnalysisTime)
                }}</time>
              </div>
              <div v-if="task.canReview">
                {{ $t('pipeline.latest') }} ·
                {{ changeText(latestChange(task)) }}
                <time v-if="latestChange(task)">{{
                  formatDateTime(latestChange(task)?.observedTime)
                }}</time>
              </div>
              <span v-if="task.reason" class="text-destructive">{{
                task.reason
              }}</span>
            </div>
            <div class="actions">
              <Button
                v-if="task.canReview"
                :disabled="busy"
                @click="openPanel('review', $event, task)"
              >
                {{ $t('pipeline.events') }}
              </Button>
              <template v-for="action of actionsFor(task)" :key="action">
                <Popconfirm
                  v-if="action === 'STOP'"
                  :title="$t('pipeline.stopHint')"
                  :ok-text="$t('pipeline.confirmStop')"
                  :cancel-text="$t('common.cancel')"
                  @confirm="control(task, action)"
                >
                  <Button :disabled="busy" danger>
                    {{ $t('pipeline.action.STOP') }}
                  </Button>
                </Popconfirm>
                <Button v-else :disabled="busy" @click="control(task, action)">
                  {{ $t(`pipeline.action.${action}`) }}
                </Button>
              </template>
            </div>
          </div>
        </article>
        <Pagination
          v-if="taskTotal > pageSize"
          :current="taskPage"
          :page-size="pageSize"
          :disabled="busy"
          :total="taskTotal"
          simple
          @change="listTasks"
        />
      </Card>
    </div>
    <Drawer
      :class="
        mode === 'versions' && drafts.canvasOpen
          ? 'w-full max-w-[1160px]'
          : 'w-full max-w-[640px]'
      "
      header-class="pipeline-header"
      :title="$t(panel[0])"
      :description="$t(panel[1])"
      :close-on-click-modal="
        !writing && !pendingCanvas && !drafts.publishedConflict
      "
      :close-on-press-escape="
        !writing &&
        !pendingCanvas &&
        !drafts.publishedConflict &&
        !(mode === 'versions' && drafts.canvasInteracting)
      "
    >
      <div class="panel mx-1 my-3 sm:mx-3" :inert="writing">
        <div v-if="mode === 'grant'" class="panel">
          <div v-for="field in grantFields" :key="field">
            <label :for="`pipeline-${field}`">{{
              $t(`pipeline.fields.${field}`)
            }}</label>
            <Select
              :id="`pipeline-${field}`"
              :value="picker.draft[field] || undefined"
              :options="picker.options[field].rows"
              :status="invalidGrant === field ? 'error' : undefined"
              :disabled="
                busy || (field === 'channelId' && !picker.draft.deviceId)
              "
              show-search
              option-filter-prop="label"
              :placeholder="$t('pipeline.choose')"
              @change="updateField(field, $event)"
            />
            <p
              v-if="invalidGrant === field"
              role="alert"
              class="mt-1 text-destructive"
            >
              {{ $t('pipeline.missing') }}
            </p>
            <Button
              v-if="
                picker.options[field].total > picker.options[field].rows.length
              "
              type="link"
              :disabled="busy"
              @click="more(field)"
            >
              {{ $t('pipeline.more') }}
            </Button>
          </div>
          <fieldset @change="invalidGrant = undefined">
            <legend>{{ $t('pipeline.rights') }}</legend>
            <div class="actions">
              <Checkbox
                id="pipeline-rights"
                v-model:checked="picker.draft.canUse"
              >
                {{ $t('pipeline.use') }}
              </Checkbox>
              <Checkbox v-model:checked="picker.draft.canReview">
                {{ $t('pipeline.review') }}
              </Checkbox>
            </div>
            <p
              v-if="invalidGrant === 'rights'"
              role="alert"
              class="mt-1 text-destructive"
            >
              {{ $t('pipeline.chooseRights') }}
            </p>
          </fieldset>
        </div>
        <template v-else-if="mode === 'versions'">
          <LiteFlowDraftEditor
            v-if="drafts.draft"
            :drafts="drafts"
            :locked="draftLocked"
            :writing="writing"
          />
          <template v-else-if="drafts.versions.length">
            <div>
              <label for="pipeline-source">{{ versionText('source') }}</label>
              <Select
                id="pipeline-source"
                v-model:value="drafts.sourceId"
                show-search
                option-filter-prop="label"
                :options="sourceOptions"
                :disabled="draftLocked"
              />
              <p v-if="drafts.source" class="hint">
                {{ drafts.source.releaseId }} · {{ versionText('threshold') }}
                {{ drafts.source.confidenceMin }}
              </p>
            </div>
            <LiteFlowReleaseViewer :drafts="drafts" :locked="draftLocked" />
            <div>
              <div class="actions">
                <Button
                  :disabled="!canCreateDraft"
                  aria-describedby="pipeline-source-hint"
                  type="primary"
                  @click="createDraft('COPY')"
                >
                  {{ versionText('copy') }}
                </Button>
                <Button
                  :disabled="!canCreateDraft"
                  aria-describedby="pipeline-source-hint"
                  @click="createDraft('UPGRADE')"
                >
                  {{ versionText('upgrade') }}
                </Button>
              </div>
              <p id="pipeline-source-hint" role="status" class="hint mt-2">
                {{
                  versionText(sourceMismatch ? 'sourceMismatch' : 'copyHint')
                }}
              </p>
            </div>
            <div>
              <h3>{{ versionText('list') }}</h3>
              <Empty v-if="!drafts.total" :description="versionText('empty')" />
              <div
                v-for="row in drafts.items"
                :key="row.draftId"
                class="item split"
                data-testid="draft-row"
              >
                <div>
                  <strong>{{ row.templateName }}</strong>
                  <p class="hint">
                    {{ identity(row) }} · {{ versionText(row.state) }}
                  </p>
                  <p class="hint">{{ row.draftId }}</p>
                </div>
                <Button :disabled="draftLocked" @click="openDraft(row.draftId)">
                  {{ versionText('resume') }}
                </Button>
              </div>
              <Pagination
                v-if="drafts.total > pageSize"
                simple
                :current="drafts.page"
                :page-size="pageSize"
                :total="drafts.total"
                :disabled="draftLocked"
                @change="listDrafts"
              />
            </div>
          </template>
          <Button
            v-if="drafts.pendingId"
            id="pipeline-reread-draft"
            :disabled="busy"
            @click="openDraft(drafts.pendingId)"
          >
            {{ versionText('reread') }}
          </Button>
        </template>
        <TaskBatchPanel
          v-else-if="mode === 'batch' && template"
          :template="template"
          :busy="busy"
          :batch="batch"
        />
        <template v-else-if="mode === 'labels' && labels.current">
          <div>
            <h3>
              {{ labels.current.deviceName || labels.current.deviceId }} /
              {{ labels.current.channelName || labels.current.channelId }}
            </h3>
            <p class="hint">
              {{ labels.current.templateName }} · {{ labels.current.releaseId }}
            </p>
            <p class="hint">{{ labels.current.taskId }}</p>
          </div>
          <Alert
            v-if="labels.conflict"
            :message="$t('pipeline.labels.conflict')"
            show-icon
            type="warning"
            role="alert"
          >
            <template #description>
              <p class="my-2">
                {{ $t('pipeline.labels.latest') }} ·
                {{
                  labels.current.groupName || $t('pipeline.labels.ungrouped')
                }}
                <Tag v-for="tag in labels.current.tags" :key="tag">
                  {{ tag }}
                </Tag>
              </p>
              <Button :disabled="busy" @click="labels.restore">
                {{ $t('pipeline.labels.restore') }}
              </Button>
            </template>
          </Alert>
          <TaskLabelFields :fields="labels.fields" :locked="labelsLocked" />
          <Alert
            v-if="labels.error"
            type="warning"
            show-icon
            role="alert"
            :message="labels.error"
          />
          <p v-if="!canEditLabels(labels.current)" class="hint">
            {{ $t('pipeline.labels.readOnly') }}
          </p>
        </template>
        <template v-else-if="mode === 'start'">
          <div>
            <h3>{{ template?.templateName }}</h3>
            <p class="hint">
              {{
                $t('pipeline.interval', { seconds: template?.intervalSeconds })
              }}
            </p>
          </div>
          <div>
            <label for="pipeline-channel">{{ $t('pipeline.channel') }}</label>
            <Select
              id="pipeline-channel"
              :value="channelKey"
              :options="channelOptions"
              :disabled="busy || !channelOptions.length"
              show-search
              option-filter-prop="label"
              :placeholder="$t('pipeline.choose')"
              @change="selectChannel(String($event))"
            />
            <p v-if="!channelOptions.length && !busy && !error" class="hint">
              {{ $t('pipeline.noChannels') }}
            </p>
          </div>
          <figure v-if="result" class="grid gap-2">
            <img
              class="max-h-72 w-full rounded-md object-contain"
              :alt="$t('pipeline.previewAlt')"
              :src="`data:image/jpeg;base64,${result.imageBase64}`"
              @load="ready = true"
              @error="badImage"
            />
            <figcaption class="actions">
              <strong>{{ presence(result.hasPerson) }}</strong>
              <time>{{ formatDateTime(result.observedTime) }}</time>
              <span>{{
                $t('pipeline.elapsed', { ms: result.elapsedMs })
              }}</span>
              <span v-if="result.confidence != null">{{
                $t('pipeline.confidence', {
                  value: Math.round(result.confidence * 100),
                })
              }}</span>
            </figcaption>
          </figure>
        </template>
        <template v-else-if="mode === 'review' && selectedTask">
          <div>
            <h3>
              {{ selectedTask.deviceName || selectedTask.deviceId }} /
              {{ selectedTask.channelName || selectedTask.channelId }}
            </h3>
            <div class="hint flex flex-wrap gap-x-3">
              <span>{{ selectedTask.templateName }}</span>
              <span>{{ selectedTask.taskId }}</span>
            </div>
          </div>
          <div class="split">
            <Button
              id="pipeline-refresh"
              :disabled="busy"
              @click="listChanges(changePage)"
            >
              {{ $t('pipeline.refreshEvents') }}
            </Button>
            <Pagination
              v-if="changeTotal > pageSize"
              :current="changePage"
              :page-size="pageSize"
              :disabled="busy"
              :total="changeTotal"
              simple
              @change="listChanges"
            />
          </div>
          <Empty
            v-if="!changes.length && !busy && !error"
            :description="$t('pipeline.noChanges')"
          />
          <article
            v-for="row in changes"
            :key="row.eventId"
            class="item"
            data-testid="change"
          >
            <div class="split">
              <div>
                <h3>{{ changeText(row) }}</h3>
                <time>{{ formatDateTime(row.observedTime) }}</time>
              </div>
              <Button
                v-if="
                  row.evidenceStatus === 'READY' &&
                  selectedEvent !== row.eventId
                "
                :disabled="busy"
                @click="showOriginal(row)"
              >
                {{ $t('pipeline.evidence.READY') }}
              </Button>
              <span v-else-if="row.evidenceStatus !== 'READY'" class="hint">{{
                $t(`pipeline.evidence.${row.evidenceStatus}`)
              }}</span>
              <div v-else class="actions">
                <Button id="pipeline-image" @click="zoomed = !zoomed">
                  {{ $t(zoomed ? 'pipeline.fit' : 'pipeline.actualSize') }}
                </Button>
                <Button @click="clearImage">
                  {{ $t('pipeline.closeImage') }}
                </Button>
              </div>
            </div>
            <div
              v-if="selectedEvent === row.eventId && image"
              class="mt-3 max-h-[55vh] overflow-auto rounded-md"
            >
              <img
                :alt="$t('pipeline.original')"
                :src="image"
                :class="
                  zoomed ? 'max-w-none' : 'max-h-[55vh] w-full object-contain'
                "
                @error="badImage"
              />
            </div>
          </article>
        </template>
        <span v-if="mode && busy && !writing" role="status">{{
          $t('pipeline.loading')
        }}</span>
        <Alert
          v-if="mode && error"
          type="warning"
          show-icon
          :message="error"
          role="alert"
        />
        <Button
          v-if="
            error &&
            !busy &&
            ((mode === 'versions' && !drafts.versions.length) ||
              (mode === 'start' && !channelOptions.length) ||
              (mode === 'batch' && !batch.choices.length) ||
              (mode === 'grant' &&
                (!picker.options.userId.page ||
                  !picker.options.deviceId.page ||
                  (picker.draft.deviceId && !picker.options.channelId.page))) ||
              (mode === 'review' && !changes.length))
          "
          @click="loadPanel"
        >
          {{ $t('pipeline.retry') }}
        </Button>
      </div>
      <template #footer>
        <div class="actions">
          <Popconfirm
            v-if="pendingCanvas"
            :title="versionText('discardPending')"
            :ok-text="versionText('discardClose')"
            :cancel-text="versionText('keepChecking')"
            :disabled="busy"
            :overlay-style="{ maxWidth: 'min(340px, 94vw)' }"
            @confirm="discardPendingCanvas"
          >
            <Button data-testid="lf-cancel-pending" :disabled="busy">
              {{ $t('common.cancel') }}
            </Button>
          </Popconfirm>
          <Button
            v-else
            :disabled="writing || drafts.publishedConflict"
            @click="drawer.close()"
          >
            {{
              $t(
                mode === 'review' ||
                  (mode === 'batch' && batch.phase === 'results')
                  ? 'pipeline.back'
                  : 'common.cancel',
              )
            }}
          </Button>
          <Button
            v-if="mode === 'grant'"
            type="primary"
            :disabled="busy || !grantsReady"
            :loading="writing"
            data-testid="grant-submit"
            @click="saveGrant"
          >
            {{ $t('pipeline.save') }}
          </Button>
          <template v-if="mode === 'versions' && drafts.draft">
            <Button
              :disabled="
                busy ||
                !!drafts.pendingId ||
                drafts.canvasInteracting ||
                drafts.publishedConflict
              "
              @click="listDrafts(drafts.page)"
            >
              {{ versionText('back') }}
            </Button>
            <Button
              v-if="drafts.dirty"
              type="primary"
              :loading="writing"
              :disabled="draftLocked || drafts.saveLocked"
              @click="commitDraft('save')"
            >
              {{ versionText('save') }}
            </Button>
            <template v-else-if="drafts.draft.state !== 'PUBLISHED'">
              <Button
                v-if="drafts.draft.state === 'VALIDATED'"
                type="primary"
                :loading="writing"
                :disabled="draftLocked || drafts.blockCommit"
                @click="commitDraft('trial')"
              >
                {{ versionText('trial') }}
              </Button>
              <Button
                v-else-if="!drafts.canPublish"
                type="primary"
                :loading="writing"
                :disabled="draftLocked || drafts.blockCommit"
                @click="commitDraft('validate')"
              >
                {{
                  versionText(
                    drafts.draft.state === 'DRAFT' ? 'validate' : 'revalidate',
                  )
                }}
              </Button>
              <Popconfirm
                v-else
                :title="
                  $t('pipeline.versions.warning', {
                    name: drafts.draft.templateName,
                    revision: drafts.draft.revision,
                  })
                "
                :ok-text="versionText('confirm')"
                :cancel-text="$t('common.cancel')"
                :overlay-style="{ maxWidth: 'min(340px, 94vw)' }"
                @confirm="commitDraft('publish')"
              >
                <Button
                  type="primary"
                  :loading="writing"
                  :disabled="draftLocked || drafts.blockCommit"
                  data-testid="version-publish"
                >
                  {{ versionText('publish') }}
                </Button>
              </Popconfirm>
            </template>
          </template>
          <template v-if="mode === 'labels'">
            <Button
              v-if="labels.pending || listPending"
              type="primary"
              :disabled="busy"
              @click="rereadLabels"
            >
              {{ $t('pipeline.batch.reread') }}
            </Button>
            <Button
              v-else
              type="primary"
              :disabled="labelsLocked"
              :loading="writing"
              data-testid="labels-save"
              @click="saveLabels"
            >
              {{ $t('pipeline.labels.save') }}
            </Button>
          </template>
          <template v-if="mode === 'batch'">
            <Button
              v-if="batch.phase === 'select'"
              type="primary"
              data-testid="batch-preview"
              :disabled="busy || !batch.choices.length"
              @click="batch.previewAll"
            >
              {{ $t('pipeline.batch.preview') }}
            </Button>
            <template v-else>
              <Button
                v-if="batch.phase === 'preview'"
                :disabled="busy"
                @click="batch.back"
              >
                {{ $t('pipeline.batch.back') }}
              </Button>
              <Button
                v-if="
                  batch.phase === 'preview' ||
                  batch.ready.length ||
                  batch.starting
                "
                type="primary"
                data-testid="batch-start"
                :disabled="busy || batch.previewPending || !batch.ready.length"
                :loading="writing"
                @click="batch.start"
              >
                {{
                  batch.starting || batch.ready.length
                    ? $t('pipeline.batch.start', {
                        count: batch.starting || batch.ready.length,
                      })
                    : $t('pipeline.start')
                }}
              </Button>
            </template>
          </template>
          <template v-if="mode === 'start'">
            <Button
              :type="result ? 'default' : 'primary'"
              :disabled="busy || !channelOptions.length"
              @click="testFrame"
            >
              {{ $t(result ? 'pipeline.retryPreview' : 'pipeline.preview') }}
            </Button>
            <Button
              v-if="result"
              type="primary"
              :disabled="busy || !ready"
              :loading="writing"
              data-testid="start-submit"
              @click="start"
            >
              {{ $t('pipeline.start') }}
            </Button>
          </template>
        </div>
      </template>
    </Drawer>
  </Page>
</template>

<style scoped>
:global(.pipeline-header[data-slot='sheet-header']) {
  column-gap: 0.75rem;
  align-items: flex-start;
}

:global(.pipeline-header > div:first-child) {
  flex: 1 1 0;
  flex-direction: column;
  gap: 0.375rem;
  align-items: flex-start;
  min-width: 0;
}

:global(.pipeline-header [data-slot='sheet-description']) {
  margin: 0;
  line-height: 1.5;
}

.split,
.actions {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
  align-items: center;
  min-width: 0;
  overflow-wrap: anywhere;
}

.split {
  gap: 0.75rem 1.25rem;
  justify-content: space-between;
}

.item {
  padding-block: 1rem;
  border-top: 1px solid hsl(var(--border));
}

.item:first-of-type {
  margin-top: 0.75rem;
}

@media (min-width: 1024px) {
  /* Leave the last Stop button clear of the floating back-to-top control. */
  .organized-controls:last-of-type {
    padding-block-end: 2rem;
  }
}

.panel {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 1rem;
  overflow-wrap: anywhere;
}

.panel :deep(.ant-input-number),
.panel :deep(.ant-select) {
  width: 100%;
}

.panel :deep(.ant-alert-description .ant-tag),
.metadata :deep(.ant-tag) {
  max-width: 100%;
  margin-inline-end: 0;
  overflow-wrap: anywhere;
  white-space: normal;
}

h2,
h3 {
  margin: 0;
  font-size: 1rem;
  font-weight: 600;
  line-height: 1.5;
}

h3 {
  font-size: 0.9375rem;
}

label[for],
legend {
  display: block;
  margin-bottom: 0.375rem;
  font-weight: 500;
}

.hint,
time {
  margin: 0;
  font-size: 0.8125rem;
  line-height: 1.6;
  color: hsl(var(--muted-foreground));
}

time {
  font-variant-numeric: tabular-nums;
}
</style>
