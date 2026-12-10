<script setup lang="ts">
import type { DeviceApi } from '#/api/device';

import { computed, onBeforeUnmount, ref, useId } from 'vue';

import { Select } from 'ant-design-vue';

import { getDevicePage } from '#/api/device';

const props = defineProps<{
  assigned: ReadonlySet<string>;
  disabled: boolean;
  value: string;
}>();
const emit = defineEmits<{ select: [deviceId: string] }>();
const selectId = useId();
const rows = ref<DeviceApi.DeviceVO[]>([]);
const loading = ref(false);
const failed = ref(false);
const more = ref(false);
const open = ref(false);
const selected = ref<{ label: string; value: string }>();
const pageSize = 30;
let keyword = '';
let page = 0;
let request: AbortController | undefined;
let delay: ReturnType<typeof setTimeout> | undefined;

const options = computed(() => {
  const available = rows.value
    .filter((row) => row.deviceId === props.value || !props.assigned.has(row.deviceId))
    .map((row) => ({
      value: row.deviceId,
      label: row.name && row.name !== row.deviceId
        ? `${row.name}（${row.deviceId}）`
        : row.deviceId,
    }));
  if (props.value && !available.some((option) => option.value === props.value)) {
    available.unshift({ value: props.value, label: selected.value?.value === props.value ? selected.value.label : props.value });
  }
  return available;
});

function cancel() {
  clearTimeout(delay);
  request?.abort();
  request = undefined;
}

async function load(nextPage: number) {
  request?.abort();
  const controller = new AbortController();
  request = controller;
  loading.value = true;
  failed.value = false;
  try {
    const [names, exact] = await Promise.all([
      getDevicePage({ page: nextPage, size: pageSize }, keyword ? { name: keyword } : {}, controller.signal),
      keyword && nextPage === 1
        ? getDevicePage({ page: 1, size: 1 }, { deviceId: keyword }, controller.signal)
        : undefined,
    ]);
    if (request !== controller || controller.signal.aborted) return;
    const candidates = new Map((nextPage > 1 ? rows.value : []).map((row) => [row.deviceId, row]));
    for (const row of [...(exact?.items ?? []), ...(names?.items ?? [])]) {
      if (row.deviceId) candidates.set(row.deviceId, row);
    }
    rows.value = [...candidates.values()];
    page = nextPage;
    more.value = page * pageSize < (names?.total ?? 0);
  } catch {
    if (request === controller && !controller.signal.aborted) failed.value = true;
  } finally {
    if (request === controller) loading.value = false;
  }
}

function search(value: string, immediate = false) {
  cancel();
  keyword = value.trim().slice(0, 80);
  rows.value = [];
  page = 0;
  more.value = false;
  failed.value = false;
  loading.value = true;
  if (immediate) void load(1);
  else delay = setTimeout(() => void load(1), 250);
}

function toggle(value: boolean) {
  open.value = value;
  if (value) search('', true);
  else {
    cancel();
    loading.value = false;
  }
}

function select(value: unknown) {
  if (typeof value !== 'string' || (value !== props.value && props.assigned.has(value))) return;
  const match = options.value.find((option) => option.value === value);
  if (!match) return;
  selected.value = match;
  emit('select', value);
}

function scroll(event: Event) {
  const target = event.target;
  if (target instanceof HTMLElement && open.value && !loading.value && more.value
    && target.scrollTop + target.clientHeight >= target.scrollHeight - 24) void load(page + 1);
}

onBeforeUnmount(cancel);
</script>

<template>
  <label :for="selectId" class="sr-only">已纳管设备</label>
  <Select
    :id="selectId"
    :value="value || undefined"
    :options="options"
    :disabled="disabled"
    :loading="loading"
    :filter-option="false"
    :not-found-content="loading ? '正在查找设备…' : '没有匹配的可选设备'"
    class="w-full"
    placeholder="搜索设备名称或输入完整 ID"
    show-search
    @change="select"
    @dropdown-visible-change="toggle"
    @popup-scroll="scroll"
    @search="open && search($event)"
  />
  <p v-if="failed" role="status" class="text-xs text-muted-foreground">
    设备查询失败，重新打开下拉框可重试。
  </p>
</template>
