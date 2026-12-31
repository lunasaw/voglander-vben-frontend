import type {
  DraftCanvas,
  FlowDocument,
  ReleaseCanvas,
} from '#/api/vision/liteflow';
import type {
  Draft,
  DraftAction,
  DraftMode,
  TemplateVersion,
  Trial,
} from '#/api/vision/pipeline';

import { computed, reactive, ref, shallowRef } from 'vue';

import { ApiRequestError } from '#/api/request';
import {
  getDraftCanvas,
  getReleaseCanvas,
  saveCanvas,
} from '#/api/vision/liteflow';
import {
  createDraft,
  getDraft,
  getDrafts,
  updateDraft,
} from '#/api/vision/pipeline';
import {
  stableFingerprint,
  useIdempotentSubmit,
} from '#/views/image/shared/idempotent-submit';

import { complete, content, validGraph } from './liteflow/graph';
import { useGraphEditor } from './liteflow/use-graph-editor';

export function validDraftName(name: string) {
  // The wire limit counts Unicode code points, not UTF-16 code units.
  return name.trim() === name && /^[^\p{Cc}]{1,64}$/u.test(name);
}

export function passedTrial(trial?: Trial) {
  if (
    !trial?.passed ||
    trial.samples.length !== 3 ||
    trial.events.length !== 2 ||
    trial.events[0] !== 'APPEARED' ||
    trial.events[1] !== 'LEFT' ||
    !/^[a-f0-9]{64}$/.test(trial.graphSha256) ||
    !/^[a-f0-9]{64}$/.test(trial.modelSha256)
  )
    return false;
  const [first, person, last] = trial.samples;
  return (
    trial.samples.every(
      (sample) =>
        typeof sample.hasPerson === 'boolean' &&
        /^[a-f0-9]{64}$/.test(sample.sha256),
    ) &&
    first?.sample === 'EMPTY' &&
    !first.hasPerson &&
    person?.sample === 'PERSON' &&
    person.hasPerson &&
    last?.sample === 'EMPTY' &&
    !last.hasPerson &&
    first.sha256 === last.sha256 &&
    person.sha256 !== first.sha256
  );
}

function sameDraft(a: Draft, b: Draft) {
  return (
    a.draftId === b.draftId &&
    a.templateId === b.templateId &&
    a.sourceReleaseId === b.sourceReleaseId &&
    a.revision === b.revision &&
    a.mode === b.mode
  );
}

interface PendingWrite {
  action: DraftAction;
  current: Draft;
  failure: unknown;
  input: Draft;
  written?: Draft;
  graph?: FlowDocument;
  saved?: DraftCanvas;
}

type Reload = (signal: AbortSignal, releaseId?: string) => Promise<void>;

type Manage = (
  job: (signal: AbortSignal) => Promise<void>,
) => Promise<void> | undefined;

function verifyGraph(row: Draft, graph: DraftCanvas) {
  if (
    !validGraph(graph) ||
    graph.draftId !== row.draftId ||
    graph.version !== row.version ||
    graph.state !== row.state ||
    graph.templateName !== row.templateName ||
    graph.complete !== complete(graph) ||
    (!graph.complete && row.state !== 'DRAFT') ||
    (row.state === 'DRAFT' && !!row.trial) ||
    graph.nodes.some(
      (n) => n.id === 'person' && n.config.confidenceMin !== row.confidenceMin,
    )
  )
    throw new Error('Unexpected canvas revision');
}

export function useTemplateDrafts(reload: Reload, manage?: Manage) {
  const submit = useIdempotentSubmit();
  const versions = shallowRef<TemplateVersion[]>([]);
  const items = shallowRef<Draft[]>([]);
  const page = ref(1);
  const total = ref(0);
  const sourceId = ref<string>();
  const source = computed(() =>
    versions.value.find(
      (row) => row.releaseId === sourceId.value && row.current,
    ),
  );
  const draft = shallowRef<Draft>();
  const editor = useGraphEditor();
  const releaseCanvas = shallowRef<ReleaseCanvas>();
  const canvasOpen = computed(() => !!editor.document || !!releaseCanvas.value);
  const canvasInteracting = computed(() => editor.interacting);
  const needsReload = ref(false);
  // Keep a known gap across a return to the scalar form. A scalar save cannot add missing edges.
  const incomplete = ref(false);
  const activeAction = ref<DraftAction>();
  const formName = ref('');
  const formThreshold = ref<null | number>(null);
  const name = computed({
    get: () => editor.document?.templateName ?? formName.value,
    set: (value: string) => {
      if (editor.document) editor.rename(value);
      else formName.value = value;
      invalid.value = undefined;
    },
  });
  const threshold = computed({
    get: () => {
      const detector = editor.document?.nodes.find((n) => n.id === 'person');
      return detector
        ? (detector.config.confidenceMin ?? null)
        : formThreshold.value;
    },
    set: (value: null | number) => {
      if (editor.document) editor.threshold('person', value);
      else formThreshold.value = value;
      invalid.value = undefined;
    },
  });
  const invalid = ref<'canvas' | 'name' | 'threshold'>();
  const validationAttempt = ref(0);
  const pendingId = ref('');
  // Keep the original comparison and local inputs until all required reads finish.
  let pendingWrite: PendingWrite | undefined;
  const conflict = ref(false);
  const dirty = computed(
    () =>
      !!draft.value &&
      (editor.document
        ? editor.dirty
        : name.value !== draft.value.templateName ||
          threshold.value !== draft.value.confidenceMin),
  );
  const publishedConflict = computed(
    () =>
      draft.value?.state === 'PUBLISHED' &&
      !!editor.document &&
      conflict.value &&
      dirty.value,
  );
  // A draft with invalid parameters can still request local validation.
  // Network writes and the execution actions require a valid graph.
  const saveLocked = computed(
    () =>
      !!pendingId.value ||
      needsReload.value ||
      editor.interacting ||
      (!!editor.document && conflict.value),
  );
  const blockCommit = computed(
    () =>
      saveLocked.value ||
      (!editor.document && incomplete.value && !dirty.value) ||
      (!!editor.document &&
        (!editor.valid || (!dirty.value && !editor.complete))),
  );
  const canPublish = computed(
    () =>
      !dirty.value &&
      !conflict.value &&
      !blockCommit.value &&
      draft.value?.state === 'TESTED' &&
      passedTrial(draft.value.trial),
  );

  function edit(row?: Draft, graph?: DraftCanvas) {
    editor.reset(graph);
    incomplete.value = graph?.complete === false;
    releaseCanvas.value = undefined;
    needsReload.value = false;
    draft.value = row;
    formName.value = row?.templateName ?? '';
    formThreshold.value = row?.confidenceMin ?? null;
    pendingId.value = '';
    pendingWrite = undefined;
    invalid.value = undefined;
    conflict.value = false;
  }
  function restore() {
    if (editor.document) {
      editor.reset(editor.baseline);
      conflict.value = false;
    }
    formName.value = draft.value?.templateName ?? '';
    formThreshold.value = draft.value?.confidenceMin ?? null;
    invalid.value = undefined;
  }
  function closeCanvas() {
    if (
      pendingId.value ||
      editor.interacting ||
      dirty.value ||
      conflict.value ||
      needsReload.value
    )
      return;
    editor.reset();
    releaseCanvas.value = undefined;
  }
  function viewRelease(id: string) {
    const row = versions.value.find((v) => v.releaseId === id);
    if (!row || draft.value || pendingId.value) return undefined;
    return manage?.(async (signal) => {
      releaseCanvas.value = undefined;
      const graph = await getReleaseCanvas(id, signal);
      signal.throwIfAborted();
      if (
        graph.releaseId !== id ||
        graph.revision !== row.revision ||
        graph.templateName !== row.templateName ||
        !validGraph(graph) ||
        !graph.complete ||
        !complete(graph) ||
        graph.nodes.some(
          (n) =>
            n.id === 'person' && n.config.confidenceMin !== row.confidenceMin,
        )
      )
        throw new Error('Unexpected release canvas');
      releaseCanvas.value = graph;
    });
  }
  function openCanvas() {
    const current = draft.value;
    if (
      !current ||
      pendingId.value ||
      dirty.value ||
      editor.interacting ||
      (editor.document && conflict.value)
    )
      return undefined;
    return manage?.(async (signal) => {
      const reread = !!editor.document || needsReload.value;
      needsReload.value = true;
      const row = reread ? await read(current.draftId, signal) : current;
      signal.throwIfAborted();
      if (!sameDraft(row, current) || row.version < current.version)
        throw new Error('Unexpected draft revision');
      const graph = await getDraftCanvas(row.draftId, signal);
      signal.throwIfAborted();
      verifyGraph(row, graph);
      edit(row, graph);
    });
  }
  function clear() {
    activeAction.value = undefined;
    edit();
    items.value = [];
    versions.value = [];
    sourceId.value = undefined;
    page.value = 1;
    total.value = 0;
    submit.reset();
  }

  async function list(number: number, selected: string, signal: AbortSignal) {
    if (publishedConflict.value) return;
    const data = await getDrafts(number, signal);
    signal.throwIfAborted();
    edit();
    items.value = data.items;
    total.value = data.total;
    page.value = number;
    versions.value = data.versions;
    const selectedRoot = data.versions.find(
      (row) => row.releaseId === selected,
    )?.templateId;
    sourceId.value =
      data.versions.find(
        (row) => row.current && row.templateId === selectedRoot,
      )?.releaseId ?? data.versions.find((row) => row.current)?.releaseId;
  }

  async function read(id: string, signal: AbortSignal) {
    const row = await getDraft(id, signal);
    signal.throwIfAborted();
    if (row.draftId !== id) throw new Error('Unexpected draft');
    return row;
  }

  async function refreshRelease(row: Draft, signal: AbortSignal) {
    // A failed catalog or grant read must leave a read-only retry, not another publish.
    pendingId.value = row.draftId;
    if (row.state === 'PUBLISHED' && !row.publishedReleaseId)
      throw new Error('Missing published release');
    await reload(signal, row.publishedReleaseId);
    signal.throwIfAborted();
    pendingId.value = '';
  }

  async function open(id: string, signal: AbortSignal) {
    if (publishedConflict.value) return;
    const row = await read(id, signal);
    signal.throwIfAborted();
    const retry = pendingId.value === id;
    if (retry && pendingWrite) {
      await reconcile(row, pendingWrite, signal, true);
      return;
    }
    edit(row);
    if (row.state === 'PUBLISHED' || retry) await refreshRelease(row, signal);
  }

  async function create(mode: DraftMode, signal: AbortSignal) {
    const selected = source.value;
    if (!selected || draft.value || pendingId.value) return;
    const key = submit.begin(stableFingerprint([selected.releaseId, mode]));
    const created = await createDraft(selected.releaseId, mode, key, signal);
    signal.throwIfAborted();
    if (
      created.mode !== mode ||
      created.sourceReleaseId !== selected.releaseId ||
      (mode === 'UPGRADE') !== (created.templateId === selected.templateId)
    )
      throw new Error('Unexpected draft source');
    submit.reset();
    pendingId.value = created.draftId;
    const row = await read(created.draftId, signal);
    signal.throwIfAborted();
    if (!sameDraft(row, created) || row.version < created.version)
      throw new Error('Unexpected new draft');
    edit(row);
    if (row.state === 'PUBLISHED') await refreshRelease(row, signal);
  }

  function validateFields() {
    const value = threshold.value;
    invalid.value = undefined;
    if (!validDraftName(name.value)) invalid.value = 'name';
    else if (editor.document && !editor.valid) {
      invalid.value = 'canvas';
      validationAttempt.value += 1;
    } else if (
      value === null ||
      !Number.isFinite(value) ||
      value < 0 ||
      value > 1
    )
      invalid.value = 'threshold';
    return invalid.value;
  }

  async function commit(action: DraftAction, signal: AbortSignal) {
    const current = draft.value;
    if (
      !current ||
      current.state === 'PUBLISHED' ||
      activeAction.value ||
      blockCommit.value ||
      (action !== 'save' && dirty.value) ||
      (action === 'save' && (validateFields() || threshold.value === null)) ||
      (action === 'trial' && current.state !== 'VALIDATED') ||
      (action === 'publish' && !canPublish.value)
    )
      return;
    const input = {
      ...current,
      templateName: name.value,
      confidenceMin: threshold.value ?? current.confidenceMin,
    };
    activeAction.value = action;
    try {
      await writeDraft(
        { action, current, input, graph: editor.document, failure: undefined },
        signal,
      );
    } finally {
      if (!signal.aborted) activeAction.value = undefined;
    }
  }

  async function writeDraft(write: PendingWrite, signal: AbortSignal) {
    const { input, action, current, graph } = write;
    try {
      if (graph && action === 'save')
        write.saved = await saveCanvas(input, graph, signal);
      else write.written = await updateDraft(input, action, signal);
    } catch (error) {
      signal.throwIfAborted();
      if (!(error instanceof ApiRequestError)) throw error;
      const code = error.meta.httpStatus;
      if (code && code !== 409 && code < 500) throw error;
      // Conflict, timeout or lost response. Reconcile by ID, never replay a write.
      write.failure = error;
    }
    signal.throwIfAborted();

    pendingWrite = write;
    pendingId.value = current.draftId;
    const row = await read(current.draftId, signal);
    signal.throwIfAborted();
    const confirmed = await reconcile(row, write, signal);
    if (!confirmed)
      throw write.failure ?? new Error('Draft changed during readback');
  }

  async function reconcile(
    row: Draft,
    write: PendingWrite,
    signal: AbortSignal,
    retry = false,
  ) {
    const { action, current, failure, input, written } = write;
    if (!sameDraft(current, row) || row.version < current.version)
      throw new Error('Unexpected revision');
    // A matching name and threshold alone cannot identify topology or layout.
    const graph = write.graph
      ? await getDraftCanvas(row.draftId, signal)
      : undefined;
    signal.throwIfAborted();
    if (graph) verifyGraph(row, graph);
    let acknowledged: boolean;
    if (write.saved) {
      acknowledged =
        stableFingerprint(write.saved) === stableFingerprint(graph);
    } else if (written) {
      acknowledged = stableFingerprint(written) === stableFingerprint(row);
    } else {
      acknowledged =
        failure instanceof ApiRequestError && failure.meta.httpStatus !== 409;
    }
    const sameGraph =
      !graph ||
      stableFingerprint(content(graph)) === stableFingerprint(write.graph);
    const confirmed =
      acknowledged &&
      sameGraph &&
      row.version === current.version + 1 &&
      row.templateName === input.templateName &&
      row.confidenceMin === input.confidenceMin &&
      row.pluginVersion === current.pluginVersion &&
      {
        save: row.state === 'DRAFT',
        validate: row.state === 'VALIDATED',
        trial: row.state === 'TESTED' || row.state === 'TRIAL_FAILED',
        publish:
          row.state === 'PUBLISHED' &&
          !!row.publishedReleaseId &&
          stableFingerprint(row.trial) === stableFingerprint(current.trial),
      }[action];

    if (
      (retry && !graph) ||
      action === 'publish' ||
      row.state === 'PUBLISHED'
    ) {
      await refreshRelease(row, signal);
      signal.throwIfAborted();
    }
    // A concurrent publication locks writes. Keep unsaved content and its
    // undo history until the user explicitly loads the verified remote graph.
    if (
      graph &&
      !confirmed &&
      (row.state !== 'PUBLISHED' || (editor.dirty && !sameGraph))
    ) {
      draft.value = row;
      formName.value = row.templateName;
      formThreshold.value = row.confidenceMin;
      editor.baseline = content(graph);
      incomplete.value = !graph.complete;
      pendingWrite = undefined;
      pendingId.value = '';
      conflict.value =
        row.version !== current.version ||
        (failure instanceof ApiRequestError && failure.meta.httpStatus === 409);
      return false;
    }
    const keepGap =
      !graph &&
      incomplete.value &&
      action === 'save' &&
      (confirmed || row.version === current.version);
    edit(row, graph);
    if (keepGap) incomplete.value = true;
    if (!confirmed) {
      conflict.value =
        row.version !== current.version ||
        (failure instanceof ApiRequestError && failure.meta.httpStatus === 409);
      if (action === 'save' && row.state !== 'PUBLISHED') {
        name.value = input.templateName;
        threshold.value = input.confidenceMin;
      }
    }
    return confirmed;
  }

  return reactive({
    activeAction,
    editor,
    releaseCanvas,
    canvasOpen,
    canvasInteracting,
    saveLocked,
    validationAttempt,
    blockCommit,
    needsReload,
    incomplete,
    openCanvas,
    closeCanvas,
    viewRelease,
    restore,
    versions,
    items,
    page,
    total,
    sourceId,
    source,
    draft,
    name,
    threshold,
    dirty,
    canPublish,
    conflict,
    publishedConflict,
    pendingId,
    invalid,
    clear,
    list,
    open,
    create,
    commit,
    validateFields,
  });
}

export type TemplateDrafts = ReturnType<typeof useTemplateDrafts>;
