import type { FlowDocument, FlowNode, NodeId } from '#/api/vision/liteflow';

import { computed, reactive, ref, shallowRef } from 'vue';

import { stableFingerprint } from '#/views/image/shared/idempotent-submit';

import {
  canLink,
  complete,
  content,
  link,
  maxX,
  maxY,
  order,
  plugins,
  position,
  validGraph,
} from './graph';

export function useGraphEditor() {
  const document = shallowRef<FlowDocument>();
  const baseline = shallowRef<FlowDocument>();
  const past = shallowRef<FlowDocument[]>([]);
  const future = shallowRef<FlowDocument[]>([]);
  const interacting = ref(false);
  let group: string | undefined;
  function finishInput() {
    group = undefined;
  }
  function reset(graph?: FlowDocument) {
    baseline.value = graph && content(graph);
    document.value = baseline.value;
    past.value = [];
    future.value = [];
    interacting.value = false;
    finishInput();
  }
  function change(next: Partial<FlowDocument>, input?: string) {
    const previous = document.value;
    if (!previous) return;
    const value = { ...previous, ...next };
    if (stableFingerprint(value) === stableFingerprint(previous)) return;
    if (!input || input !== group)
      past.value = [...past.value.slice(-49), previous];
    group = input;
    document.value = value;
    future.value = [];
  }
  function undo() {
    const before = past.value.at(-1);
    if (!before || !document.value) return;
    finishInput();
    future.value = [...future.value, document.value];
    past.value = past.value.slice(0, -1);
    document.value = before;
  }
  function redo() {
    const next = future.value.at(-1);
    if (!next || !document.value) return;
    finishInput();
    past.value = [...past.value, document.value];
    future.value = future.value.slice(0, -1);
    document.value = next;
  }
  function add(id: NodeId) {
    const doc = document.value;
    if (!doc || doc.nodes.some((n) => n.id === id)) return;
    const { kind, threshold } = plugins[id];
    const index = order.filter(
      (key) =>
        order.indexOf(key) < order.indexOf(id) &&
        doc.nodes.some((n) => n.id === key),
    ).length;
    const node: FlowNode = {
      id,
      kind,
      ...position(index),
      config: threshold === undefined ? {} : { confidenceMin: threshold },
    };
    const nodes = [...doc.nodes];
    // Insert into an existing row without overwriting a manually positioned node.
    if (nodes.some((n) => n.x === node.x && n.y === node.y)) {
      for (let i = index; i < nodes.length; i++) {
        const item = nodes[i];
        if (item && item.y === node.y && item.x === position(i).x)
          nodes[i] = { ...item, ...position(i + 1) };
      }
      while (nodes.some((n) => n.x === node.x && n.y === node.y)) node.y += 144;
    }
    nodes.splice(index, 0, node);
    change({ nodes });
  }
  function remove(id: NodeId) {
    const doc = document.value;
    if (doc)
      change({
        nodes: doc.nodes.filter((n) => n.id !== id),
        edges: doc.edges.filter((e) => e.from !== id && e.to !== id),
      });
  }
  function connect(from: NodeId, to: NodeId) {
    const doc = document.value;
    const edge = link(from, to);
    if (!doc || !edge || !canLink(doc, from, to)) return false;
    change({
      edges: [...doc.edges, edge].toSorted(
        (a, b) => order.indexOf(a.from) - order.indexOf(b.from),
      ),
    });
    return true;
  }
  function disconnect(from: NodeId, to: NodeId) {
    const doc = document.value;
    if (doc)
      change({
        edges: doc.edges.filter((e) => e.from !== from || e.to !== to),
      });
  }
  function move(id: NodeId, x: number, y: number) {
    if (!document.value || !Number.isFinite(x) || !Number.isFinite(y)) return;
    change({
      nodes: document.value.nodes.map((n) =>
        n.id === id
          ? {
              ...n,
              x: Math.max(0, Math.min(maxX, Math.round(x))),
              y: Math.max(0, Math.min(maxY, Math.round(y))),
            }
          : n,
      ),
    });
  }
  function layout() {
    if (document.value)
      change({
        nodes: document.value.nodes.map((n, i) => ({ ...n, ...position(i) })),
      });
  }
  function threshold(id: NodeId, value: null | number) {
    if (!document.value || plugins[id].threshold === undefined) return;
    change(
      {
        nodes: document.value.nodes.map((n) =>
          n.id === id
            ? { ...n, config: { confidenceMin: value ?? undefined } }
            : n,
        ),
      },
      id,
    );
  }

  return reactive({
    add,
    remove,
    move,
    connect,
    disconnect,
    layout,
    threshold,
    undo,
    redo,
    reset,
    finishInput,
    interacting,
    setInteracting: (value: boolean) => {
      interacting.value = value;
    },
    document,
    baseline,
    rename: (templateName: string) => change({ templateName }, 'name'),
    dirty: computed(
      () =>
        stableFingerprint(document.value) !== stableFingerprint(baseline.value),
    ),
    canUndo: computed(() => past.value.length > 0),
    canRedo: computed(() => future.value.length > 0),
    complete: computed(() => !!document.value && complete(document.value)),
    valid: computed(() => !!document.value && validGraph(document.value)),
  });
}
export type GraphEditor = ReturnType<typeof useGraphEditor>;
