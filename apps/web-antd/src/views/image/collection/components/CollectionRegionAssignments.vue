<script lang="ts" setup>
import type { ImageApi } from '#/api/image';

import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  watchPostEffect,
} from 'vue';

import { Alert, Button, Card, Input, Modal, Tag } from 'ant-design-vue';

import {
  getImageCollectionRegionAssignments,
  updateImageCollectionRegionAssignments,
} from '#/api/image';
import { $t } from '#/locales';

import { collectionRegionErrorStatus } from '../data';
import CollectionRegionPicker from './CollectionRegionPicker.vue';

interface DraftErrors {
  channel?: string;
  device?: string;
  region?: string;
  summary?: string;
}

const saved = ref<ImageApi.CollectionRegionAssignments>();
const rows = ref<ImageApi.CollectionRegionBinding[]>([]);
const current = ref<ImageApi.CollectionRegionBinding>();
const editing = ref<number>();
const loading = ref(false);
const saving = ref(false);
const problem = ref('');
const success = ref('');
const attempted = ref(false);
const device = ref<Pick<HTMLElement, 'focus'>>();
const channel = ref<Pick<HTMLElement, 'focus'>>();
const addButton = ref<Pick<HTMLElement, 'focus'>>();
const regionControl = ref<HTMLElement>();
let editTrigger: HTMLElement | null = null;
let request: AbortController | undefined;
let disposed = false;

const dirty = computed(
  () =>
    !!saved.value &&
    JSON.stringify(rows.value) !== JSON.stringify(saved.value.bindings),
);
const draft = computed(() => {
  const row = current.value;
  if (!row) return undefined;
  return {
    channelId: row.channelId.trim(),
    deviceId: row.deviceId.trim(),
    regionCode: row.regionCode,
  };
});
const errors = computed<DraftErrors>(() => {
  const row = draft.value;
  if (!attempted.value || !row) return {};
  const missing: DraftErrors = {};
  if (!row.deviceId) missing.device = $t('image.regionBindings.requireDevice');
  if (!row.channelId)
    missing.channel = $t('image.regionBindings.requireChannel');
  if (!/^\d{6}$/.test(row.regionCode)) {
    missing.region = $t('image.regionBindings.requireRegion');
  }
  if (missing.device || missing.channel || missing.region) {
    return { ...missing, summary: $t('image.regionBindings.incomplete') };
  }
  if (
    rows.value.some(
      (item, index) =>
        index !== editing.value &&
        item.deviceId === row.deviceId &&
        item.channelId === row.channelId,
    )
  ) {
    return { channel: $t('image.regionBindings.duplicate') };
  }
  return {};
});

function regionButton() {
  return regionControl.value?.querySelector<HTMLButtonElement>(
    'button[aria-expanded]',
  );
}

// Associate the message with this picker's focusable trigger, not the surrounding layout.
watchPostEffect(() => {
  const button = regionButton();
  if (!button) return;
  if (errors.value.region) {
    button.setAttribute('aria-invalid', 'true');
    button.setAttribute('aria-describedby', 'collection-binding-region-error');
  } else {
    button.removeAttribute('aria-invalid');
    button.removeAttribute('aria-describedby');
  }
});

function errorNotice(
  status: ReturnType<typeof collectionRegionErrorStatus>,
  operation: 'read' | 'save',
) {
  if (status === 403) return $t('image.regionBindings.denied');
  if (status === 409) return $t('image.regionBindings.conflict');
  return operation === 'save'
    ? $t('image.regionBindings.saveError')
    : $t('image.regionBindings.readError');
}

function resetEditor() {
  current.value = undefined;
  editing.value = undefined;
  attempted.value = false;
  editTrigger = null;
}

function apply(config: ImageApi.CollectionRegionAssignments) {
  saved.value = config;
  rows.value = config.bindings.map((entry) => ({ ...entry }));
  resetEditor();
}

async function load() {
  if (saving.value) return;
  request?.abort();
  const active = new AbortController();
  request = active;
  loading.value = true;
  success.value = '';
  problem.value = '';
  try {
    const config = await getImageCollectionRegionAssignments(active.signal);
    if (request === active && !disposed) apply(config);
  } catch (error) {
    if (request !== active || active.signal.aborted) return;
    const status = collectionRegionErrorStatus(error);
    if (status === 403) {
      saved.value = undefined;
      rows.value = [];
      resetEditor();
    }
    problem.value = errorNotice(status, 'read');
  } finally {
    if (request === active) loading.value = false;
  }
}

function reload() {
  if (!dirty.value && !current.value) void load();
  else
    Modal.confirm({
      title: $t('image.regionBindings.confirmReload'),
      onOk: load,
    });
}

function edit(event: MouseEvent, index?: number) {
  editTrigger = event.currentTarget as HTMLElement;
  editing.value = index;
  attempted.value = false;
  const row = index === undefined ? undefined : rows.value[index];
  current.value = row
    ? { ...row, regionCode: '' }
    : { channelId: '', deviceId: '', regionCode: '' };
  problem.value = '';
  success.value = '';
  void nextTick(() => device.value?.focus());
}

function closeEditor() {
  const trigger = editTrigger;
  resetEditor();
  problem.value = '';
  void nextTick(() => {
    if (trigger?.isConnected) trigger.focus();
    else addButton.value?.focus();
  });
}

function choose(region?: ImageApi.CollectionRegionSelection) {
  const row = current.value;
  if (!row) return;
  if (
    region &&
    (!region.catalogIdentity ||
      region.catalogIdentity !== saved.value?.catalogIdentity ||
      region.regionVersion !== saved.value?.regionVersion)
  ) {
    current.value = { ...row, regionCode: '' };
    problem.value = $t('image.regionBindings.catalogChanged');
    return;
  }
  problem.value = '';
  current.value = { ...row, regionCode: region?.regionCode ?? '' };
  void nextTick(() => regionButton()?.focus());
}

async function stage() {
  const next = draft.value;
  if (!next) return;
  attempted.value = true;
  if (errors.value.device || errors.value.channel || errors.value.region) {
    await nextTick();
    if (errors.value.device) device.value?.focus();
    else if (errors.value.channel) channel.value?.focus();
    else regionButton()?.focus();
    return;
  }
  const index = editing.value;
  rows.value =
    index === undefined
      ? [...rows.value, next]
      : rows.value.map((item, i) => (i === index ? next : item));
  closeEditor();
}

function discard(index: number) {
  rows.value = rows.value.filter((_, i) => i !== index);
  resetEditor();
  success.value = '';
}

async function save() {
  if (
    saving.value ||
    loading.value ||
    !saved.value ||
    !dirty.value ||
    current.value
  )
    return;
  const catalogIdentity = saved.value.catalogIdentity;
  if (rows.value.length > 0 && !catalogIdentity?.trim()) {
    problem.value = $t('image.regionBindings.noCatalog');
    return;
  }
  saving.value = true;
  problem.value = '';
  success.value = '';
  try {
    const config = await updateImageCollectionRegionAssignments({
      bindings: rows.value,
      catalogIdentity,
      regionVersion: saved.value.regionVersion,
      revision: saved.value.revision,
    });
    if (!disposed) {
      apply(config);
      success.value = $t('image.regionBindings.saved');
    }
  } catch (error) {
    if (!disposed)
      problem.value = errorNotice(collectionRegionErrorStatus(error), 'save');
  } finally {
    if (!disposed) saving.value = false;
  }
}

function confirmSave() {
  if (rows.value.length > 0)
    Modal.confirm({
      title: $t('image.regionBindings.confirmSave'),
      content:
        saved.value?.catalogIdentity ??
        $t('image.regionBindings.refreshCatalog'),
      onOk: save,
    });
  else
    Modal.confirm({
      title: $t('image.regionBindings.confirmClear'),
      content: $t('image.regionBindings.clearImpact'),
      okType: 'danger',
      onOk: save,
    });
}

onMounted(load);
onBeforeUnmount(() => {
  disposed = true;
  request?.abort();
});
</script>

<template>
  <Card class="binding-panel" :loading="loading">
    <template #title>
      <h3 class="text-sm font-semibold">
        {{ $t('image.regionBindings.title') }}
      </h3>
    </template>
    <div class="bindings">
      <p class="text-muted-foreground text-sm">
        {{ $t('image.regionBindings.description') }}
      </p>
      <Alert
        v-if="problem || errors.summary"
        type="error"
        show-icon
        :message="problem || errors.summary"
      />
      <Alert v-if="success" type="success" show-icon :message="success" />
      <div class="flex flex-wrap items-center gap-2">
        <Tag v-if="saved">
          {{ $t('image.regionBindings.version', [saved.regionVersion]) }}
        </Tag>
        <Tag v-if="saved?.source === 'LEGACY'">
          {{ $t('image.regionBindings.legacy') }}
        </Tag>
        <Button :disabled="saving || loading" @click="reload">
          {{ $t('image.regionBindings.reload') }}
        </Button>
        <Button
          v-if="saved"
          ref="addButton"
          :disabled="saving || !!current"
          @click="edit($event)"
        >
          {{ $t('image.regionBindings.add') }}
        </Button>
      </div>
      <div
        v-if="rows.length"
        class="overflow-x-auto"
        tabindex="0"
        role="region"
        :aria-label="$t('image.regionBindings.title')"
      >
        <table class="w-full text-left text-sm">
          <thead>
            <tr>
              <th scope="col">{{ $t('image.regionBindings.device') }}</th>
              <th scope="col">{{ $t('image.regionBindings.channel') }}</th>
              <th scope="col">{{ $t('image.regionBindings.region') }}</th>
              <th scope="col">{{ $t('image.regionBindings.actions') }}</th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="(row, index) in rows"
              :key="JSON.stringify([row.deviceId, row.channelId])"
            >
              <td class="py-2">{{ row.deviceId }}</td>
              <td>{{ row.channelId }}</td>
              <td>{{ row.regionCode }}</td>
              <td>
                <Button
                  size="small"
                  type="link"
                  :disabled="saving || !!current"
                  @click="edit($event, index)"
                >
                  {{ $t('image.regionBindings.edit') }}
                </Button>
                <Button
                  size="small"
                  type="link"
                  danger
                  :disabled="saving || !!current"
                  @click="discard(index)"
                >
                  {{ $t('image.regionBindings.remove') }}
                </Button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <small v-else-if="saved">{{ $t('image.regionBindings.empty') }}</small>
      <div v-if="current" class="grid grid-cols-1 gap-3 rounded border p-3">
        <div>
          <label for="collection-binding-device">
            {{ $t('image.regionBindings.existingDevice') }}
          </label>
          <Input
            id="collection-binding-device"
            ref="device"
            v-model:value="current.deviceId"
            :maxlength="160"
            :aria-invalid="!!errors.device"
            :aria-describedby="
              errors.device ? 'collection-binding-device-error' : undefined
            "
            :status="errors.device ? 'error' : undefined"
          />
          <small
            v-if="errors.device"
            id="collection-binding-device-error"
            class="text-destructive mt-1 block text-xs"
          >
            {{ errors.device }}
          </small>
        </div>
        <div>
          <label for="collection-binding-channel">
            {{ $t('image.regionBindings.existingChannel') }}
          </label>
          <Input
            id="collection-binding-channel"
            ref="channel"
            v-model:value="current.channelId"
            :maxlength="160"
            :aria-invalid="!!errors.channel"
            :aria-describedby="
              errors.channel ? 'collection-binding-channel-error' : undefined
            "
            :status="errors.channel ? 'error' : undefined"
          />
          <small
            v-if="errors.channel"
            id="collection-binding-channel-error"
            class="text-destructive mt-1 block text-xs"
          >
            {{ errors.channel }}
          </small>
        </div>
        <div ref="regionControl">
          <CollectionRegionPicker
            :binding-catalog="{ identity: saved?.catalogIdentity }"
            :model-value="
              current.regionCode && saved
                ? {
                    regionCode: current.regionCode,
                    regionVersion: saved.regionVersion,
                  }
                : undefined
            "
            @update:model-value="choose"
          />
          <small
            v-if="errors.region"
            id="collection-binding-region-error"
            class="text-destructive mt-1 block text-xs"
          >
            {{ errors.region }}
          </small>
        </div>
        <div class="flex flex-wrap gap-2">
          <Button type="primary" @click="stage">
            {{ $t('image.regionBindings.stage') }}
          </Button>
          <Button @click="closeEditor">
            {{ $t('image.regionBindings.cancel') }}
          </Button>
        </div>
      </div>
      <Button
        v-if="saved"
        class="justify-self-start"
        type="primary"
        :disabled="!dirty || !!current"
        :loading="saving"
        @click="confirmSave"
      >
        {{ $t('image.regionBindings.save') }}
      </Button>
    </div>
  </Card>
</template>

<style scoped>
.bindings {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 12px;
}

.binding-panel,
.binding-panel :deep(.ant-card-body),
.bindings > *,
.bindings :deep(.ant-alert-content),
.bindings :deep(.ant-space-item) {
  min-width: 0;
  max-width: 100%;
}

.binding-panel :deep(.ant-card-head-title),
.bindings :deep(.ant-tag),
.bindings :deep(.ant-alert-message) {
  overflow-wrap: anywhere;
  white-space: normal;
}

.bindings table {
  white-space: nowrap;
}

.bindings th + th,
.bindings td + td {
  padding-inline-start: 16px;
}
</style>
