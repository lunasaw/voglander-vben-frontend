import type { FlowCatalog } from '#/api/vision/plugin-flows';

import { createRequire } from 'node:module';

import { describe, expect, it } from 'vitest';

import {
  analyze,
  captureReview,
  connect,
  makeNode,
  moveNode,
  position,
  quickStart,
  validateDraft,
} from './graph';
import { displayGraph, frame, height, width, wireRoute } from './layout';
import { useFlowEditor } from './use-flow-editor';

const snapshot = createRequire(import.meta.url)(
  '../../../../../tests/e2e/apifox.mjs',
).loadBundledApifox();
function load(key: string): FlowCatalog {
  return snapshot.response(
    `page:VisionPlugins:${key}`,
    'GET',
    '/api/v1/vision/plugin-flows/catalog',
  ).body.data;
}
function required<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('Expected a graph fixture element');
  return value;
}
const catalog = load('flowCatalog');
const { plugins } = catalog;
const metric = required(quickStart('metric', plugins));

describe('designer graph', () => {
  it('traverses by ports regardless of insertion order or position', () => {
    const graph = {
      nodes: metric.nodes.toReversed(),
      edges: metric.edges.toReversed(),
    };
    expect(
      analyze(moveNode(graph, 'source', 1500, 300), plugins).order,
    ).toEqual(['source', 'store', 'brightness', 'threshold', 'report']);
  });
  it('resolves capture and metrics independently of Python', () => {
    const builtin = load('flowCatalogBuiltin').plugins;
    expect(quickStart('person', builtin)).toBeUndefined();
    expect(
      analyze(required(quickStart('capture', builtin)), builtin).order,
    ).toEqual(['source', 'store']);
    expect(analyze(metric, builtin).problem).toBeUndefined();
    expect(
      analyze(required(quickStart('person', plugins)), plugins).order,
    ).toEqual(['source', 'store', 'yolo', 'confidence', 'event']);
  });
  it('keeps the confirmed channel and ordered bindings when the catalog changes', () => {
    const original = structuredClone(catalog);
    const channel = required(original.channels[0]);
    const graph = required(quickStart('person', original.plugins));
    graph.nodes.reverse();
    const draft = {
      deviceId: channel.deviceId,
      channelId: channel.channelId,
      taskName: 'test',
      intervalSeconds: 5,
      graph,
    };
    const { order } = analyze(graph, original.plugins);
    const review = required(captureReview(draft, original, order));
    const worker = required(
      original.plugins.find((p) => p.runtime === 'PYTHON' && p.available),
    );
    const before = structuredClone({ draft, worker, channel });
    worker.available = false;
    channel.channelName = '';
    graph.nodes.pop();
    expect(review.draft).toEqual(before.draft);
    expect(review.ordered.map(({ item }) => item.id)).toEqual(order);
    expect(review.ordered[2]?.p).toEqual(before.worker);
    expect(review.channelName).toContain(before.channel.channelName);
    expect(validateDraft(review.draft, load('flowCatalogBuiltin'))?.code).toBe(
      'binding',
    );
    expect(validateDraft(review.draft, load('flowCatalogEmpty'))?.code).toBe(
      'channel',
    );
    expect(validateDraft(review.draft, catalog)).toBeUndefined();
  });
  it('can connect a user-selected analysis directly to its output', () => {
    const graph = required(quickStart('capture', plugins));
    graph.nodes.push(
      makeNode(required(plugins.find((p) => p.kind === 'metric.reporter')), 2),
      makeNode(required(plugins.find((p) => p.kind === 'image.contrast')), 3),
    );
    graph.edges.push(
      required(connect(graph, plugins, 'contrast', 'report')),
      required(connect(graph, plugins, 'store', 'contrast')),
    );
    expect(analyze(graph, plugins).order).toEqual([
      'source',
      'store',
      'contrast',
      'report',
    ]);
  });
  it('refuses loops, fanout, merges, incompatible or missing endpoints', () => {
    const graph = { ...metric, edges: [] };
    for (const [from, to] of [
      ['threshold', 'threshold'],
      ['store', 'report'],
      ['missing', 'store'],
    ] as const)
      expect(connect(graph, plugins, from, to)).toBeUndefined();
    expect(connect(metric, plugins, 'brightness', 'report')).toBeUndefined();
    const sibling = {
      ...required(metric.nodes.find((n) => n.id === 'threshold')),
      id: 'second',
    };
    const cycle = {
      nodes: [...graph.nodes, sibling],
      edges: [
        required(
          connect(
            { ...graph, nodes: [...graph.nodes, sibling] },
            plugins,
            'threshold',
            'second',
          ),
        ),
      ],
    };
    expect(connect(cycle, plugins, 'second', 'threshold')).toBeUndefined();
    expect(connect(cycle, plugins, 'brightness', 'second')).toBeUndefined();
    expect(connect(cycle, plugins, 'threshold', 'report')).toBeUndefined();
  });
  it('rejects disconnection, duplicate plugins, invalid terminals and stale bindings', () => {
    expect(
      analyze({ ...metric, edges: metric.edges.slice(1) }, plugins).problem,
    ).toBeDefined();
    expect(
      analyze(
        {
          ...metric,
          nodes: [
            ...metric.nodes,
            { ...required(metric.nodes[0]), id: 'second' },
          ],
        },
        plugins,
      ).problem,
    ).toBeDefined();
    expect(
      analyze({ nodes: metric.nodes.slice(0, 1), edges: [] }, plugins).problem,
    ).toBeDefined();
    expect(
      analyze(
        required(quickStart('person', plugins)),
        load('flowCatalogBuiltin').plugins,
      ).problem?.nodeId,
    ).toBe('yolo');
  });
  it('checks numeric bounds and channel ownership without discarding zero', () => {
    const draft = {
      taskName: 'test',
      ...required(catalog.channels[0]),
      intervalSeconds: 5,
      graph: required(quickStart('metric', plugins)),
    };
    const node = required(draft.graph.nodes.find((n) => n.id === 'threshold'));
    for (const value of [0, 255]) {
      node.config.threshold = value;
      expect(validateDraft(draft, catalog)).toBeUndefined();
    }
    node.config.threshold = 256;
    expect(validateDraft(draft, catalog)?.nodeId).toBe('threshold');
    expect(
      validateDraft({ ...draft, intervalSeconds: 4 }, catalog)?.field,
    ).toBe('interval');
    expect(validateDraft({ ...draft, deviceId: 'other' }, catalog)?.field).toBe(
      'channel',
    );
    expect(validateDraft({ ...draft, taskName: '   ' }, catalog)?.field).toBe(
      'name',
    );
  });
  it('groups edits, bounds movement, and invalidates redo on a new change', () => {
    const editor = useFlowEditor();
    editor.update({ graph: metric });
    editor.update({ taskName: 'a' }, 'name');
    editor.update({ taskName: 'ab' }, 'name');
    editor.undo();
    expect(editor.draft.taskName).toBe('');
    editor.redo();
    expect(editor.draft.taskName).toBe('ab');
    editor.undo();
    editor.update({ graph: moveNode(metric, 'store', -10, 3000) });
    expect(editor.draft.graph.nodes[1]).toMatchObject({ x: 0, y: 2400 });
    expect(editor.canRedo).toBe(false);
    editor.reset();
    expect(editor.dirty).toBe(false);
  });
});

describe('designer layout', () => {
  it('keeps all five nodes and both fold controls inside a readable viewport', () => {
    const layout = displayGraph(metric);
    expect(layout.nodes).toHaveLength(5);
    expect(frame.w).toBeLessThanOrEqual(600);
    expect(frame.h).toBeLessThanOrEqual(510);
    expect(new Set(layout.nodes.map((n) => n.x)).size).toBe(2);
    expect(new Set(layout.nodes.map((n) => n.y)).size).toBe(3);
    for (const [index, n] of layout.nodes.entries()) {
      expect(n.x).toBeGreaterThanOrEqual(20);
      expect(n.x + width).toBeLessThan(frame.w);
      expect(n.y + height).toBeLessThan(frame.h);
      const next = layout.nodes[index + 1];
      if (!next) continue;
      const control = wireRoute(n, next);
      expect(control.left).toBeGreaterThan(12);
      expect(control.left).toBeLessThan(frame.w - 12);
      expect(control.top).toBeGreaterThan(12);
      expect(control.top).toBeLessThan(frame.h - 12);
      expect(control.angle).toBe([0, 90, 180, 90][index]);
    }
    expect(analyze(layout, plugins).order).toEqual(
      analyze(metric, plugins).order,
    );
  });
  it('retains custom coordinates and does not mutate the logical graph when dragging', () => {
    const displayed = displayGraph(metric);
    const source = required(displayed.nodes[0]);
    const moved = moveNode(displayed, 'source', source.x + 18, source.y + 41);
    expect(displayGraph(moved)).toEqual(moved);
    expect(moved.edges).toEqual(metric.edges);
    expect(metric.nodes[0]).toMatchObject(position(0));
    expect(moved.nodes[0]?.y).toBe(source.y + 41);
  });
});
