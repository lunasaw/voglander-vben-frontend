<script setup lang="ts">
import type { Problem } from './graph';

import type {
  FlowCatalog,
  FlowDraft,
  FlowNode,
  FlowPlugin,
} from '#/api/vision/plugin-flows';

import { computed, ref, useId } from 'vue';

import { ArrowDown, ArrowUp, ChevronLeft } from '@vben/icons';

import { Button, Input, InputNumber, Select } from 'ant-design-vue';

import { binding, validParam } from './graph';
import { iconFor, portLabel, t } from './labels';

const props = defineProps<{
  catalog: FlowCatalog;
  draft: FlowDraft;
  node?: FlowNode;
  problem?: Problem;
  locked: boolean;
  compact: boolean;
}>();
const emit = defineEmits<{
  task: [];
  remove: [];
  bind: [p: FlowPlugin];
  update: [values: Partial<FlowDraft>, group?: string];
  finish: [];
  move: [distance: number];
}>();
const uid = useId();
const panel = ref<HTMLElement>();
const current = computed(() => binding(props.catalog.plugins, props.node));
const choices = computed(() =>
  props.catalog.plugins.filter((p) => p.pluginId === props.node?.pluginId),
);
const versions = computed(() =>
  [...new Set(choices.value.map((p) => p.version))].map((version) => ({
    value: version,
    label: version,
    disabled: !choices.value.some((p) => p.version === version && p.available),
  })),
);
const instances = computed(() =>
  choices.value.filter((p) => p.version === props.node?.version),
);
const selectedChannel = computed(() => {
  const index = props.catalog.channels.findIndex(
    (c) =>
      c.deviceId === props.draft.deviceId &&
      c.channelId === props.draft.channelId,
  );
  return index === -1 ? undefined : index;
});
const options = computed(() =>
  props.catalog.channels.map((c, value) => ({
    value,
    label: `${c.deviceName || c.deviceId} · ${c.channelName || c.channelId}`,
  })),
);
function selectChannel(value: unknown) {
  const channel =
    typeof value === 'number' ? props.catalog.channels[value] : undefined;
  if (channel)
    emit('update', {
      deviceId: channel.deviceId,
      channelId: channel.channelId,
    });
}
function changeVersion(value: unknown) {
  const matches = choices.value.filter(
    (p) => p.version === value && p.available,
  );
  const next =
    matches.find((p) => p.instanceId === props.node?.instanceId) ?? matches[0];
  if (next) emit('bind', next);
}
function changeInstance(value: unknown) {
  const next = instances.value.find(
    (p) => p.instanceId === value && p.available,
  );
  if (next) emit('bind', next);
}
function changeParam(key: keyof FlowNode['config'], value: unknown) {
  const node = props.node;
  if (!node) return;
  const config = { ...node.config };
  if (typeof value === 'number') config[key] = value;
  else if (key === 'threshold') delete config.threshold;
  else delete config.confidenceMin;
  const graph = props.draft.graph;
  emit(
    'update',
    {
      graph: {
        ...graph,
        nodes: graph.nodes.map((n) =>
          n.id === node.id ? { ...node, config } : n,
        ),
      },
    },
    node.id + key,
  );
}
function focusProblem() {
  const target = panel.value?.querySelector<HTMLElement>(
    '[aria-invalid="true"]:is(input), .ant-select-status-error input, [aria-invalid="true"] input, .ant-input-number-status-error input',
  );
  (target ?? panel.value)?.focus();
}
defineExpose({ focusProblem });
</script>

<template>
  <div
    ref="panel"
    class="inspector"
    data-testid="flow-inspector"
    tabindex="-1"
    @focusout="emit('finish')"
  >
    <template v-if="!node">
      <h3 v-if="!compact">{{ t('settings') }}</h3>
      <label :for="`${uid}name`">{{ t('taskName') }}</label>
      <Input
        :id="`${uid}name`"
        :value="draft.taskName"
        :maxlength="64"
        :placeholder="t('nameHint')"
        autocomplete="off"
        :disabled="locked"
        data-testid="flow-name"
        :aria-invalid="problem?.field === 'name'"
        :status="problem?.field === 'name' ? 'error' : undefined"
        @update:value="emit('update', { taskName: $event }, 'name')"
      />
      <small v-if="problem?.field === 'name'" class="invalid">{{
        t('name')
      }}</small>

      <label :for="`${uid}channel`">{{ t('channelLabel') }}</label>
      <Select
        :id="`${uid}channel`"
        data-testid="flow-channel"
        :aria-label="t('channelLabel')"
        :value="selectedChannel"
        :options="options"
        :placeholder="t('choose')"
        show-search
        option-filter-prop="label"
        :disabled="locked || !options.length"
        :status="problem?.field === 'channel' ? 'error' : undefined"
        @change="selectChannel"
      />
      <small
        v-if="
          problem?.field === 'channel' ||
          (draft.channelId && selectedChannel === undefined)
        "
        class="invalid"
        >{{ t('channel') }}</small>

      <label :for="`${uid}period`">{{ t('period') }}</label>
      <InputNumber
        :id="`${uid}period`"
        data-testid="flow-interval"
        :aria-label="t('period')"
        :addon-after="t('seconds')"
        :step="1"
        :value="draft.intervalSeconds || undefined"
        :disabled="locked"
        :status="problem?.field === 'interval' ? 'error' : undefined"
        @update:value="
          emit('update', { intervalSeconds: Number($event) }, 'interval')
        "
      />
      <small :class="{ invalid: problem?.field === 'interval' }">{{
        problem?.field === 'interval' ? t('interval') : t('bounds')
      }}</small>
    </template>
    <template v-else>
      <button v-if="!compact" class="back" type="button" @click="emit('task')">
        <ChevronLeft :size="15" />{{ t('settings') }}
      </button>
      <div class="identity" :data-category="current?.category">
        <span class="symbol"><component :is="iconFor(node.kind)" :size="18" /></span>
        <div>
          <h3>{{ current?.name ?? node.pluginId }}</h3>
          <small>{{ node.kind }}</small>
        </div>
      </div>
      <div v-if="current" class="ports">
        <span v-if="current.input">{{ t('input') }} · {{ portLabel(current.input) }}</span>
        <span v-if="current.output">{{ t('output') }} · {{ portLabel(current.output) }}</span>
        <small v-if="current.terminal">{{ t('ready') }}</small>
      </div>
      <label :for="`${uid}version`">{{ t('version') }}</label>
      <Select
        :id="`${uid}version`"
        :aria-label="t('version')"
        :value="node.version"
        :options="versions"
        :status="!current?.available ? 'error' : undefined"
        :disabled="locked || !versions.length"
        @change="changeVersion"
      />
      <small
        v-for="item in choices.filter((p) => !p.available)"
        :key="item.version + item.instanceId"
        >{{ item.version }} · {{ item.reason ?? t('binding') }}</small>
      <label :for="`${uid}instance`">{{ t('instance') }}</label>
      <Select
        :id="`${uid}instance`"
        :aria-label="t('instance')"
        :value="node.instanceId"
        :options="
          instances.map((p) => ({
            value: p.instanceId,
            label: p.instanceId,
            disabled: !p.available,
          }))
        "
        :disabled="
          locked || current?.runtime === 'BUILTIN' || !instances.length
        "
        @change="changeInstance"
      />
      <small :class="{ invalid: !current?.available }">{{
        !current?.available
          ? t('binding')
          : current.runtime === 'BUILTIN'
            ? t('process')
            : t('worker')
      }}</small>
      <template v-for="param in current?.parameters" :key="param.key">
        <label :for="uid + param.key">{{ param.label }}</label>
        <InputNumber
          :id="uid + param.key"
          :aria-label="param.label"
          :step="param.step"
          :value="node.config[param.key]"
          :disabled="locked"
          :status="
            validParam(param, node.config[param.key]) ? undefined : 'error'
          "
          @update:value="changeParam(param.key, $event)"
        />
        <small :class="{ invalid: !validParam(param, node.config[param.key]) }">{{ param.min }} – {{ param.max }} ·
          {{ param.key === 'threshold' ? t('below') : param.label }}</small>
      </template>
      <div class="actions">
        <Button
          v-if="compact"
          :disabled="locked || !node.y"
          :aria-label="t('up')"
          @click="emit('move', -24)"
        >
          <ArrowUp :size="16" />
        </Button>
        <Button
          v-if="compact"
          :disabled="locked || node.y >= 2400"
          :aria-label="t('down')"
          @click="emit('move', 24)"
        >
          <ArrowDown :size="16" />
        </Button>
        <Button danger :disabled="locked" @click="emit('remove')">
          {{ t('remove') }}
        </Button>
      </div>
      <small>{{ t('removeHint') }}</small>
    </template>
  </div>
</template>
<style scoped>
.inspector {
  min-width: 0;
  padding: 16px;
  overflow: auto;
  overflow-wrap: anywhere;
  outline: none;
}

.inspector:focus-visible {
  box-shadow: inset 0 0 0 2px hsl(var(--ring));
}

.inspector :deep(.ant-select),
.inspector :deep(.ant-input-number),
.inspector :deep(.ant-input-number-group-wrapper) {
  width: 100%;
}

h3 {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
}

label {
  display: block;
  margin: 16px 0 6px;
  font-size: 13px;
  font-weight: 500;
}

small {
  display: block;
  margin-top: 5px;
  font-size: 12px;
  line-height: 1.55;
  color: hsl(var(--muted-foreground));
}

.invalid {
  color: hsl(var(--destructive));
}

.identity,
.actions,
.ports,
.back {
  display: flex;
  gap: 8px;
  align-items: center;
}

.identity {
  margin-block: 14px 8px;
}

.identity small {
  margin-top: 1px;
}

.back {
  gap: 2px;
  font-size: 13px;
  color: hsl(var(--primary));
}

.actions,
.ports {
  flex-wrap: wrap;
}

.actions {
  margin-top: 22px;
}

.ports {
  font-size: 12px;
}

.ports span {
  padding: 3px 6px;
  background: hsl(var(--muted));
  border-radius: 4px;
}
</style>
