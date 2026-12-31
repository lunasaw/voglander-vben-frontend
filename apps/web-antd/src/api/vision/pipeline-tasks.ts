import type { Source, Task } from './pipeline';

import { ApiRequestError, requestWithErrorMeta } from '#/api/request';

import { pageSize } from './pipeline';

export interface TaskLabels {
  groupName: string;
  tags: string[];
}

export interface LabelRevision extends TaskLabels {
  labelVersion: number;
  taskId: string;
}

export interface OrganizedTask extends LabelRevision, Task {
  canEditLabels: boolean;
}

export interface TaskFilter {
  groupName?: string;
  releaseId?: string;
  tag?: string;
  taskId?: string;
}

const root = '/api/v1/vision/pipeline-tasks';

export function isOrganized(task: Task): task is OrganizedTask {
  return (
    'canEditLabels' in task &&
    typeof task.canEditLabels === 'boolean' &&
    'groupName' in task &&
    typeof task.groupName === 'string' &&
    'tags' in task &&
    Array.isArray(task.tags) &&
    task.tags.every((tag) => typeof tag === 'string') &&
    'labelVersion' in task &&
    typeof task.labelVersion === 'number' &&
    Number.isSafeInteger(task.labelVersion) &&
    task.labelVersion >= 0
  );
}

export function canEditLabels(task: Task): task is OrganizedTask {
  return (
    isOrganized(task) && task.canEditLabels && task.labelVersion < 2_147_483_647
  );
}

export function rethrowIfDenied(error: unknown, signal: AbortSignal) {
  signal.throwIfAborted();
  if (
    error instanceof ApiRequestError &&
    (error.meta.httpStatus === 401 || error.meta.httpStatus === 403)
  )
    throw error;
}

export async function getOrganized(
  pageNum: number,
  filter: TaskFilter,
  signal: AbortSignal,
) {
  const result = await requestWithErrorMeta<{
    items: OrganizedTask[];
    total: number;
  }>(`${root}/organized`, {
    method: 'GET',
    // An explicitly empty group selects ungrouped tasks. Undefined means all.
    params: { pageNum, pageSize, ...filter },
    signal,
  });
  signal.throwIfAborted();
  if (
    !Array.isArray(result.items) ||
    !result.items.every(isOrganized) ||
    !Number.isSafeInteger(result.total) ||
    result.total < result.items.length
  )
    throw new Error('Invalid organized task list');
  return result;
}

export async function readTask(
  source: Source & { taskId: string },
  signal: AbortSignal,
) {
  const { items, total } = await getOrganized(
    1,
    { taskId: source.taskId },
    signal,
  );
  const [row] = items;
  if (
    total !== 1 ||
    !row ||
    row.taskId !== source.taskId ||
    row.releaseId !== source.releaseId ||
    row.channelId !== source.channelId ||
    row.deviceId !== source.deviceId
  )
    throw new Error('Cannot verify the requested task');
  return row;
}

export function labelsMatch(row: LabelRevision, target: LabelRevision) {
  return (
    row.taskId === target.taskId &&
    row.labelVersion === target.labelVersion &&
    row.groupName === target.groupName &&
    row.tags.length === target.tags.length &&
    row.tags.every((tag, index) => tag === target.tags[index])
  );
}

// The write response alone cannot replace the authorized read. Even a missing
// acknowledgement must be reconciled before offering a second write.
export async function writeLabels(target: LabelRevision, signal: AbortSignal) {
  const { taskId, groupName, tags, labelVersion } = target;
  if (!/^[\w-]{1,128}$/.test(taskId) || taskId.startsWith('vplan_'))
    throw new Error('Invalid pipeline task');
  try {
    const result = await requestWithErrorMeta<LabelRevision>(
      `${root}/${taskId}/labels`,
      {
        method: 'POST',
        data: { expectedVersion: labelVersion - 1, groupName, tags },
        signal,
        replayAfterRefresh: false,
      },
    );
    signal.throwIfAborted();
    return labelsMatch(result, target) ? 'accepted' : 'unknown';
  } catch (error) {
    rethrowIfDenied(error, signal);
    if (error instanceof ApiRequestError) {
      if (error.meta.httpStatus === 409) return 'conflict';
      if (error.meta.httpStatus === 400) return 'invalid';
    }
    return 'unknown';
  }
}
