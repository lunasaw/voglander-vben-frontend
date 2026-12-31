<script setup lang="ts">
import type { BatchRow, TaskBatch } from './use-task-batch';

import type { Template } from '#/api/vision/pipeline';

import { ref, watch } from 'vue';

import { Alert, Button, Checkbox, Empty, Input, Tag } from 'ant-design-vue';

import { $t } from '#/locales';
import { formatDateTime } from '#/views/image/shared/image-presentation';

import TaskLabelFields from './TaskLabelFields.vue';

const props = defineProps<{
  batch: TaskBatch;
  busy: boolean;
  template: Template;
}>();

// The primary action is replaced at each step. Keep keyboard focus in the
// drawer and bring the new content into view on a narrow screen.
watch(
  () => props.batch.phase,
  (phase) => {
    if (phase === 'results') return;
    document
      .querySelector<HTMLElement>(
        phase === 'select'
          ? '#pipeline-batch-search'
          : '#pipeline-batch-summary',
      )
      ?.focus();
  },
  { flush: 'post' },
);

// A failed refresh can be above the row being retried. Focus only once per
// alert and move the drawer body, never the page underneath it.
const refreshButton = ref<InstanceType<typeof Button>>();
let focused = false;
watch(
  [refreshButton, () => props.busy],
  ([control, busy]) => {
    if (!control) {
      focused = false;
      return;
    }
    if (busy || focused) return;
    const button: HTMLButtonElement = control.$el;
    const alert = button.closest('[role="alert"]');
    const body = alert?.closest<HTMLElement>('.overflow-y-auto');
    if (!body || !alert) return;
    focused = true;
    button.focus({ preventScroll: true });
    const box = alert.getBoundingClientRect();
    const bounds = body.getBoundingClientRect();
    if (box.top < bounds.top || box.bottom > bounds.bottom)
      body.scrollTop += box.top - bounds.top - (bounds.height - box.height) / 2;
  },
  { flush: 'post' },
);

const retries = {
  labelFailed: 'retryLabels',
  previewFailed: 'retryPreview',
  readFailed: 'reread',
  unconfirmed: 'retryStart',
};

function action(row: BatchRow) {
  const { stage } = row;
  return stage in retries ? retries[stage as keyof typeof retries] : undefined;
}

function stateColor(row: BatchRow) {
  if (action(row) || row.stage === 'readOnly' || row.stage === 'rejected')
    return 'warning';
  if (['created', 'ready', 'saved'].includes(row.stage)) return 'success';
  if (row.stage === 'kept') return 'default';
  return 'processing';
}
</script>

<template>
  <div class="batch grid min-w-0 gap-4">
    <div class="space-y-1">
      <h3 class="font-semibold">{{ template.templateName }}</h3>
      <p class="text-muted-foreground text-sm">{{ template.releaseId }}</p>
      <p class="text-muted-foreground text-sm">
        {{ $t('pipeline.interval', { seconds: template.intervalSeconds }) }}
      </p>
    </div>
    <template v-if="batch.phase === 'select'">
      <div>
        <div class="mb-1.5 flex flex-wrap items-center justify-between gap-1">
          <label for="pipeline-batch-search" class="font-medium">{{
            $t('pipeline.batch.search')
          }}</label>
          <span role="status" class="text-muted-foreground text-sm">
            {{ $t('pipeline.batch.selected', { count: batch.selected.size }) }}
          </span>
        </div>
        <Input
          id="pipeline-batch-search"
          :value="batch.search"
          :disabled="busy"
          allow-clear
          :placeholder="$t('pipeline.batch.searchHint')"
          @update:value="batch.setSearch"
        />
        <p
          v-if="batch.hidden"
          role="status"
          class="text-muted-foreground mt-1 text-sm"
        >
          {{ $t('pipeline.batch.hidden', { count: batch.hidden }) }}
        </p>
        <p v-if="batch.error" role="alert" class="text-destructive mt-1">
          {{ batch.error }}
        </p>
        <div
          v-if="batch.visible.length"
          role="group"
          :aria-label="$t('pipeline.channel')"
          class="pick-list mt-2"
        >
          <div
            v-for="channel in batch.visible"
            :key="channel.key"
            class="option"
            data-testid="batch-channel"
            :data-device-id="channel.deviceId"
            :data-channel-id="channel.channelId"
          >
            <Checkbox
              class="choice"
              :checked="batch.selected.has(channel.key)"
              :disabled="busy || !channel.online"
              @change="batch.choose(channel.key, !!$event.target.checked)"
            >
              <span class="font-medium">
                {{ channel.deviceName || channel.deviceId }} /
                {{ channel.channelName || channel.channelId }}
              </span>
              <Tag v-if="!channel.online" class="ms-2">
                {{ $t('pipeline.offline') }}
              </Tag>
              <span
                class="text-muted-foreground mt-0.5 block text-xs leading-relaxed"
              >
                {{ channel.deviceId }} / {{ channel.channelId }}
              </span>
            </Checkbox>
          </div>
        </div>
        <Empty
          v-else-if="!busy && batch.choices.length"
          :description="$t('pipeline.batch.noMatch')"
        />
        <p v-else-if="!busy && batch.loaded" class="text-muted-foreground mt-2">
          {{ $t('pipeline.noChannels') }}
        </p>
      </div>
      <section class="border-t pt-4">
        <h3 class="font-semibold">{{ $t('pipeline.batch.optional') }}</h3>
        <p class="text-muted-foreground mb-4 mt-1 text-sm leading-relaxed">
          {{ $t('pipeline.batch.applyHint') }}
        </p>
        <TaskLabelFields :fields="batch.fields" :locked="busy" />
      </section>
    </template>

    <template v-else>
      <Alert
        v-if="batch.listFailed"
        role="alert"
        type="warning"
        show-icon
        :message="$t('pipeline.batch.listFailed')"
      >
        <template #action>
          <Button
            ref="refreshButton"
            size="small"
            :disabled="busy"
            @click="batch.retryList"
          >
            {{ $t('pipeline.updateTasks') }}
          </Button>
        </template>
      </Alert>
      <div
        id="pipeline-batch-summary"
        tabindex="-1"
        class="grid gap-1"
        role="status"
      >
        <h3 class="font-semibold">
          {{
            $t(
              batch.phase === 'preview'
                ? 'pipeline.batch.review'
                : 'pipeline.batch.results',
              {
                count:
                  batch.phase === 'preview'
                    ? batch.ready.length
                    : batch.created,
                total: batch.rows.length,
              },
            )
          }}
        </h3>
        <p
          v-if="batch.fields.group || batch.fields.tags.length"
          class="text-muted-foreground text-sm"
        >
          {{ $t('pipeline.labels.title') }} ·
          {{ batch.fields.group || $t('pipeline.labels.ungrouped') }}
          <Tag v-for="tag in batch.fields.tags" :key="tag">{{ tag }}</Tag>
        </p>
        <p
          v-if="
            !busy &&
            !batch.previewPending &&
            batch.ready.length &&
            batch.ready.length !== batch.rows.length
          "
          class="text-muted-foreground text-sm"
        >
          {{ $t('pipeline.batch.partial') }}
        </p>
      </div>
      <article
        v-for="row in batch.rows"
        :key="row.channel.key"
        data-testid="batch-row"
        :data-device-id="row.source.deviceId"
        :data-channel-id="row.source.channelId"
        :data-release-id="row.source.releaseId"
        class="result"
      >
        <div
          class="col-span-full flex flex-wrap items-center justify-between gap-2"
        >
          <h4 class="font-semibold">
            {{ row.channel.deviceName || row.source.deviceId }} /
            {{ row.channel.channelName || row.source.channelId }}
          </h4>
          <Tag :color="stateColor(row)" role="status">
            {{ $t(`pipeline.batch.state.${row.stage}`) }}
          </Tag>
        </div>
        <img
          v-if="row.frame"
          class="preview"
          :src="`data:image/jpeg;base64,${row.frame.imageBase64}`"
          :alt="
            $t('pipeline.batch.image', {
              name: row.channel.channelName || row.source.channelId,
            })
          "
          @load="batch.decoded(row, true)"
          @error="batch.decoded(row, false)"
        />
        <div
          class="grid min-w-0 content-center gap-1.5"
          :class="{ 'col-span-full': !row.frame }"
        >
          <p class="text-muted-foreground text-xs">
            {{ row.source.deviceId }} / {{ row.source.channelId }}
          </p>
          <template v-if="row.frame && row.stage !== 'decoding'">
            <div class="flex flex-wrap gap-x-3 gap-y-1">
              <strong>{{
                $t(row.frame.hasPerson ? 'pipeline.present' : 'pipeline.absent')
              }}</strong>
              <span v-if="row.frame.confidence != null">
                {{
                  $t('pipeline.confidence', {
                    value: Math.round(row.frame.confidence * 100),
                  })
                }}
              </span>
            </div>
            <p class="text-muted-foreground text-sm">
              <time>{{ formatDateTime(row.frame.observedTime) }}</time> ·
              {{ $t('pipeline.elapsed', { ms: row.frame.elapsedMs }) }}
            </p>
          </template>
          <p v-if="row.taskId" class="text-sm">
            <strong v-if="row.status">
              {{ $t(`pipeline.status.${row.status}`) }} ·
            </strong>
            {{ row.taskId }}
          </p>
          <div v-if="action(row)">
            <Button
              :disabled="
                busy || (row.stage === 'unconfirmed' && batch.previewPending)
              "
              @click="batch.retry(row)"
            >
              {{ $t(`pipeline.batch.${action(row)}`) }}
            </Button>
          </div>
        </div>
      </article>
    </template>
  </div>
</template>

<style scoped>
.batch :deep(.ant-tag) {
  max-width: 100%;
  overflow-wrap: anywhere;
  white-space: normal;
}

.pick-list {
  max-height: min(31vh, 18rem);
  overflow: auto;
  overscroll-behavior: contain;
  border: 1px solid hsl(var(--border));
  border-radius: var(--radius);
}

.pick-list .choice {
  display: flex;
  align-items: center;
  width: 100%;
  min-height: 3.5rem;
  padding: 0.625rem 0.75rem;
  margin: 0;
  overflow-wrap: anywhere;
}

.option + .option {
  border-top: 1px solid hsl(var(--border));
}

.choice:focus-within {
  outline: 2px solid hsl(var(--primary));
  outline-offset: -2px;
}

.choice:has(input:checked) {
  background: hsl(var(--primary) / 7%);
}

.result {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 0.75rem;
  align-items: start;
  padding-top: 1rem;
  overflow-wrap: anywhere;
  border-top: 1px solid hsl(var(--border));
}

.preview {
  width: 100%;
  max-height: 12rem;
  aspect-ratio: 16 / 10;
  object-fit: contain;
  background: hsl(var(--muted));
  border-radius: var(--radius);
}

@media (min-width: 640px) {
  .result {
    grid-template-columns: minmax(0, 2fr) minmax(0, 3fr);
    column-gap: 1rem;
  }
}
</style>
