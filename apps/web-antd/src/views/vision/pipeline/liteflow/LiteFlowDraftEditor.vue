<script setup lang="ts">
import type { TemplateDrafts } from '../use-template-drafts';

import { computed, nextTick, ref, watch } from 'vue';

import { ArrowLeft, LayoutGrid, RotateCw } from '@vben/icons';

import { Alert, Button, Input, InputNumber, Tag } from 'ant-design-vue';

import { $t } from '#/locales';

import LiteFlowCanvas from './LiteFlowCanvas.vue';

const props = defineProps<{
  drafts: TemplateDrafts;
  locked: boolean;
  writing: boolean;
}>();
const state = props.drafts;
const row = computed(() => state.draft);
const graph = computed(() => state.editor.document);
const versionText = (key: string) => $t(`pipeline.versions.${key}`);
const showProof = computed(
  () =>
    !state.dirty && !state.conflict && !state.pendingId && !state.needsReload,
);
const openButton = ref<InstanceType<typeof Button>>();
const graphRegion = ref<HTMLElement>();
const publishedNotice = ref<HTMLElement>();
watch(
  () => state.publishedConflict && !props.writing,
  (visible) => {
    if (visible) publishedNotice.value?.focus();
  },
  { flush: 'post' },
);
const name = computed({
  get: () => state.name,
  set: (value: string) => {
    state.name = value;
  },
});
function setThreshold(value: unknown) {
  state.threshold = typeof value === 'number' ? value : null;
}
async function open() {
  await state.openCanvas();
  await nextTick();
  graphRegion.value?.focus();
}
function close() {
  state.closeCanvas();
  void nextTick(() => openButton.value?.$el?.focus());
}
function restore() {
  const published = state.publishedConflict;
  state.restore();
  void nextTick(() => {
    if (published) graphRegion.value?.focus();
    else document.querySelector<HTMLElement>('#pipeline-name')?.focus();
  });
}
</script>

<template>
  <section v-if="row" class="editor">
    <div class="split">
      <div>
        <div class="actions">
          <h3 v-if="state.publishedConflict">
            {{ $t('liteflow.localCanvas') }}
          </h3>
          <h3 v-else>
            {{
              $t('pipeline.versions.identity', {
                mode: versionText(row.mode),
                revision: row.revision,
                version: row.version,
              })
            }}
          </h3>
          <Tag
            v-if="showProof"
            :color="row.state === 'TRIAL_FAILED' ? 'error' : 'blue'"
            role="status"
          >
            {{ versionText(row.state) }}
          </Tag>
        </div>
        <p class="hint">
          {{ versionText('origin') }} · {{ row.sourceReleaseId }}
        </p>
        <p class="hint">
          {{ $t('pipeline.versions.plugin', { version: row.pluginVersion }) }}
        </p>
      </div>
      <Tag v-if="row.state === 'PUBLISHED'">{{ $t('liteflow.readonly') }}</Tag>
      <Button
        v-else-if="!graph"
        ref="openButton"
        data-testid="lf-open"
        :disabled="locked || state.dirty"
        @click="open"
      >
        <span class="actions"><LayoutGrid :size="16" />{{ $t('liteflow.open') }}</span>
      </Button>
      <div v-else class="actions">
        <Button
          data-testid="lf-close"
          :disabled="
            locked ||
            state.dirty ||
            state.conflict ||
            state.needsReload ||
            state.canvasInteracting
          "
          @click="close"
        >
          <span class="actions"><ArrowLeft :size="16" />{{ $t('liteflow.back') }}</span>
        </Button>
        <Button
          data-testid="lf-reload"
          :disabled="
            locked || state.dirty || state.conflict || state.canvasInteracting
          "
          @click="open"
        >
          <span class="actions"><RotateCw :size="16" />{{ $t('liteflow.reload') }}</span>
        </Button>
      </div>
    </div>
    <Alert
      v-if="state.conflict"
      type="warning"
      show-icon
      :message="
        state.publishedConflict
          ? $t('liteflow.publishedConflict', {
              revision: row.revision,
              version: row.version,
            })
          : versionText('conflict')
      "
      data-testid="lf-conflict"
    >
      <template #description>
        <div
          v-if="state.publishedConflict"
          ref="publishedNotice"
          tabindex="-1"
          class="published-notice"
        >
          <div>{{ row.templateName }} · {{ row.publishedReleaseId }}</div>
          <p role="status">{{ $t('liteflow.unsaved') }}</p>
        </div>
        <div v-else>{{ row.templateName }} · {{ row.confidenceMin }}</div>
        <p v-if="graph && !state.publishedConflict">
          {{
            $t('liteflow.remote', {
              version: row.version,
              nodes: state.editor.baseline?.nodes.length,
              edges: state.editor.baseline?.edges.length,
            })
          }}
        </p>
        <p v-else-if="!graph" class="hint">{{ $t('liteflow.check') }}</p>
        <Button
          type="link"
          data-testid="lf-restore"
          :disabled="
            writing ||
            !!state.pendingId ||
            state.canvasInteracting ||
            (locked && !state.publishedConflict)
          "
          @click="restore"
        >
          {{
            state.publishedConflict
              ? $t('liteflow.discardAndView')
              : versionText('restore')
          }}
        </Button>
      </template>
    </Alert>
    <p v-if="state.needsReload" role="status" class="hint">
      {{ $t('liteflow.unverified') }}
    </p>
    <div>
      <label for="pipeline-name">{{ versionText('name') }}</label>
      <Input
        id="pipeline-name"
        v-model:value="name"
        :disabled="locked || state.needsReload"
        :status="state.invalid === 'name' ? 'error' : undefined"
        @blur="state.editor.finishInput()"
      />
      <p
        v-if="state.invalid === 'name'"
        class="mt-1 text-destructive"
        role="alert"
      >
        {{ versionText('invalidName') }}
      </p>
    </div>
    <div v-if="graph" ref="graphRegion" tabindex="-1" class="graph-region">
      <LiteFlowCanvas
        :document="graph"
        :validation-attempt="state.validationAttempt"
        :editor="row.state === 'PUBLISHED' ? undefined : state.editor"
        :locked="locked || state.needsReload"
        :plugin-version="row.pluginVersion"
      />
    </div>
    <div v-else>
      <label for="pipeline-threshold">{{ versionText('threshold') }}</label>
      <InputNumber
        id="pipeline-threshold"
        :value="state.threshold ?? undefined"
        :step="0.01"
        :disabled="locked || state.needsReload"
        :status="state.invalid === 'threshold' ? 'error' : undefined"
        @change="setThreshold"
      />
      <p
        :class="
          state.invalid === 'threshold' ? 'mt-1 text-destructive' : 'hint'
        "
        :role="state.invalid === 'threshold' ? 'alert' : undefined"
      >
        {{ versionText('thresholdHint') }}
      </p>
    </div>
    <div
      v-if="state.dirty && !state.pendingId && !state.publishedConflict"
      class="split"
    >
      <p role="status">
        {{ versionText('dirty') }} {{ $t('liteflow.discardHint') }}
      </p>
      <Button
        v-if="!state.conflict"
        data-testid="lf-discard"
        :disabled="locked || state.canvasInteracting"
        @click="restore"
      >
        {{ $t('liteflow.discard') }}
      </Button>
    </div>
    <template v-else-if="showProof">
      <p v-if="graph ? !state.editor.complete : state.incomplete" class="hint">
        {{ $t('liteflow.repair') }}
      </p>
      <p v-else class="hint">{{ versionText('trialHint') }}</p>
      <p v-if="writing && state.activeAction === 'trial'" role="status">
        {{ versionText('trialBusy') }}
      </p>
      <template v-if="row.trial">
        <div>
          <h3>{{ versionText('events') }}</h3>
          <div
            v-for="(sample, index) in row.trial.samples"
            :key="index"
            class="split item"
            data-testid="trial-sample"
          >
            <div>{{ index + 1 }} · {{ versionText(sample.sample) }}</div>
            <strong>{{
              $t(sample.hasPerson ? 'pipeline.present' : 'pipeline.absent')
            }}</strong>
            <span>{{
              $t('pipeline.confidence', {
                value: Math.round(sample.confidence * 100),
              })
            }}</span>
          </div>
          <strong>{{
            row.trial.events.map((event) => versionText(event)).join(' → ') ||
            $t('pipeline.noChanges')
          }}</strong>
        </div>
        <details class="digests">
          <summary>{{ versionText('proof') }}</summary>
          <dl class="mt-3 grid gap-2">
            <div v-for="(sample, index) in row.trial.samples" :key="index">
              <dt>{{ index + 1 }} · {{ versionText(sample.sample) }}</dt>
              <dd>{{ sample.sha256 }}</dd>
            </div>
            <div>
              <dt>{{ versionText('model') }}</dt>
              <dd>{{ row.trial.modelSha256 }}</dd>
            </div>
            <div>
              <dt>{{ versionText('graph') }}</dt>
              <dd>{{ row.trial.graphSha256 }}</dd>
            </div>
          </dl>
        </details>
      </template>
    </template>
  </section>
</template>
<style scoped>
.editor {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 1rem;
  overflow-wrap: anywhere;
}

.split,
.actions {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
  align-items: center;
  min-width: 0;
}

.split {
  gap: 0.75rem 1.25rem;
  justify-content: space-between;
}

.item {
  padding-block: 1rem;
  border-top: 1px solid hsl(var(--border));
}

.digests summary {
  cursor: pointer;
}

.digests dd {
  margin: 0;
  font-family: monospace;
  font-size: 0.8125rem;
  overflow-wrap: anywhere;
}

h3 {
  margin: 0;
  font-size: 0.9375rem;
  font-weight: 600;
  line-height: 1.5;
}

label {
  display: block;
  margin-bottom: 0.375rem;
  font-weight: 500;
}

.hint {
  margin: 0;
  font-size: 0.8125rem;
  line-height: 1.6;
  color: hsl(var(--muted-foreground));
}

.graph-region {
  min-width: 0;
  scroll-margin-block: 1rem;
}

.published-notice {
  overflow-wrap: anywhere;
}

.published-notice:focus-visible,
.graph-region:focus-visible {
  outline: 2px solid hsl(var(--primary));
  outline-offset: 2px;
}
</style>
