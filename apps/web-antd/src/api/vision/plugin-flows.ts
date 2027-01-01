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
