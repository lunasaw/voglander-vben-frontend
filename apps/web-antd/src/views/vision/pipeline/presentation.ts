import type { Action, Catalog, Grant } from '#/api/vision/pipeline';

// Historical use grants keep existing tasks visible but never grant new starts.
export function canReadTasks(catalog?: Catalog) {
  if (!catalog?.items.length) return false;
  return (
    !catalog.canManage ||
    catalog.items.length > 1 ||
    catalog.items.some((item) => item.canUse || item.canReview)
  );
}

export function actionsFor(task: {
  canControl: boolean;
  status: string;
}): Action[] {
  if (!task.canControl) return [];
  switch (task.status) {
    case 'ACCEPTED': {
      return ['STOP'];
    }
    case 'RUNNING': {
      return ['PAUSE', 'STOP'];
    }
    case 'PAUSED': {
      return ['RESUME', 'STOP'];
    }
    default: {
      return [];
    }
  }
}

export function analysisOf(task: {
  taskId: string;
  hasPerson?: boolean;
  lastAnalysisTime?: number;
}) {
  return Number.isFinite(task.lastAnalysisTime) &&
    typeof task.hasPerson === 'boolean'
    ? task.hasPerson
    : undefined;
}

export function latestChange<T extends { taskId: string }>(task: {
  canReview: boolean;
  latestEvent?: T;
  taskId: string;
}) {
  return task.canReview && task.latestEvent?.taskId === task.taskId
    ? task.latestEvent
    : undefined;
}
export function matchingGrant(
  rows: Grant[],
  target: Pick<Grant, 'channelId' | 'deviceId' | 'userId'>,
) {
  return rows.find(
    (row) =>
      row.userId === target.userId &&
      row.deviceId === target.deviceId &&
      row.channelId === target.channelId,
  );
}
