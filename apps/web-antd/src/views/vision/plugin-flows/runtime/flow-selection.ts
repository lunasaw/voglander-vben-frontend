import type { Ref } from 'vue';

import type {
  FlowGraph,
  FlowNode,
  FlowTaskDetail,
} from '#/api/vision/plugin-flows';

import { computed, ref } from 'vue';

import { $t } from '#/locales';

const names: Record<string, string> = {
  'zlm.getSnap': 'capture',
  'image.asset.store': 'store',
  'image.brightness': 'brightness',
  'image.contrast': 'contrast',
  'metric.threshold': 'threshold',
  'metric.reporter': 'report',
  'yolo.person': 'yolo',
  'person.confidence': 'confidence',
  'event.reporter': 'event',
};

export function nodeName(node: FlowNode) {
  return Object.hasOwn(names, node.kind)
    ? $t(`pluginFlow.${names[node.kind]}`)
    : node.pluginId;
}

export function stateColor(state: string) {
  switch (state) {
    case 'FAILED': {
      return 'error';
    }
    case 'UNAVAILABLE':
    case 'DEGRADED':
    case 'PARTIAL_COMPLETED':
    case 'RETRY_WAIT': {
      return 'warning';
    }
    case 'HEALTHY':
    case 'SUCCEEDED':
    case 'COMPLETED': {
      return 'success';
    }
    case 'RUNNING': {
      return 'processing';
    }
    default: {
      return 'default';
    }
  }
}

// Stored coordinates describe layout only. Walk the edges even if the service
// returned the nodes in a different order.
export function orderedNodes(graph: FlowGraph) {
  const { nodes, edges } = graph;
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const next = new Map(edges.map((e) => [e.from, e.to]));
  const targets = new Set(edges.map((e) => e.to));
  const result: FlowNode[] = [];
  let current = nodes.find((n) => !targets.has(n.id));
  while (current && !result.includes(current)) {
    result.push(current);
    current = byId.get(next.get(current.id) ?? '');
  }
  if (
    result.length !== nodes.length ||
    edges.length !== nodes.length - 1 ||
    next.size !== edges.length ||
    targets.size !== edges.length
  )
    throw new Error('Invalid saved graph');
  return result;
}

export function useFlowSelection(detail: Ref<FlowTaskDetail | undefined>) {
  const nodeId = ref('');
  const attempt = ref(0);
  const frameId = ref('');
  const invocationId = ref('');
  const nodes = computed(() =>
    detail.value ? orderedNodes(detail.value.graph) : [],
  );
  const binding = computed(() =>
    nodes.value.find((n) => n.id === nodeId.value),
  );
  const execution = computed(() =>
    detail.value?.executions.find(
      (e) => e.executionId === detail.value?.selectedExecutionId,
    ),
  );
  const attempts = computed(() => {
    const ids = new Set(detail.value?.records.map((r) => r.attempt));
    if (execution.value?.attempt) ids.add(execution.value.attempt);
    return [...ids].toSorted((a, b) => b - a);
  });
  const frames = computed(() => {
    const starts = new Map<string, number>();
    for (const record of detail.value?.records ?? []) {
      if (record.attempt === attempt.value)
        starts.set(
          record.frameId,
          Math.min(starts.get(record.frameId) ?? Infinity, record.startedAt),
        );
    }
    return [...starts.keys()].toSorted(
      (a, b) => (starts.get(b) ?? 0) - (starts.get(a) ?? 0),
    );
  });
  const records = computed(() =>
    (detail.value?.records ?? [])
      .filter((r) => r.attempt === attempt.value && r.frameId === frameId.value)
      .toSorted((a, b) => a.startedAt - b.startedAt),
  );
  const latest = computed(
    () => new Map(records.value.map((r) => [r.nodeId, r])),
  );
  function selectNode(id: string, invocation?: string) {
    nodeId.value = id;
    invocationId.value = invocation ?? latest.value.get(id)?.invocationId ?? '';
  }
  function chooseFrame(frame: string) {
    frameId.value = frame;
    selectNode(nodeId.value);
  }
  function chooseAttempt(value: number) {
    attempt.value = value;
    chooseFrame(frames.value[0] ?? '');
  }
  function reset() {
    nodeId.value = '';
    frameId.value = '';
    attempt.value = 0;
    invocationId.value = '';
  }
  function sync(previous: FlowTaskDetail | undefined, preferred?: FlowNode) {
    const sameTask =
      previous?.task.taskId === detail.value?.task.taskId &&
      previous?.task.releaseId === detail.value?.task.releaseId;
    const sameRun =
      sameTask &&
      previous?.selectedExecutionId === detail.value?.selectedExecutionId;
    const oldFrame = frameId.value;
    const oldRecord = invocationId.value;
    const nextNode =
      preferred ?? (sameTask ? binding.value : undefined) ?? nodes.value[0];
    if (!sameRun || !attempt.value)
      chooseAttempt(execution.value?.attempt ?? 0);
    else if (!oldFrame) chooseFrame(frames.value[0] ?? '');
    const preserved =
      sameRun &&
      records.value.some(
        (r) => r.invocationId === oldRecord && r.nodeId === nextNode?.id,
      );
    selectNode(nextNode?.id ?? '', preserved ? oldRecord : undefined);
    return Boolean(
      sameRun &&
      ((oldFrame && !frames.value.includes(oldFrame)) ||
        (oldRecord && !preserved)),
    );
  }
  return {
    attempt,
    attempts,
    binding,
    chooseAttempt,
    chooseFrame,
    execution,
    frameId,
    frames,
    invocationId,
    latest,
    nodeId,
    nodes,
    records,
    reset,
    selectNode,
    sync,
  };
}
