<script setup lang="ts">
import type { TaskFilter } from '#/api/vision/pipeline-tasks';

import { ref } from 'vue';

import { Button, Checkbox, Input, Select } from 'ant-design-vue';

import { $t } from '#/locales';

import { validText } from './use-task-labels';

const props = defineProps<{
  busy: boolean;
  releases: { label: string; value: string }[];
}>();
const emit = defineEmits<{ query: [filter: TaskFilter] }>();
const group = ref('');
const ungrouped = ref(false);
const tag = ref('');
const release = ref<string>();
const invalid = ref<'group' | 'tag'>();

function query() {
  if (props.busy) return;
  invalid.value = undefined;
  if (!ungrouped.value && !validText(group.value, 32)) invalid.value = 'group';
  else if (!validText(tag.value, 20)) invalid.value = 'tag';
  if (invalid.value) {
    document
      .querySelector<HTMLElement>(`#pipeline-filter-${invalid.value}`)
      ?.focus();
    return;
  }
  const filter: TaskFilter = {};
  if (ungrouped.value) filter.groupName = '';
  else if (group.value.trim()) filter.groupName = group.value.trim();
  if (tag.value.trim()) filter.tag = tag.value.trim();
  if (release.value) filter.releaseId = release.value;
  emit('query', filter);
}

function reset() {
  group.value = '';
  ungrouped.value = false;
  tag.value = '';
  release.value = undefined;
  query();
}
</script>

<template>
  <form class="filter-grid" @submit.prevent="query">
    <div>
      <label for="pipeline-filter-group">{{
        $t('pipeline.labels.filterGroup')
      }}</label>
      <Input
        id="pipeline-filter-group"
        v-model:value="group"
        :disabled="busy || ungrouped"
        allow-clear
        :placeholder="$t('pipeline.labels.anyGroup')"
        :status="invalid === 'group' ? 'error' : undefined"
        @change="invalid = undefined"
      />
    </div>
    <div>
      <label for="pipeline-filter-tag">{{
        $t('pipeline.labels.filterTag')
      }}</label>
      <Input
        id="pipeline-filter-tag"
        v-model:value="tag"
        :disabled="busy"
        allow-clear
        :placeholder="$t('pipeline.labels.anyTag')"
        :status="invalid === 'tag' ? 'error' : undefined"
        @change="invalid = undefined"
      />
    </div>
    <div>
      <label for="pipeline-filter-release">{{
        $t('pipeline.labels.filterRelease')
      }}</label>
      <Select
        id="pipeline-filter-release"
        v-model:value="release"
        class="w-full"
        :options="releases"
        :disabled="busy"
        :placeholder="$t('pipeline.labels.anyRelease')"
        show-search
        option-filter-prop="label"
        allow-clear
      />
    </div>
    <div class="flex flex-wrap items-center gap-2 sm:col-span-full">
      <Checkbox
        v-model:checked="ungrouped"
        :disabled="busy"
        @change="invalid = undefined"
      >
        {{ $t('pipeline.labels.onlyUngrouped') }}
      </Checkbox>
      <Button
        class="ms-auto"
        :disabled="busy"
        data-testid="organize-reset"
        @click="reset"
      >
        {{ $t('pipeline.labels.reset') }}
      </Button>
      <Button
        type="primary"
        html-type="submit"
        :disabled="busy"
        data-testid="organize-search"
      >
        {{ $t('pipeline.labels.search') }}
      </Button>
    </div>
    <p v-if="invalid" class="text-destructive col-span-full" role="alert">
      {{
        $t(
          invalid === 'group'
            ? 'pipeline.labels.groupRule'
            : 'pipeline.labels.tagRule',
        )
      }}
    </p>
  </form>
</template>

<style scoped>
.filter-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 0.75rem;
  padding-block: 1rem;
}

.filter-grid label[for] {
  display: block;
  margin-bottom: 0.375rem;
  font-weight: 500;
}

@media (min-width: 640px) {
  .filter-grid {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}
</style>
