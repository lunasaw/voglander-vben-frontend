import type {
  FlowCatalog,
  FlowDraft,
  FlowEdge,
  FlowGraph,
  FlowNode,
  FlowParameter,
  FlowPlugin,
} from '#/api/vision/plugin-flows';

export const starters = {
  capture: ['zlm.getSnap', 'image.asset.store'],
  metric: [
    'zlm.getSnap',
    'image.asset.store',
    'image.brightness',
    'metric.threshold',
    'metric.reporter',
  ],
  person: [
    'zlm.getSnap',
    'image.asset.store',
    'yolo.person',
    'person.confidence',
    'event.reporter',
  ],
};
export type Starter = keyof typeof starters;
export type Problem = {
  code:
    | 'binding'
    | 'channel'
    | 'disconnected'
    | 'duplicate'
    | 'empty'
    | 'interval'
    | 'name'
    | 'parameter'
    | 'port'
    | 'source'
    | 'terminal';
  field?: 'channel' | 'interval' | 'name';
  nodeId?: string;
};
const nodeIds = new Map([
  ['event.reporter', 'event'],
  ['image.asset.store', 'store'],
  ['image.brightness', 'brightness'],
  ['image.contrast', 'contrast'],
  ['metric.reporter', 'report'],
  ['metric.threshold', 'threshold'],
  ['person.confidence', 'confidence'],
  ['yolo.person', 'yolo'],
  ['zlm.getSnap', 'source'],
]);
export function position(index: number) {
  return { x: 48 + 238 * index, y: 96 };
}
export function makeNode(p: FlowPlugin, index: number): FlowNode {
  const { kind, pluginId, version, instanceId } = p;
  const config: FlowNode['config'] = {};
  for (const param of p.parameters) config[param.key] = param.defaultValue;
  return {
    id: nodeIds.get(kind) ?? `step${index + 1}`,
    kind,
    pluginId,
    version,
    instanceId,
    config,
    ...position(index),
  };
}
export function binding(plugins: FlowPlugin[], node?: FlowNode) {
  return (
    node &&
    plugins.find(
      (p) =>
        p.pluginId === node.pluginId &&
        p.kind === node.kind &&
        p.version === node.version &&
        p.instanceId === node.instanceId,
    )
  );
}
export function moveNode(
  graph: FlowGraph,
  id: string,
  x: number,
  y: number,
): FlowGraph {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return graph;
  return {
    ...graph,
    nodes: graph.nodes.map((node) =>
      node.id === id
        ? {
            ...node,
            x: Math.min(4096, Math.max(0, Math.round(x))),
            y: Math.min(2400, Math.max(0, Math.round(y))),
          }
        : node,
    ),
  };
}

export function connect(
  graph: FlowGraph,
  plugins: FlowPlugin[],
  from: string,
  to: string,
): FlowEdge | undefined {
  const source = binding(
    plugins,
    graph.nodes.find((n) => n.id === from),
  );
  const target = binding(
    plugins,
    graph.nodes.find((n) => n.id === to),
  );
  if (
    !source?.available ||
    !target?.available ||
    !source.output ||
    source.output !== target.input ||
    graph.edges.some((e) => e.from === from || e.to === to)
  )
    return undefined;
  // Following the destination chain must never reach our source or an existing cycle.
  const seen = new Set([from]);
  let cursor: string | undefined = to;
  const next = new Map(graph.edges.map((e) => [e.from, e.to]));
  while (cursor) {
    if (seen.has(cursor)) return undefined;
    seen.add(cursor);
    cursor = next.get(cursor);
  }
  return { from, to, fromPort: source.output, toPort: target.input };
}
export function validParam(param: FlowParameter, value?: number) {
  return (
    value !== undefined &&
    Number.isFinite(value) &&
    value >= param.min &&
    value <= param.max
  );
}
export function rebind(graph: FlowGraph, node: FlowNode, p: FlowPlugin) {
  const next = makeNode(p, 0);
  for (const param of p.parameters) {
    const value = node.config[param.key];
    if (value !== undefined && validParam(param, value))
      next.config[param.key] = value;
  }
  return {
    nodes: graph.nodes.map((n) =>
      n.id === node.id ? { ...next, id: n.id, x: n.x, y: n.y } : n,
    ),
    edges: graph.edges.filter(
      (e) =>
        (e.from !== node.id || e.fromPort === p.output) &&
        (e.to !== node.id || e.toPort === p.input),
    ),
  };
}

export function analyze(
  graph: FlowGraph,
  plugins: FlowPlugin[],
): { order: string[]; problem?: Problem } {
  const { nodes, edges } = graph;
  const order: string[] = [];
  const fail = (code: Problem['code'], nodeId?: string) => ({
    order,
    problem: { code, nodeId },
  });
  if (nodes.length === 0) return fail('empty');
  const ports = new Map<string, FlowPlugin>();
  const used = new Set<string>();
  const inputs = new Set<string>();
  const next = new Map<string, string>();
  for (const n of nodes) {
    if (ports.has(n.id) || used.has(n.pluginId) || ports.size >= 12)
      return fail('duplicate', n.id);
    const p = binding(plugins, n);
    if (!p?.available) return fail('binding', n.id);
    if (
      p.parameters.some((param) => !validParam(param, n.config[param.key])) ||
      Object.keys(n.config).some(
        (key) => !p.parameters.some((param) => param.key === key),
      )
    )
      return fail('parameter', n.id);
    ports.set(n.id, p);
    used.add(n.pluginId);
  }
  for (const e of edges) {
    if (
      next.has(e.from) ||
      inputs.has(e.to) ||
      e.fromPort !== e.toPort ||
      ports.get(e.from)?.output !== e.fromPort ||
      ports.get(e.to)?.input !== e.toPort
    )
      return fail('port', e.to);
    inputs.add(e.to);
    next.set(e.from, e.to);
  }
  const sources = nodes.filter((n) => ports.get(n.id)?.category === 'SOURCE');
  if (sources.length !== 1) return fail('source');
  let id: string | undefined = sources[0]?.id;
  while (id && !order.includes(id)) {
    order.push(id);
    id = next.get(id);
  }
  if (id || order.length !== nodes.length)
    return fail(
      'disconnected',
      id ?? nodes.find((n) => !order.includes(n.id))?.id,
    );
  const last = order.at(-1);
  if (!last || !ports.get(last)?.terminal) return fail('terminal', last);
  return { order };
}

export function validateDraft(
  draft: FlowDraft,
  catalog: FlowCatalog,
): Problem | undefined {
  const { taskName, intervalSeconds, channelId, deviceId } = draft;
  if (
    !taskName ||
    taskName.length > 64 ||
    taskName.trim() !== taskName ||
    /\p{Cc}/u.test(taskName)
  )
    return { field: 'name', code: 'name' };
  if (
    !catalog.channels.some(
      (c) => c.channelId === channelId && c.deviceId === deviceId,
    )
  )
    return { field: 'channel', code: 'channel' };
  if (
    !Number.isInteger(intervalSeconds) ||
    intervalSeconds < 5 ||
    intervalSeconds > 3600
  )
    return { field: 'interval', code: 'interval' };
  return analyze(draft.graph, catalog.plugins).problem;
}

// Keep exactly the labels, parameters and bindings that were confirmed, even
// if a later catalog no longer contains the selected channel or worker.
export function captureReview(
  draft: FlowDraft,
  catalog: FlowCatalog,
  order: string[],
) {
  const channel = catalog.channels.find(
    (c) => c.channelId === draft.channelId && c.deviceId === draft.deviceId,
  );
  if (!channel || order.length !== draft.graph.nodes.length) return undefined;
  const ordered: { item: FlowNode; p: FlowPlugin }[] = [];
  for (const id of order) {
    const item = draft.graph.nodes.find((n) => n.id === id);
    const p = binding(catalog.plugins, item);
    if (!item || !p?.available) return undefined;
    ordered.push({ item, p });
  }
  return structuredClone({
    draft,
    channelName: `${channel.deviceName || channel.deviceId} · ${channel.channelName || channel.channelId}`,
    ordered,
  });
}

export function quickStart(
  key: Starter,
  plugins: FlowPlugin[],
): FlowGraph | undefined {
  const graph: FlowGraph = { nodes: [], edges: [] };
  for (const kind of starters[key]) {
    const p = plugins.find((item) => item.kind === kind && item.available);
    if (!p) return undefined;
    const prev = graph.nodes.at(-1);
    const node = makeNode(p, graph.nodes.length);
    graph.nodes.push(node);
    if (prev) {
      const edge = connect(graph, plugins, prev.id, node.id);
      if (!edge) return undefined;
      graph.edges.push(edge);
    }
  }
  return analyze(graph, plugins).problem ? undefined : graph;
}
