import type { DraftCanvas } from '#/api/vision/liteflow';

import { createRequire } from 'node:module';

import { describe, expect, it, vi } from 'vitest';

import { ApiRequestError } from '#/api/request';

import { useTemplateDrafts } from '../use-template-drafts';
import { complete, validGraph } from './graph';

const request = vi.hoisted(() => vi.fn());
vi.mock('#/api/request', () => ({
  requestWithErrorMeta: request,
  ApiRequestError: class extends Error {
    constructor(readonly meta: unknown) {
      super('Request failed');
    }
  },
}));
vi.mock('@vben/stores', () => ({}));
vi.mock('@vben/hooks', () => ({}));
const snapshot = createRequire(import.meta.url)(
  '../../../../../tests/e2e/apifox.mjs',
).loadBundledApifox();
const root = '/api/v1/vision/pipeline-templates/drafts';
function graph(key: string): DraftCanvas {
  return snapshot.response(
    `page:VisionPipeline:${key}`,
    'GET',
    `${root}/draft/canvas`,
  ).body.data;
}
const first = graph('draftCanvas');
const saved = graph('draftCanvasSaved');
const route = `${root}/${first.draftId}`;
const signal = new AbortController().signal;

function respond(...keys: string[]) {
  for (const key of keys) {
    request.mockImplementationOnce(
      async (url: string, options: { method: string }) => {
        const record = snapshot.response(
          `page:VisionPipeline:${key}`,
          options.method,
          url,
        );
        if (record.status >= 400)
          throw new ApiRequestError({
            httpStatus: record.status,
            transport: 'response',
            message: record.body.msg,
          });
        return record.body.data;
      },
    );
  }
}
async function editor() {
  request.mockReset();
  const reload = vi.fn();
  const state = useTemplateDrafts(reload, (job) => job(signal));
  respond('draftUpgrade', 'draftCanvas');
  await state.open(first.draftId, signal);
  expect(request).toHaveBeenCalledTimes(1);
  await state.openCanvas();
  return state;
}

describe('liteFlow canvas', () => {
  it.each([
    'draftCanvas',
    'draftCanvasEmpty',
    'draftCanvasIsolated',
    'draftCanvasSaved',
    'draftCanvasPartial',
    'draftCanvasRepaired',
  ])('checks graph structure and completeness for %s', (key) => {
    const value = graph(key);
    expect(validGraph(value)).toBe(true);
    expect(complete(value)).toBe(value.complete);
  });
  it('does not silently reconnect nodes and can restore all local edits', async () => {
    const state = await editor();
    const edit = state.editor;
    edit.remove('person');
    expect(edit.document?.edges).toHaveLength(1);
    expect(state.dirty).toBe(true);
    edit.undo();
    expect(state.dirty).toBe(false);
    edit.redo();
    edit.add('person');
    expect(edit.connect('person', 'person')).toBe(false);
    expect(edit.connect('asset', 'publishEvent')).toBe(false);
    expect(edit.connect('asset', 'person')).toBe(true);
    expect(edit.connect('asset', 'person')).toBe(false);
    expect(edit.connect('person', 'publishEvent')).toBe(true);
    edit.add('confidence');
    expect(edit.connect('person', 'confidence')).toBe(false);
    expect(state.dirty).toBe(true);
    state.restore();
    expect(state.dirty).toBe(false);
    expect(edit.canUndo).toBe(false);
  });
  it('allows saving a partial graph and blocks validation until repaired', async () => {
    const state = await editor();
    state.editor.disconnect('person', 'publishEvent');
    respond('saveCanvasPartial', 'detailCanvasPartial', 'draftCanvasPartial');
    await state.commit('save', signal);
    expect(state.dirty).toBe(false);
    expect(state.blockCommit).toBe(true);
    await state.commit('validate', signal);
    expect(request).toHaveBeenCalledTimes(5);
    expect(request.mock.calls[2]?.[0]).toBe(`${route}/canvas`);
    expect(Object.keys(request.mock.calls[2]?.[1].data).toSorted()).toEqual([
      'edges',
      'expectedVersion',
      'nodes',
      'templateName',
    ]);
    state.editor.add('confidence');
    state.editor.layout();
    state.editor.connect('person', 'confidence');
    state.editor.connect('confidence', 'publishEvent');
    state.editor.move('person', 536, 160);
    state.name = saved.templateName;
    state.threshold =
      saved.nodes.find((n) => n.id === 'person')?.config.confidenceMin ?? null;
    respond(
      'saveCanvasRepaired',
      'detailCanvasRepaired',
      'draftCanvasRepaired',
    );
    await state.commit('save', signal);
    expect(request.mock.calls[5]?.[1].data.nodes).toEqual(saved.nodes);
    expect(request.mock.calls[5]?.[1].data.edges).toEqual(saved.edges);
    expect(state.blockCommit).toBe(false);
    expect(state.draft?.version).toBe(3);
  });
  it('retains local edits after conflict, retrying only reads if the canvas response was lost', async () => {
    const state = await editor();
    state.editor.move('snap', 10, 50);
    respond('saveCanvas409', 'draftSaved', 'draftCanvas503');
    await expect(state.commit('save', signal)).rejects.toThrow(
      'Request failed',
    );
    expect(state.pendingId).toBe(first.draftId);
    respond('draftSaved', 'draftCanvasSaved');
    await state.open(state.pendingId, signal);
    expect(state.conflict).toBe(true);
    expect(state.editor.document?.nodes[0]?.x).toBe(10);
    state.restore();
    expect(state.editor.document?.nodes).toEqual(saved.nodes);
    expect(state.dirty).toBe(false);
    expect(
      request.mock.calls.filter(([, c]) => c.method === 'POST'),
    ).toHaveLength(1);
  });
});

async function fiveNodes() {
  const state = await editor();
  state.editor.disconnect('person', 'publishEvent');
  state.editor.add('confidence');
  state.editor.connect('person', 'confidence');
  state.editor.connect('confidence', 'publishEvent');
  for (const n of saved.nodes) {
    state.editor.move(n.id, n.x, n.y);
    if (n.config.confidenceMin !== undefined)
      state.editor.threshold(n.id, n.config.confidenceMin);
  }
  state.name = saved.templateName;
  return state;
}
describe('revision-bound operations', () => {
  it('pairs every write with the same detail and canvas, including publication', async () => {
    const state = await fiveNodes();
    respond(
      'saveCanvas',
      'draftSaved',
      'draftCanvasSaved',
      'validateDraft',
      'draftValidated',
      'draftCanvasValidated',
      'trialCanvasPassed',
      'detailCanvasPassed',
      'draftCanvasPassed',
      'publishCanvas',
      'detailCanvasPublished',
      'draftCanvasPublished',
    );
    for (const action of ['save', 'validate', 'trial'] as const) {
      await state.commit(action, signal);
    }
    expect(state.canPublish).toBe(true);
    state.editor.move('person', 0, 0);
    expect(state.canPublish).toBe(false);
    state.editor.undo();
    expect(state.canPublish).toBe(true);
    await state.commit('publish', signal);
    expect(state.draft?.state).toBe('PUBLISHED');
    expect(state.canPublish).toBe(false);
    expect(
      request.mock.calls
        .filter(([, c]) => c.method === 'POST')
        .map(([, c]) => c.data.expectedVersion),
    ).toEqual([1, 2, 3, 4]);
  });
  it('does not accept the wrong topology after a successful save response', async () => {
    const state = await fiveNodes();
    respond('saveCanvas', 'draftSaved', 'draftCanvasStrict');
    await expect(state.commit('save', signal)).rejects.toThrow(
      'Draft changed during readback',
    );
    expect(state.conflict).toBe(true);
    expect(state.blockCommit).toBe(true);
    expect(state.editor.document?.nodes).toEqual(saved.nodes);
    state.restore();
    expect(state.editor.document?.nodes).toEqual(
      graph('draftCanvasStrict').nodes,
    );
  });
  it('cannot publish a stale success after an interrupted newer read', async () => {
    const state = await fiveNodes();
    respond(
      'saveCanvas',
      'draftSaved',
      'draftCanvasSaved',
      'validateDraft',
      'draftValidated',
      'draftCanvasValidated',
      'trialCanvasPassed',
      'detailCanvasPassed',
      'draftCanvasPassed',
    );
    for (const action of ['save', 'validate', 'trial'] as const)
      await state.commit(action, signal);
    expect(state.canPublish).toBe(true);
    respond('detailCanvasPassed', 'draftCanvas503');
    await expect(state.openCanvas()).rejects.toThrow('Request failed');
    expect(state.canPublish).toBe(false);
    await state.commit('publish', signal);
    expect(request.mock.calls.at(-1)?.[1].method).toBe('GET');
    state.clear();
    expect(state.editor.document).toBeUndefined();
    expect(state.canvasOpen).toBe(false);
    expect(state.editor.canUndo).toBe(false);
  });
  it('does not report success for a filtered trial or re-use it after a repair', async () => {
    const state = await fiveNodes();
    state.editor.threshold(
      'confidence',
      graph('draftCanvasStrict').nodes.find((n) => n.id === 'confidence')
        ?.config.confidenceMin ?? null,
    );
    respond(
      'saveCanvasStrict',
      'draftSaved',
      'draftCanvasStrict',
      'validateDraft',
      'draftValidated',
      'draftCanvasStrictValidated',
      'trialCanvasFiltered',
      'detailCanvasFiltered',
      'draftCanvasFiltered',
    );
    for (const action of ['save', 'validate', 'trial'] as const)
      await state.commit(action, signal);
    expect(state.draft?.state).toBe('TRIAL_FAILED');
    expect(state.canPublish).toBe(false);
    state.editor.threshold(
      'confidence',
      saved.nodes.find((n) => n.id === 'confidence')?.config.confidenceMin ??
        null,
    );
    respond(
      'saveCanvasAfterTrial',
      'detailCanvasAfterTrial',
      'draftCanvasAfterTrial',
      'validateCanvasRecovered',
      'detailCanvasRevalidated',
      'draftCanvasRevalidated',
      'trialCanvasRecovered',
      'detailCanvasRecovered',
      'draftCanvasRecovered',
    );
    for (const action of ['save', 'validate', 'trial'] as const)
      await state.commit(action, signal);
    expect(state.canPublish).toBe(true);
  });
  it('can load current or historical releases without changing copy source', async () => {
    request.mockReset();
    const state = useTemplateDrafts(vi.fn(), (job) => job(signal));
    respond('draftsCanvasPublished', 'releaseCanvasV2', 'releaseCanvas');
    await state.list(1, '', signal);
    const sourceId = state.sourceId;
    for (const row of state.versions) {
      await state.viewRelease(row.releaseId);
      expect(state.releaseCanvas?.releaseId).toBe(row.releaseId);
      expect(state.sourceId).toBe(sourceId);
      expect(state.editor.document).toBeUndefined();
    }
    state.closeCanvas();
    expect(state.canvasOpen).toBe(false);
    expect(request).toHaveBeenCalledTimes(3);
  });
  it('lets an old form enter the graph after the server rejects an incomplete revision', async () => {
    request.mockReset();
    const state = useTemplateDrafts(vi.fn(), (job) => job(signal));
    respond(
      'detailCanvasPartial',
      'validateDraft409',
      'detailCanvasPartial',
      'draftCanvasPartial',
    );
    await state.open(first.draftId, signal);
    await expect(state.commit('validate', signal)).rejects.toThrow(
      'Request failed',
    );
    expect(state.conflict).toBe(true);
    await state.openCanvas();
    expect(state.editor.document?.edges).toEqual(
      graph('draftCanvasPartial').edges,
    );
    expect(state.blockCommit).toBe(true);
  });
});

describe('unconfirmed graph writes', () => {
  it('retries a lost detail without posting the saved partial graph again', async () => {
    const state = await editor();
    state.editor.disconnect('person', 'publishEvent');
    respond('saveCanvasPartial', 'draft503');
    await expect(state.commit('save', signal)).rejects.toThrow(
      'Request failed',
    );
    expect(state.pendingId).toBe(first.draftId);
    await state.commit('save', signal);
    expect(request).toHaveBeenCalledTimes(4);
    respond('detailCanvasPartial', 'draftCanvasPartial');
    await state.open(state.pendingId, signal);
    expect(state.pendingId).toBe('');
    expect(state.blockCommit).toBe(true);
    expect(state.dirty).toBe(false);
    expect(state.draft?.version).toBe(2);
  });
  it('confirms the entire graph when the server acknowledgement is missing', async () => {
    const state = await fiveNodes();
    respond('saveCanvas503', 'draftSaved', 'draftCanvasSaved');
    await state.commit('save', signal);
    expect(state.dirty).toBe(false);
    expect(state.conflict).toBe(false);
    expect(request.mock.calls.at(-1)?.[0]).toBe(`${route}/canvas`);
  });
  it('does not replace unsaved filter settings with a concurrent graph', async () => {
    const state = await fiveNodes();
    state.editor.threshold(
      'confidence',
      graph('draftCanvasStrict').nodes.find((n) => n.id === 'confidence')
        ?.config.confidenceMin ?? null,
    );
    respond('saveCanvas409', 'draftSaved', 'draftCanvasSaved');
    await expect(state.commit('save', signal)).rejects.toThrow(
      'Request failed',
    );
    expect(state.editor.document?.nodes).toEqual(
      graph('draftCanvasStrict').nodes,
    );
    expect(state.conflict).toBe(true);
    expect(state.blockCommit).toBe(true);
    expect(state.canPublish).toBe(false);
    state.restore();
    expect(state.editor.document?.nodes).toEqual(saved.nodes);
    expect(state.dirty).toBe(false);
    expect(state.blockCommit).toBe(false);
  });
  it('keeps partial drafts non-executable after switching back to the scalar form', async () => {
    const state = await editor();
    state.editor.disconnect('person', 'publishEvent');
    respond('saveCanvasPartial', 'detailCanvasPartial', 'draftCanvasPartial');
    await state.commit('save', signal);
    state.closeCanvas();
    expect(state.canvasOpen).toBe(false);
    expect(state.blockCommit).toBe(true);
    state.name = saved.templateName;
    expect(state.blockCommit).toBe(false);
  });
});

async function testedCanvas() {
  request.mockReset();
  const reload = vi.fn();
  const state = useTemplateDrafts(reload, (job) => job(signal));
  respond('detailCanvasPassed', 'draftCanvasPassed');
  await state.open(first.draftId, signal);
  await state.openCanvas();
  expect(state.canPublish).toBe(true);
  return { state, reload };
}

describe('a published revision during a canvas write', () => {
  it('retains local content and history until explicit discard, then shows the verified release without posting again', async () => {
    const { state, reload } = await testedCanvas();
    const published = graph('draftCanvasPublished');
    state.editor.move('person', 120, 320);
    state.editor.threshold('confidence', 0.95);
    state.name += ' (local)';
    const local = state.editor.document;
    respond('saveCanvas409', 'detailCanvasPublished', 'draftCanvasPublished');
    await expect(state.commit('save', signal)).rejects.toThrow(
      'Request failed',
    );
    expect(state.draft?.state).toBe('PUBLISHED');
    expect(state.draft?.version).toBe(published.version);
    expect(reload).toHaveBeenCalledWith(
      signal,
      state.draft?.publishedReleaseId,
    );
    expect(state.editor.document).toEqual(local);
    expect(state.editor.baseline?.nodes).toEqual(published.nodes);
    expect(state.editor.canUndo).toBe(true);
    expect(state.conflict).toBe(true);
    expect(state.publishedConflict).toBe(true);
    expect(state.dirty).toBe(true);
    expect(state.canPublish).toBe(false);
    expect(state.saveLocked).toBe(true);
    state.closeCanvas();
    await state.openCanvas();
    await state.list(1, '', signal);
    await state.open(first.draftId, signal);
    for (const action of ['save', 'validate', 'trial', 'publish'] as const)
      await state.commit(action, signal);
    expect(state.editor.document).toEqual(local);
    state.restore();
    expect(state.editor.document?.nodes).toEqual(published.nodes);
    expect(state.name).toBe(published.templateName);
    expect(state.editor.canUndo).toBe(false);
    expect(state.conflict).toBe(false);
    expect(state.publishedConflict).toBe(false);
    expect(state.dirty).toBe(false);
    expect(state.canPublish).toBe(false);
    await state.commit('save', signal);
    expect(request.mock.calls.map(([, config]) => config.method)).toEqual([
      'GET',
      'GET',
      'POST',
      'GET',
      'GET',
    ]);
  });

  it('keeps local edits through interrupted readback and removes them on a permission reset', async () => {
    const { state } = await testedCanvas();
    state.editor.disconnect('person', 'confidence');
    const local = state.editor.document;
    respond('saveCanvas409', 'detailCanvasPublished', 'draftCanvas503');
    await expect(state.commit('save', signal)).rejects.toThrow(
      'Request failed',
    );
    expect(state.pendingId).toBe(first.draftId);
    expect(state.editor.document).toEqual(local);
    respond('detailCanvasPublished', 'draftCanvasPublished');
    await state.open(state.pendingId, signal);
    expect(state.pendingId).toBe('');
    expect(state.editor.document).toEqual(local);
    expect(state.publishedConflict).toBe(true);
    expect(
      request.mock.calls.filter(([, config]) => config.method === 'POST'),
    ).toHaveLength(1);
    state.clear();
    expect(state.draft).toBeUndefined();
    expect(state.editor.document).toBeUndefined();
    expect(state.editor.baseline).toBeUndefined();
    expect(state.editor.canUndo).toBe(false);
    expect(state.publishedConflict).toBe(false);
    expect(state.dirty).toBe(false);
  });

  it.each(['publishCanvas', 'publishDraft503'])(
    'does not flag an own publish confirmed by matching readback after %s',
    async (key) => {
      const { state } = await testedCanvas();
      respond(key, 'detailCanvasPublished', 'draftCanvasPublished');
      await state.commit('publish', signal);
      expect(state.draft?.state).toBe('PUBLISHED');
      expect(state.conflict).toBe(false);
      expect(state.dirty).toBe(false);
      expect(state.publishedConflict).toBe(false);
      expect(state.canPublish).toBe(false);
      expect(
        request.mock.calls.filter(([, config]) => config.method === 'POST'),
      ).toHaveLength(1);
    },
  );
});
