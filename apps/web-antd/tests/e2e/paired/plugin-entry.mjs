import { createApp, h, ref } from 'vue';

import '@vben/styles';

import PluginEvidencePanel from '#/views/vision/plugin-events/PluginEvidencePanel.vue';
import PluginTaskEvents from '#/views/vision/plugin-events/PluginTaskEvents.vue';

// The plan page intentionally has no execution adapter. Mount the actual
// authorized event components separately, as siblings with their real events.
const selected = ref();
const taskId = window.fixtureTask;
createApp({
  setup: () => () => [
    h(PluginTaskEvents, {
      taskId,
      onSelectEvent: (row) => (selected.value = row),
      onScopeUnavailable: () => (selected.value = undefined),
    }),
    selected.value &&
      h(PluginEvidencePanel, {
        taskId,
        eventCursor: selected.value.cursor,
        eventId: selected.value.eventId,
      }),
  ],
}).mount('#app');
