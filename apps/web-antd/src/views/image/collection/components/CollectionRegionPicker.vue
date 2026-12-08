<script lang="ts" setup>
import type { ImageApi } from '#/api/image';

import { onBeforeUnmount, ref, watch } from 'vue';

import { Alert, Button, Select, Space, Tag } from 'ant-design-vue';

import {
  getImageCollectionRegions,
  lookupImageCollectionRegions,
} from '#/api/image';
import RegionCatalogSearch from '#/components/RegionCatalogSearch.vue';

import { collectionRegionErrorStatus } from '../data';

const selection = defineModel<ImageApi.CollectionRegionSelection>();
const available = ref<ImageApi.CollectionRegion[][]>([]);
const path = ref<string[]>([]);
const version = ref<string>();
const opened = ref(false);
const loading = ref(false);
const error = ref<number | 'unknown'>();
let active: AbortController | undefined;

async function load(depth: number, parentCode?: string) {
  active?.abort();
  const request = new AbortController();
  active = request;
  loading.value = true;
  error.value = undefined;
  try {
    const page = await getImageCollectionRegions(
      { parentCode, regionVersion: depth ? version.value : undefined },
      request.signal,
    );
    if (active !== request) return;
    if (depth && page.regionVersion !== version.value) {
      error.value = 409;
      return;
    }
    version.value = page.regionVersion;
    available.value = [...available.value.slice(0, depth), page.items];
  } catch (failure) {
    if (active === request && !request.signal.aborted)
      error.value = collectionRegionErrorStatus(failure);
  } finally {
    if (active === request) loading.value = false;
  }
}

function start() {
  opened.value = true;
  version.value = undefined;
  path.value = [];
  available.value = [];
  void load(0);
}

function choose(depth: number, raw: unknown) {
  const entry = available.value[depth]?.find((item) => item.code === raw);
  if (!entry || !version.value) return;
  active?.abort();
  loading.value = false;
  error.value = undefined;
  path.value = [...path.value.slice(0, depth), entry.code];
  available.value = available.value.slice(0, depth + 1);
  selection.value = { regionCode: entry.code, regionVersion: version.value };
  if (entry.hasChildren) void load(depth + 1, entry.code);
}

function chooseLookup(entry: ImageApi.CollectionRegion, regionVersion: string) {
  if (version.value !== regionVersion) return;
  available.value = [[entry]];
  choose(0, entry.code);
}

function clear() {
  active?.abort();
  loading.value = false;
  available.value = [];
  opened.value = false;
  version.value = undefined;
  error.value = undefined;
  path.value = [];
  selection.value = undefined;
}

watch(selection, (value) => {
  if (!opened.value || !path.value.length) return;
  if (
    value?.regionCode === path.value.at(-1) &&
    value?.regionVersion === version.value
  )
    return;
  active?.abort();
  active = undefined;
  loading.value = false;
  opened.value = false;
  version.value = undefined;
  error.value = undefined;
  available.value = [];
  path.value = [];
});

onBeforeUnmount(() => active?.abort());
</script>

<template>
  <div class="grid gap-2">
    <Space wrap>
      <strong>行政区域</strong>
      <Tag v-if="selection"
        >{{ selection.regionCode }} · {{ selection.regionVersion }}</Tag
      >
      <Button size="small" :disabled="loading" @click="start">{{
        selection ? '更换区域' : '选择区域'
      }}</Button>
      <Button v-if="selection" size="small" type="text" @click="clear"
        >清除区域</Button
      >
    </Space>
    <RegionCatalogSearch
      v-if="opened && version"
      :lookup="lookupImageCollectionRegions"
      :region-version="version"
      @select="chooseLookup"
    />
    <Space v-if="opened" wrap>
      <Select
        v-for="(items, index) in available"
        :key="index"
        :value="path[index]"
        :options="
          items.map((item) => ({
            label: `${item.label} · ${item.code}`,
            value: item.code,
          }))
        "
        :aria-label="`行政区划第 ${index + 1} 级`"
        :placeholder="index === 0 ? '选择省级区域' : '选择下级区域'"
        class="min-w-40"
        option-filter-prop="label"
        show-search
        @change="(value: unknown) => choose(index, value)"
      />
      <small v-if="loading" role="status">正在加载区划…</small>
      <small
        v-else-if="!error && available.length === 1 && !available[0]?.length"
        >此部署未提供可用区划。</small
      >
    </Space>
    <Alert
      v-if="error"
      show-icon
      type="warning"
      :message="
        error === 403
          ? '无权查看采集区划'
          : error === 409
            ? '行政区划版本已更新，请重新选择区域。'
            : '无法读取行政区划，请重试。'
      "
    />
  </div>
</template>
