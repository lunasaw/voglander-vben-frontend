<script setup lang="ts">
import type { LabelFields } from './use-task-labels';

import { Button, Input } from 'ant-design-vue';

import { $t } from '#/locales';

const props = defineProps<{ fields: LabelFields; locked: boolean }>();

function add(event: KeyboardEvent) {
  if (props.locked || event.isComposing) return;
  event.preventDefault();
  props.fields.add();
}
</script>

<template>
  <div class="grid min-w-0 gap-4">
    <div>
      <label for="pipeline-group">{{ $t('pipeline.labels.group') }}</label>
      <Input
        id="pipeline-group"
        :value="fields.group"
        :disabled="locked"
        :status="fields.invalid === 'group' ? 'error' : undefined"
        :placeholder="$t('pipeline.labels.groupHint')"
        :aria-invalid="fields.invalid === 'group'"
        aria-describedby="pipeline-group-help"
        @update:value="fields.change('group', $event)"
      />
      <p
        id="pipeline-group-help"
        class="mt-1 text-sm"
        :class="
          fields.invalid === 'group'
            ? 'text-destructive'
            : 'text-muted-foreground'
        "
        :role="fields.invalid === 'group' ? 'alert' : undefined"
      >
        {{ $t('pipeline.labels.groupRule') }}
      </p>
    </div>
    <div>
      <div class="mb-1.5 flex items-center justify-between">
        <label for="pipeline-tag">{{ $t('pipeline.labels.tag') }}</label>
        <span class="text-muted-foreground text-sm tabular-nums">
          {{ fields.tags.length }} / 8
        </span>
      </div>
      <div class="flex gap-2">
        <Input
          id="pipeline-tag"
          class="min-w-0"
          :value="fields.tag"
          :disabled="locked"
          :status="
            fields.invalid && fields.invalid !== 'group' ? 'error' : undefined
          "
          :placeholder="$t('pipeline.labels.tagHint')"
          :aria-invalid="fields.invalid === 'tag' || fields.invalid === 'limit'"
          aria-describedby="pipeline-tag-help"
          @update:value="fields.change('tag', $event)"
          @press-enter="add"
        />
        <Button :disabled="locked || !fields.tag" @click="fields.add">
          {{ $t('pipeline.labels.add') }}
        </Button>
      </div>
      <p
        id="pipeline-tag-help"
        class="mt-1 text-sm"
        :class="
          fields.invalid && fields.invalid !== 'group'
            ? 'text-destructive'
            : 'text-muted-foreground'
        "
        :role="
          fields.invalid && fields.invalid !== 'group' ? 'alert' : undefined
        "
      >
        {{
          $t(
            fields.invalid === 'limit'
              ? 'pipeline.labels.limit'
              : 'pipeline.labels.tagRule',
          )
        }}
      </p>
      <ul v-if="fields.tags.length" class="mt-2 flex flex-wrap gap-2">
        <li
          v-for="(tag, index) in fields.tags"
          :key="tag"
          class="chip"
          data-testid="task-label"
        >
          <span>{{ tag }}</span>
          <button
            type="button"
            :aria-label="$t('pipeline.labels.remove', { tag })"
            :disabled="locked"
            @click="fields.remove(index)"
          >
            ×
          </button>
        </li>
      </ul>
    </div>
    <div v-if="fields.group || fields.tag || fields.tags.length">
      <Button
        type="link"
        class="!px-0"
        :disabled="locked"
        @click="fields.reset()"
      >
        {{ $t('pipeline.labels.clear') }}
      </Button>
    </div>
  </div>
</template>

<style scoped>
label {
  display: block;
  font-weight: 500;
}

label[for='pipeline-group'] {
  margin-bottom: 0.375rem;
}

.chip {
  display: inline-flex;
  gap: 0.25rem;
  align-items: center;
  max-width: 100%;
  padding-inline-start: 0.625rem;
  overflow-wrap: anywhere;
  background: hsl(var(--muted));
  border-radius: var(--radius);
}

.chip button {
  flex: none;
  width: 2rem;
  height: 2rem;
  font-size: 1.125rem;
  border-radius: inherit;
}

.chip button:hover,
.chip button:active {
  color: hsl(var(--destructive));
  background: hsl(var(--destructive) / 10%);
}
</style>
