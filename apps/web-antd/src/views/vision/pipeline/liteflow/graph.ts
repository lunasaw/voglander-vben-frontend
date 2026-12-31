import type {
  FlowDocument,
  FlowEdge,
  FlowNode,
  NodeId,
  Port,
} from '#/api/vision/liteflow';

interface Plugin {
  input?: Port;
  kind: string;
  output?: Port;
  threshold?: number;
}

export const plugins: Record<NodeId, Plugin> = {
  snap: { kind: 'zlm.getSnap', output: 'frame' },
  asset: { kind: 'image.asset.store', input: 'frame', output: 'image' },
  person: {
    kind: 'yolo.person',
    input: 'image',
    output: 'result',
    threshold: 0.65,
  },
  confidence: {
    kind: 'person.confidence',
    input: 'result',
    output: 'result',
    threshold: 0.85,
  },
  publishEvent: { kind: 'event.reporter', input: 'result' },
};
export const order = Object.keys(plugins) as NodeId[];
export const maxX = 2400;
export const maxY = 1600;
export const position = (index: number) => ({ x: 40 + 248 * index, y: 96 });

export function validThreshold(value?: null | number) {
  return typeof value === 'number' && value >= 0 && value <= 1;
}

export function link(from: NodeId, to: NodeId): FlowEdge | undefined {
  const port = plugins[from]?.output;
  if (
    port &&
    port === plugins[to]?.input &&
    order.indexOf(from) < order.indexOf(to)
  ) {
    return { from, fromPort: port, to, toPort: port };
  }
  return undefined;
}

export function canLink(doc: FlowDocument, from: NodeId, to: NodeId) {
  return (
    !!link(from, to) &&
    doc.nodes.some((n) => n.id === from) &&
    doc.nodes.some((n) => n.id === to) &&
    !doc.edges.some((e) => e.from === from || e.to === to)
  );
}

export function missing(doc: FlowDocument) {
  const ids = order.filter(
    (id) => id !== 'confidence' || doc.nodes.some((n) => n.id === id),
  );
  const nodes = ids.filter((id) => !doc.nodes.some((n) => n.id === id));
  const edges: FlowEdge[] = [];
  for (const [index, from] of ids.entries()) {
    const to = ids[index + 1];
    if (to && !doc.edges.some((e) => e.from === from && e.to === to)) {
      const edge = link(from, to);
      if (edge) edges.push(edge);
    }
  }
  return { nodes, edges };
}

export function complete(doc: FlowDocument) {
  const gaps = missing(doc);
  return gaps.nodes.length === 0 && gaps.edges.length === 0;
}

function validNode(node: FlowNode) {
  if (
    !node ||
    !Object.hasOwn(plugins, node.id) ||
    !node.config ||
    typeof node.config !== 'object' ||
    Array.isArray(node.config)
  )
    return false;
  const plugin = plugins[node.id];
  const editable = plugin.threshold !== undefined;
  return (
    plugin.kind === node.kind &&
    Object.keys(node).length === 5 &&
    Number.isInteger(node.x) &&
    node.x >= 0 &&
    node.x <= maxX &&
    Number.isInteger(node.y) &&
    node.y >= 0 &&
    node.y <= maxY &&
    Object.keys(node.config).length === (editable ? 1 : 0) &&
    (!editable || validThreshold(node.config.confidenceMin))
  );
}

// A legal fragment may have gaps. The wire order is fixed even for disconnected nodes.
export function validGraph(doc: FlowDocument) {
  if (
    !doc ||
    !Array.isArray(doc.nodes) ||
    !Array.isArray(doc.edges) ||
    doc.nodes.length > order.length ||
    doc.edges.length >= order.length
  )
    return false;
  const ids = new Set<NodeId>();
  let last = -1;
  for (const node of doc.nodes) {
    if (!validNode(node) || order.indexOf(node.id) <= last) return false;
    last = order.indexOf(node.id);
    ids.add(node.id);
  }
  last = -1;
  const targets = new Set<NodeId>();
  for (const e of doc.edges) {
    if (
      !e ||
      Object.keys(e).length !== 4 ||
      !ids.has(e.from) ||
      !ids.has(e.to) ||
      order.indexOf(e.from) <= last ||
      targets.has(e.to)
    )
      return false;
    const expected = link(e.from, e.to);
    if (
      !expected ||
      expected.fromPort !== e.fromPort ||
      expected.toPort !== e.toPort
    )
      return false;
    last = order.indexOf(e.from);
    targets.add(e.to);
  }
  return true;
}

export function content({
  templateName,
  nodes,
  edges,
}: FlowDocument): FlowDocument {
  return { templateName, nodes, edges };
}
