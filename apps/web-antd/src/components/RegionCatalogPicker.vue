<script setup lang="ts">
import type { RegionCatalogEntry, RegionLookup } from '#/api/region-catalog';

import RegionCatalogSearch from './RegionCatalogSearch.vue';

defineProps<{
  busy?: boolean;
  lookup: RegionLookup;
  next?: boolean;
  path: RegionCatalogEntry[];
  regionVersion?: string;
  rows: RegionCatalogEntry[];
  testIdPrefix: string;
}>();

const query = defineModel<string>('query', { required: true });
const emit = defineEmits<{
  back: [depth: number];
  browse: [entry: RegionCatalogEntry];
  lookupSelect: [entry: RegionCatalogEntry, regionVersion: string];
  more: [];
}>();
</script>

<template>
  <div class="region-picker" data-testid="shared-region-catalog-picker">
    <RegionCatalogSearch
      v-if="regionVersion"
      :lookup="lookup"
      :region-version="regionVersion"
      @select="(entry, version) => emit('lookupSelect', entry, version)"
    />
    <nav class="picker-path" aria-label="当前行政区层级">
      <button
        type="button"
        data-testid="region-picker-root"
        :aria-current="path.length === 0 ? 'location' : undefined"
        @click="emit('back', 0)"
      >
        全部
      </button>
      <button
        v-for="(part, index) in path"
        :key="part.code"
        type="button"
        :aria-current="index === path.length - 1 ? 'location' : undefined"
        @click="emit('back', index + 1)"
      >
        {{ part.label }}
      </button>
    </nav>
    <input
      v-if="path.at(-1)?.hasChildren !== false"
      v-model="query"
      type="search"
      placeholder="按名称或编码筛选"
      aria-label="筛选本级行政区"
      class="picker-filter"
    />
    <div class="picker-rows" :aria-busy="!!busy">
      <button
        v-for="region in rows"
        :key="region.code"
        type="button"
        :data-testid="`${testIdPrefix}-${region.code}`"
        @click="emit('browse', region)"
      >
        {{ region.label }}
        <small>{{ region.code }}{{ region.hasChildren ? ' ›' : '' }}</small>
      </button>
      <small v-if="busy" role="status">加载行政区域…</small>
      <small v-else-if="query && !rows.length" role="status"
        >本级未找到匹配的行政区。</small
      >
      <button v-if="next" type="button" :disabled="busy" @click="emit('more')">
        更多
      </button>
    </div>
  </div>
</template>

<style scoped>
.region-picker {
  display: grid;
  gap: 7px;
  min-width: 0;
}
.picker-path {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}
.picker-path button,
.picker-rows button,
.picker-filter {
  padding: 5px 7px;
  border: 1px solid hsl(var(--border));
  border-radius: 5px;
  background: hsl(var(--background));
  color: hsl(var(--foreground));
}
.picker-path button[aria-current='location'] {
  background: hsl(var(--muted));
  font-weight: 650;
}
.picker-path button:focus-visible,
.picker-rows button:focus-visible,
.picker-filter:focus-visible {
  outline: 2px solid hsl(var(--ring));
  outline-offset: 1px;
}
.picker-rows {
  display: grid;
  gap: 3px;
  min-width: 0;
  max-height: 14rem;
  overflow: auto;
  padding: 2px;
}
.picker-rows button {
  text-align: start;
  overflow-wrap: anywhere;
}
.picker-rows button:hover {
  background: hsl(var(--accent));
}
.picker-rows small {
  color: hsl(var(--muted-foreground));
}
.picker-rows button small {
  margin-inline-start: 5px;
}
.picker-filter {
  width: 100%;
}
</style>
