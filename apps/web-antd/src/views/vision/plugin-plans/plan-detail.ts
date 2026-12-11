export interface AssignedExecution {
  taskId: string;
  executionId: string;
  revision: string;
}

const planId = /^vplan_[a-f0-9]{32}$/;
const safeId = /^[a-zA-Z0-9_-]{1,128}$/;

export class PlanDetailError extends Error {
  constructor(readonly status: number) {
    super(`Vision plan detail request failed (${status})`);
  }
}

function assignmentFrom(
  row: Record<string, unknown>,
): AssignedExecution | undefined {
  const {
    authorizedExecutionTaskId: taskId,
    authorizedExecutionId: executionId,
    assignmentRevision: revision,
  } = row;
  if (
    taskId === undefined &&
    executionId === undefined &&
    revision === undefined
  )
    return;
  if (taskId === null && executionId === null && revision === null) return;
  if (
    typeof taskId !== 'string' ||
    !safeId.test(taskId) ||
    taskId.startsWith('vplan_') ||
    typeof executionId !== 'string' ||
    !safeId.test(executionId) ||
    typeof revision !== 'string' ||
    !/^[1-9][0-9]*$/.test(revision)
  )
    throw new PlanDetailError(502);
  return { taskId, executionId, revision };
}

export function createPlanDetailApi(
  apiPrefix: string,
  getToken: () => null | string | undefined,
) {
  return {
    async detail(id: string, signal: AbortSignal) {
      if (!planId.test(id)) throw new PlanDetailError(400);
      const token = getToken();
      if (!token) throw new PlanDetailError(401);
      const url = new URL(
        apiPrefix.replace(/\/$/, '') + '/api/v1/vision/plugins/tasks/' + id,
        window.location.origin,
      );
      if (url.origin !== window.location.origin || url.search || url.hash)
        throw new PlanDetailError(400);
      const pending = AbortSignal.any([signal, AbortSignal.timeout(15_000)]);
      pending.throwIfAborted();
      const response = await fetch(url, {
        method: 'GET',
        cache: 'no-store',
        credentials: 'same-origin',
        mode: 'same-origin',
        redirect: 'error',
        referrerPolicy: 'no-referrer',
        signal: pending,
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${token}`,
        },
      });
      if (!response.ok) throw new PlanDetailError(response.status);
      if (!response.headers.get('content-type')?.startsWith('application/json'))
        throw new PlanDetailError(502);
      const payload: unknown = await response.json();
      pending.throwIfAborted();
      if (getToken() !== token) throw new PlanDetailError(401);
      if (!payload || typeof payload !== 'object')
        throw new PlanDetailError(502);
      const row = payload as Record<string, unknown>;
      const {
        title,
        pluginId,
        version,
        detectorId,
        profileId,
        state,
        deviceEvaluation,
      } = row;
      if (
        row.id !== id ||
        typeof title !== 'string' ||
        typeof state !== 'string' ||
        typeof deviceEvaluation !== 'string' ||
        typeof pluginId !== 'string' ||
        !/^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)+$/.test(pluginId) ||
        typeof version !== 'string' ||
        !/^(0|[1-9]\d{0,7})(\.(0|[1-9]\d{0,7})){2}$/.test(version) ||
        typeof detectorId !== 'string' ||
        !/^fixture(\.[a-z][a-z0-9-]*)+$/.test(detectorId) ||
        typeof profileId !== 'string' ||
        !/^[a-z0-9][a-z0-9.-]{0,47}$/.test(profileId)
      )
        throw new PlanDetailError(502);
      return {
        id,
        title,
        pluginId,
        version,
        detectorId,
        profileId,
        state,
        deviceEvaluation,
        assignment: assignmentFrom(row),
      };
    },
  };
}
