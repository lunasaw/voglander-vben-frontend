<script setup lang="ts">
import type { VisionTaskCreatePayload } from './vision-task-create';

import { computed, nextTick, ref } from 'vue';

import { useVbenDrawer } from '@vben/common-ui';

import { Alert, Button, Input, InputNumber, Select } from 'ant-design-vue';

import { $t } from '#/locales';

import { missionModes } from './mission-state';
import {
  createDefaultVisionTaskDraft,
  createVisionTaskRequest,
} from './vision-task-create';

const props = defineProps<{
  busy: boolean;
  channels: { label: string; value: string }[];
  create: (data: VisionTaskCreatePayload) => Promise<boolean>;
}>();
const emit = defineEmits<{ closed: []; fixture: []; refreshChannels: [] }>();
const draft = ref(createDefaultVisionTaskDraft());
const submitting = ref(false);
const issue = ref(false);
const invalid = ref<'begin' | 'end'>();
const dateBegin = ref<{ focus?: () => void }>();
const dateEnd = ref<{ focus?: () => void }>();
const templates = ref<HTMLElement>();
const detectors = computed(() => [
  { label: $t('vision.create.syntheticFace'), value: 'SYNTHETIC_FACE' },
  { label: $t('vision.create.person'), value: 'PERSON' },
]);
const actors = computed(() => [
  { label: $t('vision.create.amber'), value: 'amber' },
  { label: $t('vision.create.navy'), value: 'navy' },
]);
let acceptingClose = false;

const [Drawer, drawerApi] = useVbenDrawer({
  closeIconPlacement: 'right',
  openAutoFocus: false,
  onBeforeClose() {
    return !submitting.value || acceptingClose;
  },
  onClosed: () => emit('closed'),
  onConfirm: submit,
  onOpenChange(open) {
    if (!open) return;
    draft.value = createDefaultVisionTaskDraft();
    issue.value = false;
    invalid.value = undefined;
  },
  onOpened() {
    templates.value
      ?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')
      ?.focus();
  },
});

function open() {
  drawerApi.open();
}
defineExpose({ open });

async function submit() {
  if (props.busy || submitting.value) return;
  issue.value = false;
  const request = createVisionTaskRequest(draft.value);
  if ('invalid' in request) {
    invalid.value = request.invalid;
    await nextTick();
    (request.invalid === 'begin' ? dateBegin.value : dateEnd.value)?.focus?.();
    return;
  }
  invalid.value = undefined;
  submitting.value = true;
  drawerApi.lock();
  try {
    if (await props.create(request.data)) {
      acceptingClose = true;
      await drawerApi.close();
    } else {
      issue.value = true;
    }
  } finally {
    acceptingClose = false;
    submitting.value = false;
    drawerApi.unlock();
  }
}
</script>

<template>
  <Drawer
    :title="$t('vision.create.title')"
    :description="$t('vision.create.description')"
    :confirm-text="$t('vision.create.submit')"
    :cancel-text="$t('common.cancel')"
    :close-on-click-modal="!submitting"
    :close-on-press-escape="!submitting"
    class="w-full max-w-[640px]"
    header-class="vision-create-drawer-header"
  >
    <form
      class="vision-create mx-1 my-3 sm:mx-3"
      :inert="submitting"
      @submit.prevent="submit"
    >
      <section
        class="vision-create-section"
        aria-labelledby="vision-create-template"
      >
        <h3 id="vision-create-template">{{ $t('vision.create.template') }}</h3>
        <div ref="templates" class="vision-create-templates">
          <button
            v-for="mode in missionModes"
            :key="mode.value"
            :aria-pressed="draft.template === mode.value"
            type="button"
            @click="
              draft.template = mode.value;
              invalid = undefined;
            "
          >
            <strong>{{ $t(`vision.create.modes.${mode.value}.label`) }}</strong>
            <small>{{ $t(`vision.create.modes.${mode.value}.note`) }}</small>
          </button>
        </div>
      </section>

      <section
        class="vision-create-section"
        aria-labelledby="vision-create-input"
      >
        <h3 id="vision-create-input">{{ $t('vision.create.input') }}</h3>
        <div class="vision-create-fields">
          <div>
            <label for="vision-create-detector">{{
              $t('vision.create.detector')
            }}</label>
            <Select
              id="vision-create-detector"
              v-model:value="draft.detector"
              :options="detectors"
            />
          </div>
          <div v-if="draft.detector === 'SYNTHETIC_FACE'">
            <label for="vision-create-subject">{{
              $t('vision.create.subject')
            }}</label>
            <Select
              id="vision-create-subject"
              v-model:value="draft.subject"
              :options="actors"
            />
          </div>
          <div class="vision-create-wide">
            <label for="vision-create-channels">{{
              $t('vision.create.channels')
            }}</label>
            <Select
              id="vision-create-channels"
              v-model:value="draft.channelIds"
              :max-tag-count="2"
              :options="channels"
              :placeholder="$t('vision.create.defaultChannels')"
              mode="multiple"
              @dropdown-visible-change="
                (opened) => {
                  if (opened) emit('refreshChannels');
                }
              "
            />
          </div>
        </div>
        <p v-if="draft.detector === 'PERSON'" class="vision-create-hint">
          {{ $t('vision.create.personHint') }}
        </p>
      </section>

      <section
        v-if="draft.template !== 'SINGLE_LIVE'"
        class="vision-create-section"
        aria-labelledby="vision-create-time"
      >
        <h3 id="vision-create-time">{{ $t('vision.create.timing') }}</h3>
        <div class="vision-create-fields">
          <template v-if="draft.template === 'CONTINUOUS_LIVE'">
            <div>
              <label for="vision-create-interval">{{
                $t('vision.create.interval')
              }}</label>
              <InputNumber
                id="vision-create-interval"
                :value="draft.seconds ?? undefined"
                @update:value="
                  draft.seconds = $event == null ? null : Number($event)
                "
                :min="5"
                :max="300"
              />
            </div>
            <div>
              <label for="vision-create-duration">{{
                $t('vision.create.duration')
              }}</label>
              <InputNumber
                id="vision-create-duration"
                :value="draft.duration ?? undefined"
                @update:value="
                  draft.duration = $event == null ? null : Number($event)
                "
                :min="5"
                :max="28_800"
              />
            </div>
          </template>
          <template v-else>
            <div>
              <label for="vision-create-begin">{{
                $t('vision.create.begin')
              }}</label>
              <Input
                id="vision-create-begin"
                ref="dateBegin"
                v-model:value="draft.begin"
                :aria-label="$t('vision.create.begin')"
                :aria-invalid="invalid === 'begin'"
                :aria-describedby="
                  invalid === 'begin' ? 'vision-create-date-error' : undefined
                "
                :status="invalid === 'begin' ? 'error' : undefined"
                type="datetime-local"
                @input="invalid = undefined"
              />
            </div>
            <div>
              <label for="vision-create-end">{{
                $t('vision.create.end')
              }}</label>
              <Input
                id="vision-create-end"
                ref="dateEnd"
                v-model:value="draft.end"
                :aria-label="$t('vision.create.end')"
                :aria-invalid="invalid === 'end'"
                :aria-describedby="
                  invalid === 'end' ? 'vision-create-date-error' : undefined
                "
                :status="invalid === 'end' ? 'error' : undefined"
                type="datetime-local"
                @input="invalid = undefined"
              />
            </div>
          </template>
        </div>
        <p
          v-if="invalid"
          id="vision-create-date-error"
          class="vision-create-error"
          role="alert"
        >
          {{ $t('vision.create.invalidArchive') }}
        </p>
      </section>

      <details class="vision-create-section">
        <summary>{{ $t('vision.create.fixtureSection') }}</summary>
        <div class="vision-create-prep">
          <p class="vision-create-hint">
            {{ $t('vision.create.fixtureHint') }}
          </p>
          <Button :disabled="busy" size="small" @click="emit('fixture')">
            {{ $t('vision.create.startFixture') }}
          </Button>
        </div>
      </details>
      <Alert
        v-if="issue"
        type="warning"
        show-icon
        :message="$t('vision.create.failure')"
      />
      <button
        type="submit"
        class="hidden"
        tabindex="-1"
        aria-hidden="true"
      ></button>
    </form>
  </Drawer>
</template>

<style scoped>
:global(.vision-create-drawer-header[data-slot='sheet-header']) {
  align-items: flex-start;
  column-gap: 0.75rem;
}
:global(.vision-create-drawer-header > div:first-child) {
  align-items: flex-start;
  flex: 1 1 0;
  flex-direction: column;
  gap: 0.375rem;
  min-width: 0;
}
:global(.vision-create-drawer-header [data-slot='sheet-title']) {
  font-size: 1.125rem;
  line-height: 1.4;
}
:global(.vision-create-drawer-header [data-slot='sheet-description']) {
  line-height: 1.5;
  margin: 0;
}
.vision-create,
.vision-create-section,
.vision-create-prep {
  display: grid;
  gap: 0.75rem;
}
.vision-create-section {
  min-width: 0;
  padding: 0.75rem 0.875rem;
  border: 1px solid hsl(var(--border));
  border-radius: var(--radius);
}
.vision-create-section h3,
.vision-create-section summary {
  margin: 0;
  font-size: 0.875rem;
  font-weight: 600;
}
.vision-create-section summary {
  cursor: pointer;
}
.vision-create-prep {
  margin-top: 0.65rem;
  justify-items: start;
}
.vision-create-templates,
.vision-create-fields {
  display: grid;
  gap: 0.6rem;
  min-width: 0;
}
.vision-create-fields {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}
.vision-create-fields label {
  display: block;
  margin-bottom: 0.25rem;
  font-size: 0.8rem;
  font-weight: 500;
}
.vision-create-fields :deep(.ant-select),
.vision-create-fields :deep(.ant-input-number) {
  width: 100%;
}
.vision-create-wide {
  grid-column: 1 / -1;
}
.vision-create-templates button {
  display: grid;
  gap: 0.2rem;
  min-width: 0;
  padding: 0.5rem 0.6rem;
  text-align: left;
  border: 1px solid hsl(var(--border));
  border-radius: calc(var(--radius) - 2px);
  background: hsl(var(--card));
}
.vision-create-templates button[aria-pressed='true'] {
  border-color: hsl(var(--primary));
  background: hsl(var(--accent));
}
.vision-create-templates button:focus-visible,
.vision-create-section summary:focus-visible {
  outline: 2px solid hsl(var(--ring));
  outline-offset: 2px;
}
.vision-create-templates small,
.vision-create-hint {
  color: hsl(var(--muted-foreground));
  font-size: 0.75rem;
}
.vision-create-error {
  color: hsl(var(--destructive));
  font-size: 0.8rem;
}
@media (max-width: 560px) {
  .vision-create-fields {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
