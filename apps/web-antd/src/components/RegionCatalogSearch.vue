<script setup lang="ts">
import type {
  RegionCatalogEntry,
  RegionLookup,
  RegionLookupResult,
  RegionLookupSource,
} from '#/api/region-catalog';

import { onBeforeUnmount, ref, watch } from 'vue';

const props = defineProps<{ lookup: RegionLookup; regionVersion?: string }>();
const emit = defineEmits<{
  select: [entry: RegionCatalogEntry, regionVersion: string];
}>();

const query = ref('');
const busy = ref(false);
const result = ref<RegionLookupResult>();
const error = ref('');
let active: AbortController | undefined;

function reset() {
  active?.abort();
  active = undefined;
  busy.value = false;
  result.value = undefined;
  error.value = '';
}

async function search(source: RegionLookupSource, canonicalCode?: string) {
  const q = source === 'amap' ? canonicalCode : query.value.trim();
  if (!q) return;
  reset();
  const controller = new AbortController();
  active = controller;
  const regionVersion = props.regionVersion;
  busy.value = true;
  try {
    const matched = await props.lookup(
      { q, regionVersion, source },
      controller.signal,
    );
    if (active !== controller) return;
    if (
      !matched.regionVersion ||
      (regionVersion && matched.regionVersion !== regionVersion)
    ) {
      error.value = '行政区划版本已更新，请重新打开区划后再搜索。';
      return;
    }
    result.value = matched;
  } catch (failure) {
    if (active !== controller) return;
    const response = (
      failure as
        | {
            response?: { data?: { code?: string | number }; status?: number };
            status?: number;
          }
        | undefined
    )?.response;
    const status =
      response?.status ?? (failure as { status?: number } | undefined)?.status;
    const code = Number(
      response?.data?.code ??
        (failure as { code?: number | string } | undefined)?.code,
    );
    error.value =
      status === 409 || code === 409
        ? '行政区划版本已更新，请重新打开区划后再搜索。'
        : status === 403 || code === 403 || code === 710018
          ? '无权搜索行政区划。'
          : '行政区划搜索暂时不可用，可继续按层级浏览。';
  } finally {
    if (active === controller) busy.value = false;
  }
}

function choose(entry: RegionCatalogEntry) {
  if (!result.value) return;
  emit('select', entry, result.value.regionVersion);
  query.value = '';
  reset();
}

watch([query, () => props.regionVersion], reset, { flush: 'sync' });
onBeforeUnmount(reset);
</script>

<template>
  <div class="grid gap-2">
    <form class="flex flex-wrap gap-2" @submit.prevent="search('offline')">
      <input
        v-model="query"
        aria-label="搜索全部行政区"
        placeholder="全区搜索：名称或行政编码"
        class="min-w-0 flex-1 rounded border bg-background px-2 py-1"
        maxlength="60"
        type="search"
      />
      <button
        type="submit"
        class="rounded border px-2 py-1"
        :disabled="busy || !query.trim()"
      >
        查找
      </button>
    </form>
    <small v-if="busy" role="status">正在查询行政区划…</small>
    <small v-else-if="error" role="alert">{{ error }}</small>
    <template v-else-if="result">
      <div v-if="result.items.length" class="grid max-h-36 gap-1 overflow-auto">
        <div v-for="entry in result.items" :key="entry.code" class="flex gap-1">
          <button
            :data-testid="`region-catalog-result-${entry.code}`"
            type="button"
            class="flex-1 rounded border px-2 py-1 text-left"
            @click="choose(entry)"
          >
            {{ entry.label }} · {{ entry.code }}
          </button>
          <button
            v-if="result.providerStatus === 'NOT_REQUESTED'"
            :aria-label="`在线核对 ${entry.label}`"
            type="button"
            class="shrink-0 rounded border px-2 py-1"
            @click="search('amap', entry.code)"
          >
            {{ entry.hasChildren ? '核对下级' : '在线核对' }}
          </button>
        </div>
      </div>
      <div class="flex flex-wrap items-center gap-2">
        <small
          v-if="
            result.providerStatus === 'DISABLED' ||
            result.providerStatus === 'UNAVAILABLE'
          "
          role="status"
        >
          在线辅助不可用，仍使用本地目录。
        </small>
        <small v-if="!result.items.length" role="status"
          >未找到匹配行政区。</small
        >
      </div>
    </template>
  </div>
</template>
