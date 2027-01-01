import type { FlowGraph, FlowNode } from '#/api/vision/plugin-flows';

export const width = 198;
export const height = 110;
const rowGap = 46;
const rowStep = height + rowGap;
const margin = 68;
export const frame = { w: 2 * (margin + width) + 64, h: 478 };

export function slot(index: number) {
  const row = Math.floor(index / 2);
  const left = index % 2 === row % 2;
  return { x: left ? margin : frame.w - margin - width, y: 28 + row * rowStep };
}

export function reversed(n: FlowNode) {
  return Math.round((n.y - 28) / rowStep) % 2 === 1;
}

// Keep the persisted linear grid independent of viewport size. While showing
// that grid we fold it into rows. A manual drag commits the visible coordinates.
export function automatic(graph: FlowGraph) {
  return graph.nodes.every(
    (n) => n.y === 96 && n.x >= 48 && (n.x - 48) % 238 === 0,
  );
}
export function displayGraph(graph: FlowGraph): FlowGraph {
  if (!automatic(graph)) return graph;
  return {
    ...graph,
    nodes: graph.nodes.map((n) => ({ ...n, ...slot((n.x - 48) / 238) })),
  };
}

export function wireRoute(start: FlowNode, end: FlowNode) {
  const a = reversed(start) ? -1 : 1;
  const b = reversed(end) ? -1 : 1;
  const x = start.x + (a > 0 ? width + 7 : -7);
  const ex = end.x + (b > 0 ? -11 : width + 11);
  const y = start.y + height / 2;
  const ey = end.y + height / 2;
  const dy = ey - y;
  const dx = ex - x;
  const midX = (x + ex) / 2;
  const midY = (y + ey) / 2;
  if (a !== b) {
    // Both ports face outwards at a row turn. Leave room for the link control.
    const bend = a * 54;
    return {
      path: `M${x},${y} C${x + bend},${y} ${ex + bend},${ey} ${ex},${ey}`,
      left: midX + bend * 0.75,
      top: midY,
      angle: (Math.atan2(dy, end.x - start.x) * 180) / Math.PI,
    };
  }
  if (dx * a > 0) {
    const bend = dx * 0.45;
    return {
      path: `M${x},${y} C${x + bend},${y} ${ex - bend},${ey} ${ex},${ey}`,
      left: midX,
      top: midY,
      angle: (Math.atan2(dy, dx - bend) * 180) / Math.PI,
    };
  }
  const turn = Math.max(y, ey) + height / 2 + 28;
  return {
    path: `M${x},${y} C${x + a * 52},${y} ${x + a * 52},${turn} ${x},${turn} H${ex} C${ex - a * 52},${turn} ${ex - a * 52},${ey} ${ex},${ey}`,
    left: midX,
    top: turn,
    angle: a > 0 ? 180 : 0,
  };
}
