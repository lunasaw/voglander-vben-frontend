<script setup lang="ts">
import type { FlowGraph, FlowPlugin } from '#/api/vision/plugin-flows';

import { computed } from 'vue';

import { Check, Plus } from '@vben/icons';

import { iconFor, portLabel, t } from './labels';

const props = defineProps<{
  plugins: FlowPlugin[];
  graph: FlowGraph;
  locked: boolean;
}>();
const emit = defineEmits<{
  add: [plugin: FlowPlugin];
  drag: [event: PointerEvent, plugin: FlowPlugin];
}>();
const groups = computed(() => {
  const unique = new Map(props.plugins.map((p) => [p.pluginId, p]));
  const items = [...unique].map(([id, fallback]) => {
    const versions = props.plugins.filter((p) => p.pluginId === id);
    const plugin = versions.find((p) => p.available) ?? fallback;
    return {
      plugin,
      added: props.graph.nodes.some((node) => node.pluginId === id),
      reasons: versions
        .filter((p) => !p.available && p.reason)
        .map((p) => `${p.version} · ${p.reason}`),
    };
  });
  return [
    {
      title: t('sourceGroup'),
      items: items.filter(
        ({ plugin: p }) => p.category === 'SOURCE' || p.category === 'STORAGE',
      ),
    },
    {
      title: t('analysisGroup'),
      items: items.filter(
        ({ plugin: p }) => p.category === 'ANALYSIS' || p.category === 'FILTER',
      ),
    },
    {
      title: t('outputGroup'),
      items: items.filter(({ plugin: p }) => p.category === 'OUTPUT'),
    },
  ].filter((g) => g.items.length > 0);
});
</script>
<template>
  <section
    data-testid="flow-catalog"
    :aria-label="t('library')"
    class="library"
  >
    <div v-for="group in groups" :key="group.title">
      <h4>{{ group.title }}</h4>
      <div
        v-for="{ plugin, added, reasons } in group.items"
        :key="plugin.pluginId"
      >
        <button
          type="button"
          :data-testid="`flow-add-${plugin.pluginId}`"
          :disabled="
            locked || added || !plugin.available || graph.nodes.length >= 12
          "
          :aria-label="`${added ? t('added') : t('add')} ${plugin.name}`"
          class="plugin"
          :data-category="plugin.category"
          :title="`${plugin.name} · ${plugin.version}`"
          @pointerdown="emit('drag', $event, plugin)"
          @click="emit('add', plugin)"
        >
          <span class="symbol"><component :is="iconFor(plugin.kind)" :size="17" /></span>
          <span class="identity"><strong>{{ plugin.name }}</strong>
            <small>{{
                [portLabel(plugin.input), portLabel(plugin.output)]
                  .filter(Boolean)
                  .join(' → ')
              }}
              · {{ plugin.version }}</small>
          </span>
          <Check v-if="added" :size="15" /><Plus
            v-else-if="plugin.available"
            :size="15"
          />
        </button>
        <small v-for="reason in reasons" :key="reason" class="reason">{{
          reason
        }}</small>
      </div>
    </div>
  </section>
</template>
<style scoped>
.library {
  display: grid;
  gap: 8px;
  align-content: start;
  padding: 12px 8px;
  overflow: auto;
}

h4 {
  margin: 0 8px 4px;
  font-size: 12px;
  font-weight: 500;
  color: hsl(var(--muted-foreground));
}

.plugin {
  display: flex;
  gap: 9px;
  align-items: center;
  width: 100%;
  padding: 4px 8px;
  text-align: left;
  touch-action: pan-y;
  cursor: grab;
  user-select: none;
  border-radius: 8px;
}

.plugin:enabled:hover,
.plugin:enabled:active {
  color: hsl(var(--primary));
  background: hsl(var(--primary) / 8%);
}

.plugin:disabled {
  color: hsl(var(--muted-foreground));
  cursor: default;
}

.plugin:disabled .symbol {
  filter: grayscale(1);
}

.identity {
  flex: 1;
  min-width: 0;
  overflow-wrap: anywhere;
}

strong {
  display: block;
  font-size: 14px;
  font-weight: 500;
  line-height: 1.4;
}

small {
  display: block;
  font-size: 12px;
  line-height: 1.5;
  color: hsl(var(--muted-foreground));
}

.reason {
  margin: 0 8px 5px;
  overflow-wrap: anywhere;
}

.plugin:focus-visible {
  outline: 2px solid hsl(var(--ring));
  outline-offset: -2px;
}
</style>
