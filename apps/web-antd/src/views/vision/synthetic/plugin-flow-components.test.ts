import type {
  FlowCatalog,
  FlowGraph,
  FlowTaskDetail,
} from '#/api/vision/plugin-flows';

import { createRequire } from 'node:module';

import { mount } from '@vue/test-utils';
import { shallowRef } from 'vue';

import { assert, describe, expect, it, vi } from 'vitest';

import FlowCanvas from '../plugin-flows/designer/FlowCanvas.vue';
import FlowInspector from '../plugin-flows/designer/FlowInspector.vue';
import FlowLibrary from '../plugin-flows/designer/FlowLibrary.vue';
import { displayGraph } from '../plugin-flows/designer/layout';
import { useFlowEditor } from '../plugin-flows/designer/use-flow-editor';
import { useFlowSubmission } from '../plugin-flows/designer/use-flow-submission';
import { useFlowSelection } from '../plugin-flows/runtime/flow-selection';

const request = vi.hoisted(() => vi.fn());
vi.mock('#/api/request', () => ({ requestWithErrorMeta: request }));
vi.mock('#/locales', () => ({ $t: (key: string) => key }));
vi.mock('@vben/locales', () => ({
  i18n: { global: { locale: { value: 'zh-CN' } } },
}));

const frozen = createRequire(import.meta.url)(
  '../../../../tests/e2e/apifox.mjs',
).loadBundledApifox();
function fixture(key: string, path: string) {
  return frozen.response(
    `page:VisionPlugins:flow${key}`,
    'GET',
    `/api/v1/vision/plugin-flows/${path}`,
  ).body.data;
}
function detail(name: string, list = name): FlowTaskDetail {
  const task = fixture(`List${list}`, 'tasks').items[0];
  return fixture(`Detail${name}`, `tasks/${task.taskId}`);
}
const catalog: FlowCatalog = fixture('Catalog', 'catalog');
const { plugins } = catalog;
const capture = detail('Capture');

describe('vision plugin controls', () => {
  it('distinguishes an uninstalled version from the available worker and never adds a duplicate', async () => {
    const selected = plugins.find((p) => p.runtime === 'PYTHON' && p.available);
    const unavailable = plugins.find(
      (p) => p.runtime === 'PYTHON' && !p.available,
    );
    assert.isDefined(selected);
    assert.isDefined(unavailable?.reason);
    const view = mount(FlowLibrary, {
      props: { plugins, graph: capture.graph, locked: false },
    });
    try {
      expect(view.text()).toContain(unavailable.reason);
      const add = view.get(`[data-testid="flow-add-${selected.pluginId}"]`);
      await add.trigger('click');
      expect(view.emitted('add')).toEqual([[selected]]);
      await view.setProps({ graph: detail('Python').graph });
      expect(add.attributes('disabled')).toBeDefined();
      await view.setProps({
        plugins: fixture('CatalogBuiltin', 'catalog').plugins,
        graph: capture.graph,
      });
      expect(add.attributes('disabled')).toBeDefined();
    } finally {
      view.unmount();
    }
  });

  it.each([false, true])(
    'requires matching ports and supports keyboard movement, compact=%s',
    async (compact) => {
      const original = detail('Metric').graph;
      const graph: FlowGraph = { ...original, edges: [] };
      const view = mount(FlowCanvas, {
        props: { plugins, graph, compact, locked: false },
      });
      try {
        const item = (name: string) => view.get(`[data-testid="flow-${name}"]`);
        await item('out-source').trigger('click');
        await item('in-report').trigger('click');
        expect(view.text()).toContain('无法连接');
        expect(view.emitted('update')).toBeUndefined();
        await item('in-store').trigger('click');
        const next = view.emitted<[FlowGraph]>('update')?.[0]?.[0];
        assert.isDefined(next);
        expect(next.edges).toEqual(original.edges.slice(0, 1));
        await view.setProps({ graph: next });
        await item('node-source').trigger('keydown', { key: 'ArrowDown' });
        const moved = view.emitted<[FlowGraph]>('update')?.[1]?.[0];
        assert.isDefined(moved);
        const [first, ...rest] = displayGraph(next).nodes;
        assert.isDefined(first);
        expect(moved.nodes).toEqual([{ ...first, y: first.y + 8 }, ...rest]);
        expect(moved.edges).toEqual(next.edges);
        await item('edge-source-store').trigger('click');
        const remove = view
          .findAll('button')
          .find((el) => el.text().includes('断开连接'));
        assert.isDefined(remove);
        await remove.trigger('click');
        expect(view.emitted<[FlowGraph]>('update')?.at(-1)?.[0].edges).toEqual(
          [],
        );
      } finally {
        view.unmount();
      }
    },
  );

  it('keeps the built-in instance read-only and exposes the configured threshold', () => {
    const { task, graph } = detail('Metric');
    const node = graph.nodes.find((n) => n.id === 'threshold');
    assert.isDefined(node);
    const draft = { ...task, graph };
    const view = mount(FlowInspector, {
      props: { catalog, draft, node, locked: false, compact: false },
    });
    try {
      expect(view.text()).toContain('进程内执行');
      expect(
        view.get('[aria-label="插件实例"] input').attributes('disabled'),
      ).toBeDefined();
      const field = view.get<HTMLInputElement>('input[aria-label="低值阈值"]');
      expect(field.element.value).toBe(String(node.config.threshold));
    } finally {
      view.unmount();
    }
  });

  it('keeps the selected failure through a manual retry and drops unrelated attempts on task switch', () => {
    const before = detail('Failure', 'Python');
    const after = detail('Retried', 'Python');
    const current = shallowRef(before);
    const selected = useFlowSelection(current);
    selected.sync(undefined);
    const failed = before.records.find((r) => r.retryable);
    assert.isDefined(failed);
    selected.selectNode(failed.nodeId, failed.invocationId);
    current.value = after;
    expect(selected.sync(before)).toBe(false);
    expect(selected.invocationId.value).toBe(failed.invocationId);
    expect(selected.latest.value.get(failed.nodeId)?.retryOf).toBe(
      failed.invocationId,
    );
    current.value = detail('Queued');
    selected.sync(after);
    expect(selected.records.value).toHaveLength(0);
    expect(selected.invocationId.value).toBe('');
    expect(selected.frameId.value).toBe('');
  });
});

describe('task creation where the reply is lost', () => {
  it('requires an explicit retry of the same draft and key after a transport timeout', async () => {
    const post = (key: string, path: string) =>
      frozen.response(
        `page:VisionPlugins:flow${key}`,
        'POST',
        `/api/v1/vision/plugin-flows/${path}`,
      ).body.data;
    const { taskName, deviceId, channelId, intervalSeconds } = capture.task;
    const draft = {
      taskName,
      deviceId,
      channelId,
      intervalSeconds,
      graph: capture.graph,
    };
    const saved = post('CreateCapture', 'tasks');
    request
      .mockReset()
      .mockResolvedValueOnce(catalog)
      .mockResolvedValueOnce(post('ValidCapture', 'validate'))
      .mockRejectedValueOnce(new DOMException('timeout', 'TimeoutError'))
      .mockResolvedValueOnce(saved);
    const events = { created: vi.fn(), busy: vi.fn(), locate: vi.fn() };
    let state!: ReturnType<typeof useFlowSubmission>;
    const view = mount({
      setup() {
        const editor = useFlowEditor();
        editor.update(draft);
        state = useFlowSubmission(editor, events);
        return () => null;
      },
    });
    try {
      await state.load();
      await state.check();
      expect(state.review.value).toEqual(draft);
      await Promise.all([state.submit(), state.submit()]);
      expect(events.created).not.toHaveBeenCalled();
      expect(state.uncertain.value).toBe(true);
      state.closeReview();
      expect(state.locked.value).toBe(true);
      await state.check();
      expect(request).toHaveBeenCalledTimes(3);
      const initial = request.mock.calls[2]?.[1];
      expect(initial.replayAfterRefresh).toBe(false);
      expect(initial.data.task).toEqual(draft);
      expect(initial.data.requestId).toMatch(/^[\w-]{16,96}$/);
      state.dialog.value = true;
      await state.submit();
      expect(request).toHaveBeenCalledTimes(4);
      expect(request.mock.calls[3]?.[1].data).toEqual(initial.data);
      expect(events.created).toHaveBeenCalledExactlyOnceWith(saved);
      expect(state.review.value).toBeUndefined();
      expect(state.uncertain.value).toBe(false);
    } finally {
      view.unmount();
    }
  });
});
