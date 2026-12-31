import type {
  LabelRevision,
  OrganizedTask,
  TaskLabels,
} from '#/api/vision/pipeline-tasks';

import { reactive, ref, shallowRef } from 'vue';

import {
  canEditLabels,
  labelsMatch,
  readTask,
  rethrowIfDenied,
  writeLabels,
} from '#/api/vision/pipeline-tasks';
import { $t } from '#/locales';

export function validText(input: string, limit: number) {
  if (/\p{Cc}/u.test(input)) return false;
  // Both limits are defined in Unicode code points, not UTF-16 code units.
  let count = 0;
  for (const _point of input.trim()) {
    count += 1;
    if (count > limit) return false;
  }
  return true;
}

export type LabelFields = ReturnType<typeof useLabelFields>;

export function useLabelFields() {
  const group = ref('');
  const tags = ref<string[]>([]);
  const tag = ref('');
  const invalid = ref<'group' | 'limit' | 'tag'>();
  function reject(field: 'group' | 'limit' | 'tag') {
    invalid.value = field;
    document
      .querySelector<HTMLElement>(
        field === 'group' ? '#pipeline-group' : '#pipeline-tag',
      )
      ?.focus();
    return false;
  }
  function reset(data?: TaskLabels) {
    group.value = data?.groupName ?? '';
    tags.value = data ? [...data.tags] : [];
    tag.value = '';
    invalid.value = undefined;
  }
  function add() {
    const value = tag.value.trim();
    if (!value || !validText(tag.value, 20)) return reject('tag');
    if (!tags.value.includes(value)) {
      if (tags.value.length >= 8) return reject('limit');
      tags.value.push(value);
    }
    tag.value = '';
    invalid.value = undefined;
    return true;
  }
  function values(): TaskLabels | undefined {
    if (!validText(group.value, 32)) {
      reject('group');
      return undefined;
    }
    if (tag.value && !add()) return undefined;
    group.value = group.value.trim();
    return { groupName: group.value, tags: [...tags.value] };
  }
  return reactive({
    group,
    tags,
    tag,
    invalid,
    reset,
    add,
    values,
    change(field: 'group' | 'tag', value: string) {
      if (field === 'group') group.value = value;
      else tag.value = value;
      invalid.value = undefined;
    },
    remove(index: number) {
      tags.value.splice(index, 1);
      invalid.value = undefined;
    },
  });
}

interface Pending {
  target: LabelRevision;
  conflict: boolean;
}

export function useTaskLabels() {
  const fields = useLabelFields();
  const current = shallowRef<OrganizedTask>();
  const conflict = ref(false);
  const error = ref('');
  const pending = shallowRef<Pending>();

  function edit(row?: OrganizedTask) {
    current.value = row;
    fields.reset(row);
    conflict.value = false;
    error.value = '';
    pending.value = undefined;
  }

  function prepare() {
    const row = current.value;
    if (!row || conflict.value || pending.value || !canEditLabels(row))
      return undefined;
    const values = fields.values();
    if (!values) return undefined;
    if (
      labelsMatch(row, {
        ...values,
        taskId: row.taskId,
        labelVersion: row.labelVersion,
      })
    ) {
      error.value = $t('pipeline.labels.unchanged');
      return undefined;
    }
    return {
      ...values,
      taskId: row.taskId,
      labelVersion: row.labelVersion + 1,
    };
  }

  async function reconcile(signal: AbortSignal) {
    const row = current.value;
    const request = pending.value;
    if (!row || !request) return false;
    try {
      const fresh = await readTask(row, signal);
      signal.throwIfAborted();
      if (fresh.labelVersion < row.labelVersion)
        throw new Error('Stale label revision');
      current.value = fresh;
      pending.value = undefined;
      if (!request.conflict && labelsMatch(fresh, request.target)) return true;
      if (
        request.conflict ||
        fresh.labelVersion !== row.labelVersion ||
        !canEditLabels(fresh)
      ) {
        conflict.value = true;
        error.value = '';
      } else {
        error.value = $t('pipeline.labels.notSaved');
      }
    } catch (error_) {
      rethrowIfDenied(error_, signal);
      error.value = $t('pipeline.labels.unconfirmed');
    }
    return false;
  }

  async function save(target: LabelRevision, signal: AbortSignal) {
    const result = await writeLabels(target, signal);
    signal.throwIfAborted();
    if (result === 'invalid') {
      error.value = $t('pipeline.labels.rejected');
      return false;
    }
    pending.value = { target, conflict: result === 'conflict' };
    return reconcile(signal);
  }

  return reactive({
    current,
    fields,
    pending,
    error,
    conflict,
    edit,
    prepare,
    save,
    reconcile,
    restore: () => edit(current.value),
  });
}
