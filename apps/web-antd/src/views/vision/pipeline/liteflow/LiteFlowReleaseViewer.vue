<script setup lang="ts">
import type { TemplateDrafts } from '../use-template-drafts';

import { computed, nextTick, ref } from 'vue';

import { Eye } from '@vben/icons';

import { Button } from 'ant-design-vue';

import { $t } from '#/locales';

import LiteFlowCanvas from './LiteFlowCanvas.vue';

const props = defineProps<{ drafts: TemplateDrafts; locked: boolean }>();
const release = computed(() => props.drafts.releaseCanvas);
const version = computed(() =>
  props.drafts.versions.find(
    (row) => row.releaseId === release.value?.releaseId,
  ),
);
const options = ref<HTMLElement>();
function collapse() {
  const selected = options.value?.querySelector<HTMLButtonElement>(
    'button[aria-pressed="true"]',
  );
  props.drafts.closeCanvas();
  void nextTick(() => selected?.focus());
}
</script>

<template>
  <section class="viewer">
    <div class="row">
      <h3><Eye :size="16" />{{ $t('liteflow.published') }}</h3>
      <Button
        v-if="release"
        data-testid="lf-release-close"
        type="link"
        :disabled="locked"
        @click="collapse"
      >
        {{ $t('liteflow.collapse') }}
      </Button>
    </div>
    <div ref="options" class="row options">
      <Button
        v-for="item in drafts.versions"
        :key="item.releaseId"
        :data-testid="`lf-release-${item.releaseId}`"
        :disabled="locked"
        :aria-pressed="item.releaseId === release?.releaseId"
        :title="item.releaseId"
        @click="drafts.viewRelease(item.releaseId)"
      >
        {{ item.templateName }} v{{ item.revision }} ·
        {{ $t(item.current ? 'liteflow.current' : 'liteflow.history') }}
      </Button>
    </div>
    <template v-if="release">
      <p class="hint">
        {{ $t('liteflow.readonly') }} · {{ release.templateName }} v{{
          release.revision
        }}
        · {{ release.releaseId }}
      </p>
      <LiteFlowCanvas
        :key="release.releaseId"
        :document="release"
        :plugin-version="version?.pluginVersion"
        locked
      />
    </template>
  </section>
</template>
<style scoped>
.viewer {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 0.625rem;
  min-width: 0;
}

.row,
h3 {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
  align-items: center;
}

h3 {
  margin: 0;
  font-size: 0.9375rem;
  font-weight: 600;
}

.options :deep(.ant-btn) {
  max-width: 100%;
  height: auto;
  min-height: 2rem;
  overflow-wrap: anywhere;
  white-space: normal;
}

.options [aria-pressed='true'] {
  color: hsl(var(--primary));
  border-color: currentcolor;
}

.hint {
  margin: 0;
  font-size: 0.8125rem;
  line-height: 1.6;
  color: hsl(var(--muted-foreground));
}
</style>
