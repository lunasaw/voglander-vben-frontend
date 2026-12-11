<script lang="ts" setup>
import type { ImageApi } from '#/api/image';

import { computed, onBeforeUnmount, ref, watch } from 'vue';

import { Alert, Button, Space, Tag } from 'ant-design-vue';

import {
  getImageCollectionRegions,
  lookupImageCollectionRegions,
} from '#/api/image';
import RegionCatalogPicker from '#/components/RegionCatalogPicker.vue';

import { collectionRegionErrorStatus } from '../data';

const props = defineProps<{ bindingCatalog?: { identity?: string } }>();
const verifiedIdentity = ref<string>();
function matches(identity?: string) {
  return !props.bindingCatalog || (!!identity && identity === props.bindingCatalog.identity);
}
const lookup: typeof lookupImageCollectionRegions = async (params, signal) => {
  const result = await lookupImageCollectionRegions(params, signal);
  if (!matches(result.catalogIdentity)) {
    if (!signal.aborted) {
      rows.value = [];
      path.value = [];
      error.value = 409;
    }
    throw new Error('目录身份不一致，请刷新后重新确认');
  }
  return result;
};

const selection = defineModel<ImageApi.CollectionRegionSelection>();
const path = ref<ImageApi.CollectionRegion[]>([]);
const rows = ref<ImageApi.CollectionRegion[]>([]);
const version = ref<string>();
const query = ref('');
const opened = ref(false);
const loading = ref(false);
const error = ref<number | 'unknown'>();
const label = ref('');
let active: AbortController | undefined;
let labelSelection: ImageApi.CollectionRegionSelection | undefined;
const scope = computed(() => path.value.at(-1));
const visibleRows = computed(() => {
  const term = query.value.trim().toLocaleLowerCase();
  return term
    ? rows.value.filter(
        (row) =>
          row.code.includes(term) ||
          row.label.toLocaleLowerCase().includes(term),
      )
    : rows.value;
});

function resetRequest() {
  active?.abort();
  active = undefined;
  loading.value = false;
}

async function load(parentCode?: string) {
  resetRequest();
  const request = new AbortController();
  active = request;
  loading.value = true;
  error.value = undefined;
  try {
    const page = await getImageCollectionRegions(
      { parentCode, regionVersion: version.value },
      request.signal,
    );
    if (active !== request) return;
    if (
      !matches(page.catalogIdentity) ||
      !page.regionVersion ||
      (version.value && page.regionVersion !== version.value)
    ) {
      rows.value = [];
      path.value = [];
      verifiedIdentity.value = undefined;
      error.value = 409;
      return;
    }
    verifiedIdentity.value = page.catalogIdentity;
    version.value = page.regionVersion;
    rows.value = page.items;
  } catch (failure) {
    if (active === request && !request.signal.aborted)
      error.value = collectionRegionErrorStatus(failure);
  } finally {
    if (active === request) loading.value = false;
  }
}

function browse(nextPath: ImageApi.CollectionRegion[]) {
  resetRequest();
  path.value = nextPath;
  query.value = '';
  rows.value = [];
  error.value = undefined;
  const entry = scope.value;
  if (!entry || entry.hasChildren) void load(entry?.code);
}

function start() {
  verifiedIdentity.value = undefined;
  opened.value = true;
  version.value = undefined;
  browse([]);
}

function close() {
  resetRequest();
  opened.value = false;
  version.value = undefined;
  query.value = '';
  path.value = [];
  rows.value = [];
  error.value = undefined;
}

function chooseLookup(entry: ImageApi.CollectionRegion, regionVersion: string) {
  if (version.value !== regionVersion) return;
  browse([entry]);
}

function apply() {
  if (!matches(verifiedIdentity.value) || !scope.value || !version.value || error.value === 409) return;
  label.value = scope.value.label;
  labelSelection = {
    ...(props.bindingCatalog ? { catalogIdentity: verifiedIdentity.value } : {}),
    regionCode: scope.value.code,
    regionVersion: version.value,
  };
  selection.value = labelSelection;
  close();
}

function clear() {
  close();
  label.value = '';
  labelSelection = undefined;
  selection.value = undefined;
}

watch(selection, (next) => {
  if (
    next?.regionCode !== labelSelection?.regionCode ||
    next?.regionVersion !== labelSelection?.regionVersion
  ) {
    label.value = '';
    labelSelection = undefined;
    close();
  }
});

onBeforeUnmount(resetRequest);
</script>

<template>
  <div class="grid gap-2" data-testid="image-region-control">
    <Space wrap>
      <strong>行政区域</strong>
      <Tag v-if="selection"
        >{{ label ? label + ' · ' : '' }}{{ selection.regionCode }} ·
        {{ selection.regionVersion }}</Tag
      >
      <Button
        size="small"
        data-testid="image-region-open"
        :aria-expanded="opened"
        @click="opened ? close() : start()"
        >{{ opened ? '收起区域' : selection ? '更换区域' : '选择区域' }}</Button
      >
      <Button v-if="selection" size="small" type="text" @click="clear"
        >清除区域</Button
      >
    </Space>
    <section v-if="opened" aria-label="行政区域筛选" class="region-card">
      <RegionCatalogPicker
        v-model:query="query"
        :busy="loading"
        :lookup="lookup"
        :path="path"
        :region-version="version"
        :rows="visibleRows"
        test-id-prefix="image-region"
        @back="(depth) => browse(path.slice(0, depth))"
        @browse="(entry) => browse([...path, entry])"
        @lookup-select="chooseLookup"
      />
      <small
        v-if="version && !loading && !error && !path.length && !rows.length"
      >
        此部署未提供可用区划。
      </small>
      <Alert
        v-if="error"
        show-icon
        type="warning"
        :message="
          error === 403
            ? '无权查看采集区划'
            : error === 409
              ? '行政区划版本已更新或目录身份不一致，请重新读取并确认区域。'
              : '无法读取行政区划，请重试。'
        "
      />
      <Space wrap>
        <Button
          type="primary"
          size="small"
          data-testid="image-region-apply"
          :disabled="!scope || !version || error === 409"
          @click="apply"
          >应用范围</Button
        >
        <Button
          v-if="error && error !== 403"
          size="small"
          @click="error === 409 ? start() : load(scope?.code)"
          >重新读取</Button
        >
        <Button size="small" type="text" @click="close">取消</Button>
      </Space>
    </section>
  </div>
</template>

<style scoped>
.region-card {
  display: grid;
  gap: 8px;
  min-width: 0;
  padding: 8px;
  border: 1px solid hsl(var(--border));
  border-radius: var(--radius, 8px);
}
</style>
