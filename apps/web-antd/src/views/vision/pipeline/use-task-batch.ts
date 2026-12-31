import type {
  Channel,
  Preview,
  Source,
  Task,
  Template,
} from '#/api/vision/pipeline';
import type { LabelRevision, TaskLabels } from '#/api/vision/pipeline-tasks';

import { computed, reactive, ref, shallowRef } from 'vue';

import { ApiRequestError } from '#/api/request';
import { createTask, getChannels, preview } from '#/api/vision/pipeline';
import {
  canEditLabels,
  labelsMatch,
  readTask,
  rethrowIfDenied,
  writeLabels,
} from '#/api/vision/pipeline-tasks';
import { $t } from '#/locales';
import { stableFingerprint } from '#/views/image/shared/idempotent-submit';

import { useLabelFields } from './use-task-labels';

type Stage =
  | 'checking'
  | 'created'
  | 'decoding'
  | 'kept'
  | 'labelFailed'
  | 'previewFailed'
  | 'previewing'
  | 'readFailed'
  | 'readOnly'
  | 'ready'
  | 'rejected'
  | 'saved'
  | 'saving'
  | 'starting'
  | 'unconfirmed'
  | 'waiting';

interface Choice extends Channel {
  key: string;
}
export interface BatchRow {
  channel: Choice;
  source: Source;
  stage: Stage;
  frame?: Preview;
  taskId?: string;
  status?: Task['status'];
  labelAttempted?: boolean;
  conflict?: boolean;
}

type Run = (
  job: (signal: AbortSignal) => Promise<void>,
  write?: boolean,
) => Promise<void>;

export function useTaskBatch(
  run: Run,
  current: () => Template | undefined,
  refresh: (signal: AbortSignal) => Promise<void>,
  organized: () => boolean,
) {
  const fields = useLabelFields();
  const choices = shallowRef<Choice[]>([]);
  const selected = ref(new Set<string>());
  const listFailed = ref(false);
  const search = ref('');
  const releaseId = ref('');
  const rows = ref<BatchRow[]>([]);
  const phase = ref<'preview' | 'results' | 'select'>('select');
  const error = ref('');
  // A lost acknowledgement may outlive the drawer. Keep only the key in
  // session memory, never a frame or task data from a previous selection.
  const uncertain = new Map<string, { key: string; releaseId: string }>();
  let labels: TaskLabels | undefined;

  const visible = computed(() => {
    const term = search.value.trim().toLocaleLowerCase();
    if (!term) return choices.value;
    return choices.value.filter((c) =>
      [c.deviceName, c.deviceId, c.channelName, c.channelId].some((v) =>
        v?.toLocaleLowerCase().includes(term),
      ),
    );
  });
  const hidden = computed(() => {
    if (visible.value.length === choices.value.length) return 0;
    return (
      selected.value.size -
      visible.value.filter((c) => selected.value.has(c.key)).length
    );
  });
  const ready = computed(() =>
    rows.value.filter((row) => row.stage === 'ready'),
  );
  const previewPending = computed(() =>
    rows.value.some((row) =>
      ['decoding', 'previewing', 'waiting'].includes(row.stage),
    ),
  );
  const starting = ref(0);
  const created = computed(
    () => rows.value.filter((row) => !!row.taskId).length,
  );

  function clear(resetKeys = false) {
    choices.value = [];
    selected.value.clear();
    listFailed.value = false;
    search.value = '';
    rows.value = [];
    phase.value = 'select';
    error.value = '';
    starting.value = 0;
    releaseId.value = '';
    fields.reset();
    labels = undefined;
    if (resetKeys) uncertain.clear();
  }

  // A channel rejection stops the sequence. Never expose names, IDs, frames
  // or controls after denial. A list/catalog rejection has no active row and
  // must invalidate the entire page, including all pending keys.
  function interrupted() {
    const denied = rows.value.find((row) =>
      ['checking', 'previewing', 'saving', 'starting'].includes(row.stage),
    );
    if (!denied) return undefined;
    uncertain.delete(stableFingerprint(denied.source));
    const others = rows.value.filter((row) => row !== denied);
    const accepted = others.filter((row) => row.taskId).length;
    const pending = others.filter((row) => row.stage === 'unconfirmed').length;
    return $t('pipeline.batch.interrupted', {
      accepted,
      pending,
      remaining: others.length - accepted - pending,
    });
  }

  function retainAuthorized(items: Template[]) {
    const usable = new Set(
      items.filter((item) => item.canUse).map((item) => item.releaseId),
    );
    for (const [source, entry] of uncertain) {
      if (!usable.has(entry.releaseId)) uncertain.delete(source);
    }
  }

  async function load(item: Template, signal: AbortSignal) {
    if (!item.canUse) return;
    const data = await getChannels(item.releaseId, signal);
    signal.throwIfAborted();
    const items = data.map((c) => ({
      ...c,
      key: JSON.stringify([c.deviceId, c.channelId]),
    }));
    if (new Set(items.map((c) => c.key)).size !== items.length)
      throw new Error('Ambiguous channel');
    const available = new Set(
      items.map(({ deviceId, channelId }) =>
        stableFingerprint({ releaseId: item.releaseId, deviceId, channelId }),
      ),
    );
    for (const [source, entry] of uncertain) {
      if (entry.releaseId === item.releaseId && !available.has(source))
        uncertain.delete(source);
    }
    releaseId.value = item.releaseId;
    choices.value = items;
  }

  function allowed() {
    const item = current();
    return item?.canUse && item.releaseId === releaseId.value;
  }

  function choose(key: string, checked: boolean) {
    if (
      !allowed() ||
      phase.value !== 'select' ||
      !choices.value.some((c) => c.key === key && c.online)
    )
      return;
    error.value = '';
    if (checked) selected.value.add(key);
    else selected.value.delete(key);
  }

  function back() {
    if (phase.value !== 'preview') return;
    rows.value = [];
    phase.value = 'select';
    error.value = '';
  }

  function valid(row: BatchRow) {
    return (
      allowed() &&
      rows.value.includes(row) &&
      row.source.releaseId === releaseId.value &&
      row.channel.online &&
      selected.value.has(row.channel.key)
    );
  }

  async function test(row: BatchRow, signal: AbortSignal) {
    if (!valid(row)) return;
    row.stage = 'previewing';
    try {
      const frame = await preview(row.source, signal);
      signal.throwIfAborted();
      if (
        typeof frame.hasPerson !== 'boolean' ||
        !Number.isFinite(frame.observedTime) ||
        !frame.imageBase64?.startsWith('/9j/')
      )
        throw new Error('Invalid preview');
      row.frame = frame;
      row.stage = 'decoding';
    } catch (error_) {
      rethrowIfDenied(error_, signal);
      row.stage = 'previewFailed';
    }
  }

  function decoded(row: BatchRow, ok: boolean) {
    if (!valid(row) || row.stage !== 'decoding') return;
    row.stage = ok ? 'ready' : 'previewFailed';
    if (!ok) row.frame = undefined;
  }

  function previewAll() {
    if (!allowed() || phase.value !== 'select') return undefined;
    if (selected.value.size === 0) {
      error.value = $t('pipeline.batch.missing');
      document.querySelector<HTMLElement>('#pipeline-batch-search')?.focus();
      return undefined;
    }
    const input = fields.values();
    if (!input) return undefined;
    return run(async (signal) => {
      error.value = '';
      labels = input.groupName || input.tags.length > 0 ? input : undefined;
      const byKey = new Map(choices.value.map((c) => [c.key, c]));
      rows.value = [...selected.value].map((key) => {
        const channel = byKey.get(key);
        if (!channel?.online) throw new Error('Unavailable channel');
        const { deviceId, channelId } = channel;
        return {
          channel,
          source: { releaseId: releaseId.value, deviceId, channelId },
          stage: 'waiting',
        };
      });
      phase.value = 'preview';
      for (const row of rows.value) {
        signal.throwIfAborted();
        await test(row, signal);
      }
    });
  }

  function retryPreview(row: BatchRow) {
    if (!valid(row) || row.stage !== 'previewFailed' || row.taskId)
      return undefined;
    return run(async (signal) => {
      // Replace the row so late load/error events cannot arm another image.
      const index = rows.value.indexOf(row);
      rows.value[index] = { ...row, frame: undefined };
      const next = rows.value[index];
      if (next) await test(next, signal);
    });
  }

  function target(row: BatchRow): LabelRevision | undefined {
    if (!row.taskId || !labels) return undefined;
    return { ...labels, taskId: row.taskId, labelVersion: 1 };
  }

  async function apply(row: BatchRow, signal: AbortSignal) {
    const desired = target(row);
    if (!desired || !valid(row)) return;
    row.stage = 'saving';
    row.labelAttempted = true;
    const result = await writeLabels(desired, signal);
    signal.throwIfAborted();
    row.conflict = result === 'conflict';
    await check(row, signal);
  }

  async function check(row: BatchRow, signal: AbortSignal): Promise<void> {
    if (!valid(row) || !row.taskId) return;
    row.stage = 'checking';
    try {
      const task = await readTask(
        { ...row.source, taskId: row.taskId },
        signal,
      );
      signal.throwIfAborted();
      row.status = task.status;
      const desired = target(row);
      if (!desired) row.stage = 'created';
      else if (
        row.labelAttempted &&
        !row.conflict &&
        labelsMatch(task, desired)
      )
        row.stage = 'saved';
      else if (task.labelVersion !== 0 || row.conflict) row.stage = 'kept';
      else if (!canEditLabels(task)) row.stage = 'readOnly';
      else if (row.labelAttempted) row.stage = 'labelFailed';
      else await apply(row, signal);
    } catch (error_) {
      rethrowIfDenied(error_, signal);
      row.stage = 'readFailed';
    }
  }

  async function startOne(row: BatchRow, signal: AbortSignal) {
    if (
      !valid(row) ||
      !row.frame ||
      row.taskId ||
      !['ready', 'unconfirmed'].includes(row.stage)
    )
      return;
    row.stage = 'starting';
    const fingerprint = stableFingerprint(row.source);
    const key = uncertain.get(fingerprint)?.key ?? crypto.randomUUID();
    uncertain.set(fingerprint, { key, releaseId: row.source.releaseId });
    try {
      const result = await createTask(row.source, key, signal);
      signal.throwIfAborted();
      if (
        typeof result.taskId !== 'string' ||
        !result.taskId ||
        rows.value.some((r) => r.taskId === result.taskId)
      )
        throw new Error('Invalid task identity');
      row.taskId = result.taskId;
      uncertain.delete(fingerprint);
    } catch (error_) {
      rethrowIfDenied(error_, signal);
      if (
        error_ instanceof ApiRequestError &&
        (error_.meta.httpStatus === 400 || error_.meta.httpStatus === 409)
      ) {
        row.stage = 'rejected';
        uncertain.delete(fingerprint);
      } else {
        row.stage = 'unconfirmed';
      }
      return;
    }
    await check(row, signal);
  }

  async function updateList(signal: AbortSignal) {
    try {
      await refresh(signal);
      signal.throwIfAborted();
      listFailed.value = false;
    } catch (error_) {
      rethrowIfDenied(error_, signal);
      listFailed.value = true;
    }
  }

  function start(list = ready.value) {
    if (
      !allowed() ||
      list.length === 0 ||
      phase.value === 'select' ||
      previewPending.value
    )
      return undefined;
    return run(async (signal) => {
      phase.value = 'results';
      starting.value = list.length;
      const before = created.value;
      try {
        for (const row of list) {
          signal.throwIfAborted();
          await startOne(row, signal);
        }
        signal.throwIfAborted();
        if (created.value > before) await updateList(signal);
      } finally {
        if (!signal.aborted) starting.value = 0;
      }
    }, true);
  }

  function retry(row: BatchRow) {
    if (!valid(row)) return undefined;
    if (row.stage === 'previewFailed') return retryPreview(row);
    if (row.stage === 'unconfirmed') return start([row]);
    if (row.stage !== 'labelFailed' && row.stage !== 'readFailed')
      return undefined;
    return run(async (signal) => {
      const recover = row.stage === 'labelFailed' ? apply : check;
      await recover(row, signal);
      signal.throwIfAborted();
      // A confirmed label change can move a task out of the active filter.
      // Ordinary task lists do not include labels and need no extra read.
      if (organized() && ['kept', 'saved'].includes(row.stage))
        await updateList(signal);
    }, true);
  }

  return reactive({
    fields,
    hidden,
    listFailed,
    interrupted,
    retainAuthorized,
    retryList: () =>
      allowed() && listFailed.value ? run(updateList) : undefined,
    loaded: computed(() => !!releaseId.value),
    starting,
    previewPending,
    choices,
    selected,
    search,
    setSearch(value: string) {
      search.value = value;
    },
    rows,
    phase,
    error,
    visible,
    ready,
    created,
    clear,
    load,
    choose,
    back,
    decoded,
    previewAll,
    start: () => start(),
    retry,
  });
}

export type TaskBatch = ReturnType<typeof useTaskBatch>;
