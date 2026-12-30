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
  createDraft,
  getDraft,
  getDrafts,
  updateDraft,
} from '#/api/vision/pipeline';
import {
  stableFingerprint,
  useIdempotentSubmit,
} from '#/views/image/shared/idempotent-submit';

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
  written: Draft | undefined;
}

type Reload = (signal: AbortSignal, releaseId?: string) => Promise<void>;

export function useTemplateDrafts(reload: Reload) {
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
  const name = ref('');
  const threshold = ref<null | number>(null);
  const invalid = ref<'name' | 'threshold'>();
  const pendingId = ref('');
  // Keep the original comparison and local inputs until all required reads finish.
  let pendingWrite: PendingWrite | undefined;
  const conflict = ref(false);
  const dirty = computed(
    () =>
      !!draft.value &&
      (name.value !== draft.value.templateName ||
        threshold.value !== draft.value.confidenceMin),
  );
  const canPublish = computed(
    () =>
      !dirty.value &&
      !conflict.value &&
      !pendingId.value &&
      draft.value?.state === 'TESTED' &&
      passedTrial(draft.value.trial),
  );

  function edit(row?: Draft) {
    draft.value = row;
    name.value = row?.templateName ?? '';
    threshold.value = row?.confidenceMin ?? null;
    pendingId.value = '';
    pendingWrite = undefined;
    invalid.value = undefined;
    conflict.value = false;
  }
  function clear() {
    edit();
    items.value = [];
    versions.value = [];
    sourceId.value = undefined;
    page.value = 1;
    total.value = 0;
    submit.reset();
  }

  async function list(number: number, selected: string, signal: AbortSignal) {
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
    else if (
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
      pendingId.value ||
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
    let written: Draft | undefined;
    let failure: unknown;
    try {
      written = await updateDraft(input, action, signal);
    } catch (error) {
      signal.throwIfAborted();
      if (!(error instanceof ApiRequestError)) throw error;
      const code = error.meta.httpStatus;
      if (code && code !== 409 && code < 500) throw error;
      // Conflict, timeout or lost response. Reconcile by ID, never replay a write.
      failure = error;
    }
    signal.throwIfAborted();
    const write = { action, current, failure, input, written };
    pendingWrite = write;
    pendingId.value = current.draftId;
    const row = await read(current.draftId, signal);
    signal.throwIfAborted();
    const confirmed = await reconcile(row, write, signal);
    if (!confirmed) throw failure ?? new Error('Draft changed during readback');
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
    const confirmed =
      (written
        ? stableFingerprint(written) === stableFingerprint(row)
        : failure instanceof ApiRequestError &&
          failure.meta.httpStatus !== 409) &&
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

    if (retry || action === 'publish' || row.state === 'PUBLISHED') {
      await refreshRelease(row, signal);
      signal.throwIfAborted();
    }
    edit(row);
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
    pendingId,
    invalid,
    clear,
    list,
    open,
    create,
    commit,
    validateFields,
    restore: () => {
      name.value = draft.value?.templateName ?? '';
      threshold.value = draft.value?.confidenceMin ?? null;
      invalid.value = undefined;
    },
  });
}
