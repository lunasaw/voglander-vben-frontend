import type { FlowDraft } from '#/api/vision/plugin-flows';

import { computed, reactive, shallowRef } from 'vue';

function emptyDraft(): FlowDraft {
  return {
    deviceId: '',
    channelId: '',
    taskName: '',
    intervalSeconds: 10,
    graph: { nodes: [], edges: [] },
  };
}

export function useFlowEditor() {
  const draft = shallowRef(emptyDraft());
  const past = shallowRef<FlowDraft[]>([]);
  const future = shallowRef<FlowDraft[]>([]);
  const baseline = JSON.stringify(draft.value);
  let group: string | undefined;
  function finishInput() {
    group = undefined;
  }
  function update(change: Partial<FlowDraft>, input?: string) {
    const before = draft.value;
    const after = { ...before, ...change };
    if (JSON.stringify(before) === JSON.stringify(after)) return;
    if (!input || input !== group)
      past.value = [...past.value.slice(-49), before];
    group = input;
    future.value = [];
    draft.value = after;
  }
  function undo() {
    const previous = past.value.at(-1);
    if (!previous) return;
    finishInput();
    past.value = past.value.slice(0, -1);
    future.value = [...future.value, draft.value];
    draft.value = previous;
  }
  function redo() {
    const next = future.value.at(-1);
    if (!next) return;
    finishInput();
    future.value = future.value.slice(0, -1);
    past.value = [...past.value, draft.value];
    draft.value = next;
  }
  function reset() {
    finishInput();
    past.value = [];
    future.value = [];
    draft.value = emptyDraft();
  }
  return reactive({
    draft,
    update,
    undo,
    redo,
    reset,
    finishInput,
    canUndo: computed(() => past.value.length > 0),
    canRedo: computed(() => future.value.length > 0),
    dirty: computed(() => JSON.stringify(draft.value) !== baseline),
  });
}
