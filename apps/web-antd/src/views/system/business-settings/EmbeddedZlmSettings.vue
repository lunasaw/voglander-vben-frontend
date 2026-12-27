<script setup lang="ts">
import type { EmbeddedZlmSnapshot } from '#/api/system/embedded-zlm';

import {
  computed,
  onActivated,
  onBeforeUnmount,
  onDeactivated,
  onMounted,
  ref,
} from 'vue';

import { $t } from '@vben/locales';

import { Alert, Button, Modal, Switch, Tag } from 'ant-design-vue';

import { ApiRequestError } from '#/api/request';
import { readEmbeddedZlm, saveEmbeddedZlm } from '#/api/system/embedded-zlm';

const snapshot = ref<EmbeddedZlmSnapshot>();
const busy = ref(false);
const error = ref('');
let inactive = true;
let request: AbortController | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;
let deadline: ReturnType<typeof setTimeout> | undefined;
let confirmation: ReturnType<typeof Modal.confirm> | undefined;

const label = (key: string) => $t(`system.embeddedZlm.${key}`);
const reason = computed(() => {
  const current = snapshot.value;
  if (!current) return '';
  const code = current.reason || (!current.supported && 'UNSUPPORTED_PLATFORM');
  return code ? label(`reason.${code}`) : '';
});
// These 409 responses share a business code. Only translate known reasons.
const conflicts = new Map([
  ['内置 ZLM 端口已被占用', 'reason.PORT_IN_USE'],
  ['当前安装包缺少内置 ZLM 程序', 'reason.BINARY_MISSING'],
  ['当前平台暂不支持内置 ZLM', 'reason.UNSUPPORTED_PLATFORM'],
  ['请先启用 ZLM 接入与 Hook', 'dependencies'],
]);
const locked = computed(
  () => busy.value || ['conflict', 'unconfirmed'].includes(error.value),
);
const canToggle = computed(() => {
  const current = snapshot.value;
  if (!current || locked.value || current.state === 'STOPPING') return false;
  return (
    current.enabled ||
    (current.supported && !current.reason && current.state === 'STOPPED')
  );
});
const canRetry = computed(() => {
  const current = snapshot.value;
  return current?.state === 'FAILED' && (!current.enabled || current.supported);
});

function cancelPending() {
  request?.abort();
  clearTimeout(timer);
  clearTimeout(deadline);
  deadline = undefined;
}

function expire(signal: AbortSignal) {
  if (signal.aborted) return;
  cancelPending();
  busy.value = false;
  error.value = 'unconfirmed';
}

function denied(status?: number) {
  if (status !== 401 && status !== 403) return false;
  snapshot.value = undefined;
  error.value = 'forbidden';
  return true;
}

async function read(signal: AbortSignal, expected?: boolean) {
  try {
    const current = await readEmbeddedZlm(signal);
    if (signal.aborted) return;
    if (snapshot.value && current.version < snapshot.value.version) {
      expire(signal);
      return;
    }
    snapshot.value = current;
    if (expected !== undefined && current.enabled !== expected) {
      error.value = 'unconfirmed';
    } else if (current.state === 'STARTING' || current.state === 'STOPPING') {
      deadline ??= setTimeout(() => expire(signal), 25_000);
      timer = setTimeout(() => read(signal), 1000);
      return;
    }
  } catch (error_) {
    if (signal.aborted) return;
    if (
      !denied(
        error_ instanceof ApiRequestError ? error_.meta.httpStatus : undefined,
      )
    ) {
      error.value =
        expected === undefined && !snapshot.value ? 'readError' : 'unconfirmed';
    }
  } finally {
    if (!signal.aborted) busy.value = false;
  }
  clearTimeout(deadline);
}

async function synchronize(enabled?: boolean) {
  if (busy.value || inactive) return;
  cancelPending();
  request = new AbortController();
  const { signal } = request;
  busy.value = true;
  error.value = '';
  const previous = snapshot.value;
  if (enabled !== undefined && previous) {
    try {
      const saved = await saveEmbeddedZlm(enabled, previous.version, signal);
      if (signal.aborted) return;
      snapshot.value = saved;
    } catch (error_) {
      if (signal.aborted) return;
      const meta = error_ instanceof ApiRequestError ? error_.meta : undefined;
      if (
        meta?.httpStatus &&
        [400, 401, 403, 409, 503].includes(meta.httpStatus)
      ) {
        if (!denied(meta.httpStatus)) {
          error.value =
            meta.httpStatus === 409
              ? (conflicts.get(meta.message) ?? 'conflict')
              : 'saveError';
        }
        busy.value = false;
        return;
      }
      // A lost response may follow a committed write. Only read it back.
    }
    if (signal.aborted) return;
    deadline = setTimeout(() => expire(signal), 25_000);
  }
  await read(signal, enabled);
}

function toggle(value: unknown) {
  if (
    typeof value === 'boolean' &&
    canToggle.value &&
    value !== snapshot.value?.enabled
  ) {
    submit(value);
  }
}

function submit(enabled: boolean) {
  if (locked.value || confirmation || !snapshot.value) return;
  if (enabled) {
    void synchronize(true);
    return;
  }
  const version = snapshot.value.version;
  confirmation = Modal.confirm({
    title: label('stopTitle'),
    content: label('stopWarning'),
    autoFocusButton: 'cancel',
    cancelText: label('cancel'),
    okText: label('confirm'),
    okButtonProps: { danger: true },
    onCancel() {
      confirmation = undefined;
    },
    onOk() {
      confirmation = undefined;
      if (version === snapshot.value?.version && !locked.value)
        void synchronize(false);
    },
  });
}

function enter() {
  if (!inactive) return;
  inactive = false;
  void synchronize();
}

function leave() {
  inactive = true;
  cancelPending();
  confirmation?.destroy();
  confirmation = undefined;
  snapshot.value = undefined;
  busy.value = false;
}

onMounted(enter);
onActivated(enter);
onDeactivated(leave);
onBeforeUnmount(leave);
</script>

<template>
  <section aria-labelledby="zlm-title" class="min-w-0 border-t pt-3">
    <header class="mb-2 flex flex-wrap items-center justify-between gap-2">
      <h3 id="zlm-title" class="text-sm font-semibold">{{ label('title') }}</h3>
      <span v-if="snapshot" role="status">
        <Tag
          :color="
            snapshot.state === 'FAILED'
              ? 'error'
              : snapshot.state === 'RUNNING'
                ? 'success'
                : 'default'
          "
        >
          {{ label(`state.${snapshot.state}`) }}
        </Tag>
      </span>
    </header>
    <p class="mb-4 text-sm text-muted-foreground">{{ label('description') }}</p>
    <template v-if="snapshot">
      <p class="mb-3 flex flex-wrap items-baseline gap-x-3 text-sm">
        <span class="text-muted-foreground">{{ label('platform') }}</span>
        <span class="min-w-0 break-all">{{ snapshot.platform }}</span>
        <span>{{
          label(snapshot.supported ? 'supported' : 'unsupported')
        }}</span>
      </p>
      <div class="mb-4 flex flex-wrap items-center gap-3">
        <label for="zlm-switch">{{ label('enable') }}</label>
        <Switch
          id="zlm-switch"
          :aria-label="label('enable')"
          :checked="snapshot.enabled"
          :disabled="!canToggle"
          :loading="busy"
          @change="toggle"
        />
        <span class="text-sm text-muted-foreground">{{
          label(snapshot.enabled ? 'savedOn' : 'savedOff')
        }}</span>
      </div>
    </template>
    <Alert
      v-if="error || reason"
      type="warning"
      show-icon
      :message="error ? label(error) : reason"
    />
    <div class="flex flex-wrap gap-2" :class="{ 'mt-4': error || reason }">
      <Button
        v-if="snapshot && canRetry"
        data-testid="zlm-retry"
        type="primary"
        :disabled="locked"
        @click="submit(snapshot.enabled)"
      >
        {{ label(snapshot.enabled ? 'retryStart' : 'retryStop') }}
      </Button>
      <Button
        data-testid="zlm-refresh"
        :loading="busy"
        :disabled="busy"
        @click="synchronize()"
      >
        {{ label('refresh') }}
      </Button>
    </div>
  </section>
</template>
