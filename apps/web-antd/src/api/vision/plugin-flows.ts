import { z } from '@vben/common-ui';

import { requestWithErrorMeta } from '#/api/request';

const root = '/api/v1/vision/plugin-flows';
const id = z
  .string()
  .regex(/^[\w.-]{1,128}$/)
  .refine((value) => !['.', '..'].includes(value));
const nodeId = z.string().regex(/^[A-Za-z][\w-]{0,39}$/);
const requestKey = z.string().regex(/^[\w-]{16,96}$/);
const text = z.string().min(1).max(250);
const count = z.number().int().nonnegative();
const metric = z.number().min(0).max(255);
const port = z.enum(['frame', 'image', 'metric', 'result']);
const binding = z.object({
  pluginId: id,
  version: z.string().min(1).max(48),
  instanceId: id,
});
const parameter = z.object({
  key: z.enum(['threshold', 'confidenceMin']),
  label: text.max(60),
  min: metric,
  max: metric,
  defaultValue: metric,
  step: metric.min(0.001),
});
const plugin = binding.extend({
  kind: id,
  name: text.max(80),
  category: z.enum(['SOURCE', 'STORAGE', 'ANALYSIS', 'FILTER', 'OUTPUT']),
  runtime: z.enum(['BUILTIN', 'PYTHON']),
  input: port.optional(),
  output: port.optional(),
  terminal: z.boolean(),
  available: z.boolean(),
  reason: text.optional(),
  parameters: z.array(parameter).max(3),
});
const channel = z.object({
  deviceId: text.max(128),
  channelId: text.max(128),
  deviceName: z.string().max(255),
  channelName: z.string().max(255),
});
const catalog = z.object({
  creationEnabled: z.boolean(),
  reason: text.optional(),
  plugins: z.array(plugin),
  channels: z.array(channel),
});
const node = binding.extend({
  id: nodeId,
  kind: id,
  x: count.max(4096),
  y: count.max(2400),
  config: z.object({
    confidenceMin: z.number().min(0).max(1).optional(),
    threshold: metric.optional(),
  }),
});
const edge = z.object({
  from: nodeId,
  fromPort: port,
  to: nodeId,
  toPort: port,
});
const graph = z.object({
  nodes: z.array(node).min(1).max(12),
  edges: z.array(edge).max(11),
});
const draft = channel.pick({ deviceId: true, channelId: true }).extend({
  taskName: text
    .max(64)
    .refine((name) => name === name.trim() && !/\p{Cc}/u.test(name)),
  intervalSeconds: count.min(5).max(3600),
  graph,
});
const issue = z.object({ code: id, message: text, nodeId: nodeId.optional() });
const validation = z.object({
  valid: z.boolean(),
  issues: z.array(issue).max(32),
  order: z.array(nodeId).max(12),
});
const created = z.object({ taskId: id, releaseId: id, executionId: id });

export type FlowCatalog = z.infer<typeof catalog>;
export type FlowChannel = z.infer<typeof channel>;
export type FlowPlugin = z.infer<typeof plugin>;
export type FlowParameter = z.infer<typeof parameter>;
export type FlowPort = z.infer<typeof port>;
export type FlowGraph = z.infer<typeof graph>;
export type FlowNode = z.infer<typeof node>;
export type FlowEdge = z.infer<typeof edge>;
export type FlowBinding = z.infer<typeof binding>;
export type FlowDraft = z.infer<typeof draft>;
export type FlowValidation = z.infer<typeof validation>;
export type FlowIssue = z.infer<typeof issue>;
export type FlowCreated = z.infer<typeof created>;

export function newFlowRequestId() {
  return [...crypto.getRandomValues(new Uint8Array(16))]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}

export function flowErrorStatus(error: unknown): number | undefined {
  return (error as undefined | { meta?: { httpStatus?: number } })?.meta
    ?.httpStatus;
}

async function read<T>(
  path: string,
  schema: z.ZodType<T>,
  signal: AbortSignal,
  params?: object,
): Promise<T> {
  const result = await requestWithErrorMeta<unknown>(root + path, {
    method: 'GET',
    signal,
    params,
  });
  signal.throwIfAborted();
  return schema.parse(result);
}

async function post<T>(
  path: string,
  data: object,
  schema: z.ZodType<T>,
  signal: AbortSignal,
): Promise<T> {
  const result = await requestWithErrorMeta<unknown>(root + path, {
    method: 'POST',
    signal,
    data,
    replayAfterRefresh: false,
  });
  signal.throwIfAborted();
  return schema.parse(result);
}

export function getFlowCatalog(signal: AbortSignal): Promise<FlowCatalog> {
  return read('/catalog', catalog, signal);
}

export function validateFlow(
  input: FlowDraft,
  signal: AbortSignal,
): Promise<FlowValidation> {
  return post('/validate', draft.parse(input), validation, signal);
}

export function createFlow(
  input: FlowDraft,
  requestId: string,
  signal: AbortSignal,
): Promise<FlowCreated> {
  return post(
    '/tasks',
    { requestId: requestKey.parse(requestId), task: draft.parse(input) },
    created,
    signal,
  );
}

const taskAction = z.enum(['PAUSE', 'RESUME', 'STOP']);
const task = channel.extend({
  taskId: id,
  taskName: text.max(128),
  source: z.enum(['DESIGNER', 'PERSON_TEMPLATE']),
  releaseId: id,
  intervalSeconds: count.min(5),
  state: z.enum([
    'SCHEDULED',
    'RUNNING',
    'PAUSED',
    'CANCELLING',
    'COMPLETED',
    'PARTIAL_COMPLETED',
    'FAILED',
    'CANCELLED',
  ]),
  health: text.max(32),
  frameCount: count,
  lastFrameAt: count.optional(),
  plugins: z.array(binding).max(12),
  version: count,
  actions: z.array(taskAction).max(3),
});
const taskPage = z.object({ items: z.array(task).max(100), total: count });
const execution = z.object({
  executionId: id,
  attempt: count,
  state: z.enum([
    'PENDING',
    'RUNNING',
    'RETRY_WAIT',
    'SUCCEEDED',
    'FAILED',
    'MISSED',
    'CANCELLED',
  ]),
  startedAt: count.optional(),
  finishedAt: count.optional(),
  errorCode: text.max(128).optional(),
});
const invocation = binding.extend({
  invocationId: id,
  executionId: id,
  attempt: count.positive(),
  frameId: id,
  nodeId,
  source: z.enum(['INITIAL', 'AUTO', 'MANUAL']),
  state: z.enum(['RUNNING', 'SUCCEEDED', 'FAILED', 'SKIPPED']),
  startedAt: count,
  durationMs: count.optional(),
  summary: z.string().min(1).max(256).optional(),
  metric: z.enum(['brightness', 'contrast']).optional(),
  value: metric.optional(),
  threshold: metric.optional(),
  belowThreshold: z.boolean().optional(),
  errorCode: text.max(128).optional(),
  retryOf: id.optional(),
  retryable: z.boolean(),
});
const detail = z.object({
  task,
  graph,
  executions: z.array(execution).max(50),
  selectedExecutionId: id.optional(),
  records: z.array(invocation).max(200),
  recordLimit: count.min(1).max(200),
  truncated: z.boolean(),
  windowStartedAt: count,
});
const workerAction = z.enum(['START', 'STOP', 'RESTART', 'RETRY']);
const operation = z.object({
  operationId: id,
  action: workerAction,
  state: z.enum(['SUCCEEDED', 'FAILED']),
  startedAt: count,
  durationMs: count,
  retryable: z.boolean(),
  retryOf: id.optional(),
  errorCode: text.max(128).optional(),
});
const worker = binding.extend({
  state: z.enum(['RUNNING', 'STOPPED', 'IDLE', 'FAILED', 'UNAVAILABLE']),
  revision: id,
  actions: z.array(workerAction).max(4),
  reason: text.optional(),
  affected: z
    .array(
      z.object({
        taskId: id,
        taskName: text.max(128),
        state: text.max(32),
        deviceName: channel.shape.deviceName.optional(),
        channelName: channel.shape.channelName.optional(),
      }),
    )
    .max(100),
  affectedTotal: count,
  operations: z.array(operation).max(32),
});

export type FlowTask = z.infer<typeof task>;
export type FlowTaskPage = z.infer<typeof taskPage>;
export type FlowTaskAction = z.infer<typeof taskAction>;
export type FlowTaskDetail = z.infer<typeof detail>;
export type FlowExecution = z.infer<typeof execution>;
export type FlowRecord = z.infer<typeof invocation>;
export type FlowWorker = z.infer<typeof worker>;
export type FlowOperation = z.infer<typeof operation>;
export type FlowWorkerAction = z.infer<typeof workerAction>;
export type FlowReference = Pick<FlowBinding, 'pluginId' | 'version'>;
export interface FlowTaskQuery extends Partial<FlowReference> {
  pageNum: number;
  pageSize: number;
  keyword?: string;
}

export function sameBinding(left: FlowBinding, right: FlowBinding) {
  return (
    left.instanceId === right.instanceId &&
    left.pluginId === right.pluginId &&
    left.version === right.version
  );
}

export function listFlowTasks(
  query: FlowTaskQuery,
  signal: AbortSignal,
): Promise<FlowTaskPage> {
  const { pageNum, pageSize, keyword, pluginId, version } = query;
  return read('/tasks', taskPage, signal, {
    pageNum,
    pageSize,
    keyword,
    pluginId,
    version,
  });
}

export async function getFlowTask(
  taskId: string,
  signal: AbortSignal,
  executionId?: string,
): Promise<FlowTaskDetail> {
  const result = await read(
    `/tasks/${id.parse(taskId)}`,
    detail,
    signal,
    executionId ? { executionId: id.parse(executionId) } : undefined,
  );
  const {
    selectedExecutionId: selected,
    executions,
    records,
    graph: plan,
  } = result;
  if (
    result.task.taskId !== taskId ||
    (executionId && selected !== executionId) ||
    (selected && !executions.some((item) => item.executionId === selected)) ||
    records.some(
      (item) =>
        item.executionId !== selected ||
        !plan.nodes.some((n) => n.id === item.nodeId && sameBinding(n, item)),
    )
  ) {
    throw new Error('Mismatched plugin flow');
  }
  return result;
}

export async function controlFlowTask(
  target: FlowTask,
  action: FlowTaskAction,
  signal: AbortSignal,
) {
  if (target.source !== 'DESIGNER' || !target.actions.includes(action))
    throw new Error('Task action unavailable');
  const result = await post(
    `/tasks/${id.parse(target.taskId)}/control`,
    { action, expectedVersion: target.version },
    z.object({ taskId: id }),
    signal,
  );
  if (result.taskId !== target.taskId)
    throw new Error('Mismatched control target');
}

export async function getFlowWorker(
  target: FlowBinding,
  signal: AbortSignal,
): Promise<FlowWorker> {
  const result = await read(
    `/instances/${id.parse(target.instanceId)}`,
    worker,
    signal,
  );
  if (
    !sameBinding(target, result) ||
    result.affected.length > result.affectedTotal
  )
    throw new Error('Mismatched instance');
  return result;
}

export interface FlowWorkerCommand {
  target: FlowWorker;
  action: FlowWorkerAction;
  requestId: string;
  retryOf?: string;
}

export async function controlFlowWorker(
  command: FlowWorkerCommand,
  signal: AbortSignal,
): Promise<FlowOperation> {
  const { target, action, requestId, retryOf } = command;
  if (
    !target.actions.includes(action) ||
    target.state === 'UNAVAILABLE' ||
    (action === 'RETRY') !== Boolean(retryOf)
  )
    throw new Error('Instance action unavailable');
  const result = await post(
    `/instances/${id.parse(target.instanceId)}/control`,
    {
      action,
      expectedRevision: target.revision,
      confirmed: true,
      requestId: requestKey.parse(requestId),
      ...(retryOf ? { retryOf: id.parse(retryOf) } : {}),
    },
    z.object({ instanceId: id, operation }),
    signal,
  );
  if (
    result.instanceId !== target.instanceId ||
    result.operation.action !== action ||
    result.operation.retryOf !== retryOf
  )
    throw new Error('Mismatched operation');
  return result.operation;
}
