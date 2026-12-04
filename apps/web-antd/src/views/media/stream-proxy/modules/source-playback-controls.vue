<script lang="ts" setup>
import type {
  ProxyPlaybackAction,
  ProxyPlaybackCommand,
} from '#/api/media/stream-proxy';

import { computed, onMounted, onUnmounted, ref } from 'vue';

import { Alert, Button, InputNumber, Space, Spin } from 'ant-design-vue';

import {
  fetchProxyPlaybackCapability,
  runProxyPlaybackCommand,
} from '#/api/media/stream-proxy';
import { $t } from '#/locales';

const props = defineProps<{ id: number }>();
const emit = defineEmits<{ seeked: [] }>();

const actions = ref<ProxyPlaybackAction[]>([]);
const loading = ref(false);
const unavailable = ref(false);
const pending = ref<null | ProxyPlaybackAction>(null);
const feedback = ref<'accepted' | 'rejected' | null>(null);
const position = ref<number | undefined>(0);
const speed = ref(1);
const maxPosition = 604_800;
const speedOptions = [0.5, 1, 1.5, 2, 4];
let mounted = true;
const canSeek = computed(
  () =>
    position.value !== undefined &&
    Number.isInteger(position.value) &&
    position.value >= 0 &&
    position.value <= maxPosition,
);

async function load() {
  loading.value = true;
  unavailable.value = false;
  actions.value = [];
  try {
    const result = await fetchProxyPlaybackCapability(props.id);
    if (mounted) {
      actions.value = Array.isArray(result?.actions) ? result.actions : [];
      unavailable.value = result?.reason === 'NODE_UNAVAILABLE';
    }
  } catch {
    if (mounted) unavailable.value = true;
  } finally {
    if (mounted) loading.value = false;
  }
}

async function dispatch(command: ProxyPlaybackCommand) {
  if (pending.value || !actions.value.includes(command.action)) return;
  pending.value = command.action;
  feedback.value = null;
  try {
    const accepted = await runProxyPlaybackCommand(props.id, command);
    if (mounted) {
      feedback.value = accepted === true ? 'accepted' : 'rejected';
      if (accepted === true && command.action === 'SEEK') emit('seeked');
    }
  } catch {
    if (mounted) feedback.value = 'rejected';
  } finally {
    if (mounted) pending.value = null;
  }
}

function setPosition(value: null | number | string | undefined) {
  position.value = typeof value === 'number' ? value : undefined;
}

function seek() {
  if (canSeek.value && position.value !== undefined) {
    void dispatch({ action: 'SEEK', positionSeconds: position.value });
  }
}

onMounted(load);
onUnmounted(() => {
  mounted = false;
});
</script>

<template>
  <section class="mb-4 rounded-md border border-border p-3">
    <h4 class="font-medium">{{ $t('media.proxyPlayback.title') }}</h4>
    <Spin v-if="loading" size="small" />
    <template v-else-if="actions.length > 0">
      <p class="mb-2 text-sm text-muted-foreground">
        {{ $t('media.proxyPlayback.hint') }}
      </p>
      <Space wrap>
        <Button
          v-if="actions.includes('PAUSE')"
          :disabled="pending !== null"
          @click="dispatch({ action: 'PAUSE' })"
        >
          {{ $t('media.proxyPlayback.pause') }}
        </Button>
        <Button
          v-if="actions.includes('RESUME')"
          :disabled="pending !== null"
          @click="dispatch({ action: 'RESUME' })"
        >
          {{ $t('media.proxyPlayback.resume') }}
        </Button>
        <Space.Compact v-if="actions.includes('SEEK')">
          <InputNumber
            :value="position"
            @update:value="setPosition"
            :aria-label="$t('media.proxyPlayback.position')"
            :disabled="pending !== null"
            :max="maxPosition"
            :min="0"
            :precision="0"
          />
          <Button :disabled="pending !== null || !canSeek" @click="seek">
            {{ $t('media.proxyPlayback.seek') }}
          </Button>
        </Space.Compact>
        <Space.Compact v-if="actions.includes('SPEED')">
          <select
            v-model.number="speed"
            :aria-label="$t('media.proxyPlayback.speedValue')"
            :disabled="pending !== null"
            class="min-w-20 rounded-l-md border border-border bg-background px-2 text-foreground"
          >
            <option v-for="rate in speedOptions" :key="rate" :value="rate">
              {{ rate }}×
            </option>
          </select>
          <Button
            :disabled="pending !== null"
            @click="dispatch({ action: 'SPEED', speed })"
          >
            {{ $t('media.proxyPlayback.speed') }}
          </Button>
        </Space.Compact>
      </Space>
      <Alert
        v-if="feedback"
        :message="$t(`media.proxyPlayback.${feedback}`)"
        :type="feedback === 'accepted' ? 'success' : 'warning'"
        class="mt-2"
        show-icon
      />
    </template>
    <template v-else>
      <p class="text-sm text-muted-foreground">
        {{
          $t(
            unavailable
              ? 'media.proxyPlayback.unavailable'
              : 'media.proxyPlayback.unsupported',
          )
        }}
      </p>
      <Button v-if="unavailable" size="small" @click="load">
        {{ $t('media.proxyPlayback.retry') }}
      </Button>
    </template>
  </section>
</template>
