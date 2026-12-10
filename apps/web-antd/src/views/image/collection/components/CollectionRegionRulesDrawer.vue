<script lang="ts" setup>
import type { ImageApi } from '#/api/image';
import type { RegionRule, RegionRuleDraft } from '#/api/image/region-rules';

import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';

import { useVbenDrawer } from '@vben/common-ui';

import { Alert, Button, Input, InputNumber, Modal, Tag } from 'ant-design-vue';

import {
  createRegionRule,
  disableRegionRule,
  getRegionRule,
  listRegionRules,
} from '#/api/image/region-rules';
import { ApiRequestError } from '#/api/request';
import { $t } from '#/locales';
import {
  stableFingerprint,
  useIdempotentSubmit,
} from '#/views/image/shared/idempotent-submit';
import { formatDateTime } from '#/views/image/shared/image-presentation';

import CollectionRegionPicker from './CollectionRegionPicker.vue';

const view = ref<'create' | 'detail' | 'list'>('list');
const rows = ref<RegionRule[]>([]);
const detail = ref<RegionRule>();
const cursor = ref<null | string>(null);
const region = ref<ImageApi.CollectionRegionSelection>();
const taskName = ref('');
const intervalSeconds = ref<null | number>(60);
const errorText = ref('');
const readError = ref(false);
const loading = ref(false);
const pending = ref(false);
const submit = useIdempotentSubmit();
const requestBody = computed<RegionRuleDraft | undefined>(() => {
  if (
    !region.value ||
    !taskName.value.trim() ||
    intervalSeconds.value === null ||
    !Number.isInteger(intervalSeconds.value) ||
    intervalSeconds.value < 30 ||
    intervalSeconds.value > 86_400
  ) {
    return undefined;
  }
  return {
    ...region.value,
    intervalSeconds: intervalSeconds.value,
    taskName: taskName.value.trim(),
  };
});

/** Discard stale reads when the drawer closes or changes view. */
let activeRead: AbortController | undefined;
function cancelRead() {
  activeRead?.abort();
  activeRead = undefined;
  loading.value = false;
}
onBeforeUnmount(cancelRead);

function label(rule: RegionRule) {
  return (
    rule.regionPath.map((entry) => entry.label).join(' / ') || rule.regionCode
  );
}

function state(rule: RegionRule) {
  const code =
    rule.definitionState === 'DISABLED'
      ? 'DISABLED'
      : rule.executionState || 'SCHEDULER_DISABLED';
  return $t(`image.regionRules.state.${code}`);
}

function resetDraft() {
  taskName.value = '';
  intervalSeconds.value = 60;
  region.value = undefined;
  errorText.value = '';
  submit.reset();
}

watch([region, taskName, intervalSeconds], () => {
  errorText.value = '';
  submit.contentChanged(stableFingerprint(requestBody.value));
});

async function readRows(append = false) {
  if (append && !cursor.value) return;
  cancelRead();
  const read = new AbortController();
  activeRead = read;
  loading.value = true;
  readError.value = false;
  try {
    const page = await listRegionRules(
      append ? cursor.value! : undefined,
      read.signal,
    );
    if (activeRead !== read) return;
    const merged = append ? [...rows.value, ...page.items] : page.items;
    rows.value = [
      ...new Map(merged.map((rule) => [rule.ruleId, rule])).values(),
    ];
    cursor.value = page.nextCursor;
  } catch {
    if (activeRead === read) readError.value = true;
  } finally {
    if (activeRead === read) cancelRead();
  }
}

async function readDetail(ruleId: string) {
  cancelRead();
  view.value = 'detail';
  detail.value = undefined;
  errorText.value = '';
  const read = new AbortController();
  activeRead = read;
  loading.value = true;
  try {
    const result = await getRegionRule(ruleId, read.signal);
    if (activeRead === read) detail.value = result;
  } catch {
    if (activeRead === read)
      errorText.value = $t('image.regionRules.readError');
  } finally {
    if (activeRead === read) cancelRead();
  }
}

function confirmDiscardUnknown(): Promise<boolean> {
  if (!submit.isUnknownResult.value) return Promise.resolve(true);
  return new Promise((resolve) => {
    Modal.confirm({
      content: $t('image.collections.create.unknownClose'),
      onCancel: () => resolve(false),
      onOk: () => resolve(true),
      title: $t('image.collections.create.unknownTitle'),
    });
  });
}

const [Drawer, drawerApi] = useVbenDrawer({
  async onBeforeClose() {
    return !pending.value && (await confirmDiscardUnknown());
  },
  onOpenChange(open) {
    if (open) {
      view.value = 'list';
      rows.value = [];
      cursor.value = null;
      detail.value = undefined;
      resetDraft();
      void readRows();
    } else {
      cancelRead();
    }
  },
});

function updateInterval(value: number | null | string) {
  intervalSeconds.value = value === null || value === '' ? null : Number(value);
}

function start() {
  cancelRead();
  view.value = 'create';
  resetDraft();
  void nextTick(() => drawerBody.value?.querySelector<HTMLInputElement>('#region-rule-name')?.focus());
}

async function returnToList() {
  if (pending.value || !(await confirmDiscardUnknown())) return;
  resetDraft();
  view.value = 'list';
  await readRows();
}

async function save() {
  if (pending.value) return;
  const body = requestBody.value;
  if (!body) {
    if (!taskName.value.trim()) {
      errorText.value = $t('image.regionRules.requireName');
      drawerBody.value?.querySelector<HTMLInputElement>('#region-rule-name')?.focus();
    } else if (!region.value) {
      errorText.value = $t('image.regionRules.requireRegion');
      nextTick(() =>
        drawerBody.value
          ?.querySelector<HTMLButtonElement>(
            '[data-testid="image-region-open"]',
          )
          ?.focus(),
      );
    } else {
      errorText.value = $t('image.regionRules.requireInterval');
      drawerBody.value?.querySelector<HTMLInputElement>('#region-rule-interval')?.focus();
    }
    return;
  }
  errorText.value = '';
  pending.value = true;
  drawerApi.lock();
  try {
    const key = submit.begin(stableFingerprint(body));
    const rule = await createRegionRule(body, key);
    submit.succeed();
    // Display the server-confirmed rule immediately, then refresh the list.
    rows.value = [
      rule,
      ...rows.value.filter((row) => row.ruleId !== rule.ruleId),
    ];
    resetDraft();
    view.value = 'list';
    await readRows();
  } catch (error) {
    // The region-rule endpoint uses numeric AjaxResult codes. Normalize only
    // definitive responses from that endpoint; transport failures stay uncertain.
    const known =
      error instanceof ApiRequestError &&
      error.meta.transport === 'response' &&
      [400, 401, 403, 404, 409].includes(error.meta.httpStatus ?? 0);
    const meta = submit.fail(
      known
        ? new ApiRequestError({
            ...error.meta,
            businessCode: String(error.meta.httpStatus),
          })
        : error,
    );
    if (meta.httpStatus === 409) {
      errorText.value = $t('image.regionRules.stale');
    } else if (meta.httpStatus === 401 || meta.httpStatus === 403) {
      errorText.value = $t('image.common.permissionDenied');
    } else if (meta.httpStatus === 400 || meta.httpStatus === 404) {
      errorText.value = $t('image.regionRules.rejected');
    } else {
      errorText.value = $t('image.regionRules.unknown');
    }
  } finally {
    pending.value = false;
    drawerApi.unlock();
  }
}

function confirmDisable() {
  const selected = detail.value;
  if (!selected || selected.definitionState !== 'ENABLED' || pending.value)
    return;
  Modal.confirm({
    content: $t('image.regionRules.disableHint'),
    okText: $t('image.regionRules.disable'),
    okType: 'danger',
    title: $t('image.regionRules.disableTitle'),
    async onOk() {
      if (pending.value || detail.value?.ruleId !== selected.ruleId) return;
      pending.value = true;
      errorText.value = '';
      drawerApi.lock();
      try {
        detail.value = await disableRegionRule(selected.ruleId);
      } catch {
        errorText.value = $t('image.regionRules.disableError');
      } finally {
        pending.value = false;
        drawerApi.unlock();
      }
    },
  });
}

const drawerBody = ref<HTMLElement>();
</script>

<template>
  <Drawer
    class="w-full max-w-[640px]"
    header-class="collection-rule-drawer-header"
    :close-on-click-modal="!pending"
    :close-on-press-escape="!pending"
    :description="$t('image.regionRules.description')"
    :title="$t('image.regionRules.title')"
  >
    <div ref="drawerBody" class="mx-1 my-3 grid gap-3 sm:mx-3" :inert="pending">
      <Alert
        v-if="errorText"
        show-icon
        :type="submit.isUnknownResult.value ? 'warning' : 'error'"
        :message="errorText"
      />
      <template v-if="view === 'create'">
        <section class="collection-rule-group">
          <h3>{{ $t('image.regionRules.ruleInfo') }}</h3>
          <label for="region-rule-name">{{
            $t('image.regionRules.name')
          }}</label>
          <Input
            id="region-rule-name"
            v-model:value="taskName"
            data-testid="image-region-rule-name"
            :maxlength="160"
          />
          <label for="region-rule-interval">{{
            $t('image.regionRules.interval')
          }}</label>
          <InputNumber
            id="region-rule-interval"
            :value="intervalSeconds ?? undefined"
            @update:value="updateInterval"
            class="w-full"
            data-testid="image-region-rule-interval"
            :precision="0"
          />
        </section>
        <section class="collection-rule-group">
          <h3>{{ $t('image.regionRules.scope') }}</h3>
          <CollectionRegionPicker v-model="region" />
        </section>
      </template>
      <template v-else-if="view === 'list'">
        <div class="flex flex-wrap items-center gap-2" v-if="readError">
          <Alert
            show-icon
            type="warning"
            :message="$t('image.regionRules.readError')"
          />
        </div>
        <p v-else-if="!loading && !rows.length" class="text-muted-foreground">
          {{ $t('image.regionRules.empty') }}
        </p>
        <div
          v-for="row in rows"
          :key="row.ruleId"
          class="collection-rule-group"
        >
          <div class="flex flex-wrap items-center justify-between gap-2">
            <h3 class="break-all">{{ row.taskName }}</h3>
            <Tag>{{ state(row) }}</Tag>
          </div>
          <p class="break-words text-muted-foreground">{{ label(row) }}</p>
          <div>
            <Button
              size="small"
              data-testid="image-region-rule-detail"
              :disabled="loading"
              @click="readDetail(row.ruleId)"
            >
              {{ $t('image.regionRules.detail') }}
            </Button>
          </div>
        </div>
        <div v-if="cursor">
          <Button :loading="loading" @click="readRows(true)">
            {{ $t('image.regionRules.more') }}
          </Button>
        </div>
      </template>
      <section v-else-if="detail" class="collection-rule-group">
        <h3 class="break-all">{{ detail.taskName }}</h3>
        <Tag class="w-fit">{{ state(detail) }}</Tag>
        <p class="break-words">{{ label(detail) }}</p>
        <p>
          {{ $t('image.regionRules.interval') }}：{{ detail.intervalSeconds }}
        </p>
        <p
          v-if="detail.lastEvaluatedAtMs != null"
          class="text-muted-foreground"
        >
          {{ $t('image.regionRules.lastEvaluation') }}：{{
            formatDateTime(detail.lastEvaluatedAtMs)
          }}
        </p>
      </section>
    </div>
    <template #footer>
      <Button v-if="view !== 'list'" :disabled="pending" @click="returnToList">
        {{ $t('image.regionRules.back') }}
      </Button>
      <Button v-else :loading="loading" @click="readRows()">
        {{ $t('image.regionRules.refresh') }}
      </Button>
      <Button
        v-if="view === 'list'"
        type="primary"
        data-testid="image-region-rule-new"
        @click="start"
      >
        {{ $t('image.regionRules.newRule') }}
      </Button>
      <Button
        v-if="view === 'create'"
        type="primary"
        data-testid="image-region-rule-save"
        :loading="pending"
        @click="save"
      >
        {{
          $t(
            submit.isUnknownResult.value
              ? 'image.collections.action.retryCreate'
              : 'image.regionRules.save',
          )
        }}
      </Button>
      <Button
        v-if="view === 'detail' && detail?.definitionState === 'ENABLED'"
        danger
        data-testid="image-region-rule-disable"
        :loading="pending"
        @click="confirmDisable"
      >
        {{ $t('image.regionRules.disable') }}
      </Button>
    </template>
  </Drawer>
</template>

<style scoped>
.collection-rule-group {
  display: grid;
  gap: 8px;
  border: 1px solid hsl(var(--border));
  border-radius: var(--radius);
  padding: 14px;
}

.collection-rule-group h3 {
  font-weight: 600;
}

:global(.collection-rule-drawer-header > div:first-child) {
  align-items: flex-start;
  flex-direction: column;
  gap: 4px;
}
</style>
