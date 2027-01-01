import type { Ref } from 'vue';

import type {
  FlowCreated,
  FlowNode,
  FlowRecord,
  FlowReference,
  FlowTask,
  FlowTaskAction,
  FlowTaskDetail,
  FlowTaskPage,
  FlowTaskQuery,
  FlowWorker,
  FlowWorkerAction,
  FlowWorkerCommand,
} from '#/api/vision/plugin-flows';

import {
  computed,
  nextTick,
  onBeforeUnmount,
  reactive,
  ref,
  shallowRef,
  watch,
} from 'vue';

import { useMediaQuery } from '@vueuse/core';

import {
  controlFlowTask,
  controlFlowWorker,
  flowErrorStatus,
  getFlowTask,
  getFlowWorker,
  listFlowTasks,
  newFlowRequestId,
  sameBinding,
} from '#/api/vision/plugin-flows';
import { $t } from '#/locales';

import { nodeName, orderedNodes, useFlowSelection } from './flow-selection';

type Confirmation =
  | (FlowWorkerCommand & { kind: 'inference' | 'instance' })
  | { kind: 'task'; target: FlowTask; action: FlowTaskAction };
export interface RuntimeProps {
  active?: boolean;
  pluginNames?: ReadonlyMap<string, string>;
  target?: FlowCreated | FlowReference;
}

const initialFilters = () => ({ keyword: '', pluginId: '', version: '' });
const firstPage = (): FlowTaskQuery => ({ pageNum: 1, pageSize: 20 });
const message = (key: string) => $t(`pluginFlow.${key}`);

export function useFlowRuntime(
  props: RuntimeProps,
  busy: (pending: boolean) => void,
  forbidden: () => void,
  focusTitle: Readonly<Ref<HTMLElement | null>>,
) {
  const narrow = useMediaQuery('(max-width: 800px)');
  const filters = reactive(initialFilters());
  const page = shallowRef<FlowTaskPage>();
  const detail = shallowRef<FlowTaskDetail>();
  const worker = shallowRef<FlowWorker>();
  const confirm = shallowRef<Confirmation>();
  const selection = useFlowSelection(detail);
  const { binding, execution, attempt } = selection;
  const pluginOptions = computed(() => {
    const names = new Map(props.pluginNames);
    for (const node of selection.nodes.value)
      if (!names.has(node.pluginId)) names.set(node.pluginId, nodeName(node));
    for (const task of page.value?.items ?? [])
      for (const { pluginId } of task.plugins)
        if (!names.has(pluginId)) names.set(pluginId, pluginId);
    return [...names].map(([id, name]) => ({ id, name }));
  });
  const selectedId = ref('');
  const savedFilters = shallowRef<FlowTaskQuery>();
  const query = shallowRef(firstPage());

  const loading = ref(false);
  const writing = ref(false);
  const workerLoading = ref(false);
  const denied = ref(false);
  const error = ref('');
  const workerError = ref('');
  const feedback = ref('');
  const expired = ref(false);
  const showDetail = computed(() => !narrow.value || Boolean(selectedId.value));
  const isPython = computed(() => binding.value?.kind === 'yolo.person');
  const canOperate = computed(() => {
    const data = detail.value;
    const node = binding.value;
    return Boolean(
      data &&
      data.task.source === 'DESIGNER' &&
      data.selectedExecutionId === data.executions[0]?.executionId &&
      attempt.value === (execution.value?.attempt ?? 0) &&
      isPython.value &&
      !expired.value &&
      node &&
      data.task.plugins.some((item) => sameBinding(item, node)),
    );
  });
  let request: AbortController | undefined;
  let pendingExecution = '';
  const taskDenied = ref(false);
  const unconfirmed = shallowRef<{ requestId: string; retryOf: string }>();
  let workerRequest: AbortController | undefined;
  let pendingTarget: FlowCreated | undefined;
  let previousTarget: RuntimeProps['target'];
  let previousFocus: HTMLElement | undefined;

  function stopWorker() {
    workerRequest?.abort();
    workerRequest = undefined;
    workerLoading.value = false;
    workerError.value = '';
    worker.value = undefined;
    confirm.value = undefined;
  }
  function clearDetail() {
    stopWorker();
    selectedId.value = '';
    detail.value = undefined;
    pendingTarget = undefined;
    selection.reset();
    unconfirmed.value = undefined;
    taskDenied.value = false;
    expired.value = false;
  }
  function revoke() {
    denied.value = true;
    previousTarget = undefined;
    previousFocus = undefined;
    clearDetail();
    page.value = undefined;
    savedFilters.value = undefined;
    query.value = firstPage();
    Object.assign(filters, initialFilters());
    feedback.value = '';
    error.value = message('forbidden');
    forbidden();
  }
  function handleFailure(reason: unknown, write = false) {
    const status = flowErrorStatus(reason);
    if (status === 401 || status === 403) revoke();
    else if (status === 409) error.value = message('conflict');
    else if (status === 404) error.value = message('missing');
    else if (status === 400) error.value = message('invalid');
    else error.value = message(write ? 'unconfirmed' : 'unavailable');
  }
  function cancel() {
    request?.abort();
    request = undefined;
    pendingExecution = '';
    stopWorker();
    loading.value = false;
    writing.value = false;
    busy(false);
  }
  // Each foreground selection owns its reads. Aborting a request never permits
  // a late response (including its finally block) to update another selection.
  async function run(
    job: (signal: AbortSignal) => Promise<void>,
    write = false,
    executionId = '',
  ) {
    if (writing.value || !props.active) return;
    request?.abort();
    const current = new AbortController();
    request = current;
    pendingExecution = executionId;
    loading.value = true;
    writing.value = write;
    if (write) busy(true);
    feedback.value = '';
    error.value = '';
    try {
      await job(current.signal);
    } catch (error_) {
      if (!current.signal.aborted) handleFailure(error_, write);
    } finally {
      if (request === current) {
        loading.value = false;
        writing.value = false;
        if (write) busy(false);
        request = undefined;
        pendingExecution = '';
      }
    }
  }

  async function refreshWorker(preview?: {
    action: FlowWorkerAction;
    operation?: string;
    record?: FlowRecord;
  }) {
    const node = binding.value;
    if (!node || !isPython.value || writing.value || !props.active) return;
    workerRequest?.abort();
    const current = new AbortController();
    workerRequest = current;
    workerLoading.value = true;
    workerError.value = '';
    feedback.value = '';
    try {
      const fresh = await getFlowWorker(node, current.signal);
      current.signal.throwIfAborted();
      worker.value = fresh;
      if (!preview) return;
      const { action, operation, record } = preview;
      const retryOf = operation ?? record?.invocationId;
      const allowed =
        canOperate.value &&
        fresh.state !== 'UNAVAILABLE' &&
        fresh.actions.includes(action) &&
        (!operation ||
          fresh.operations.some(
            (item) =>
              item.operationId === operation &&
              item.state === 'FAILED' &&
              item.retryable,
          )) &&
        (!record ||
          (selection.records.value.includes(record) &&
            record.nodeId === node.id &&
            record.retryable &&
            record.state === 'FAILED'));
      if (!allowed) {
        workerError.value = message('conflict');
        return;
      }
      confirm.value = {
        kind: record ? 'inference' : 'instance',
        action,
        retryOf,
        target: fresh,
        requestId: newFlowRequestId(),
      };
    } catch (error_) {
      if (current.signal.aborted) return;
      worker.value = undefined;
      const status = flowErrorStatus(error_);
      if (status === 401 || status === 403) revoke();
      else
        workerError.value = message(
          status === 404 ? 'missingWorker' : 'workerError',
        );
    } finally {
      if (workerRequest === current) workerLoading.value = false;
    }
  }
  function selectNode(node: FlowNode, record?: FlowRecord) {
    if (writing.value || loading.value) return;
    const changed = binding.value?.id !== node.id;
    if (changed) stopWorker();
    selection.selectNode(node.id, record?.invocationId);
    if (changed && isPython.value) void refreshWorker();
    if (record)
      document
        .querySelector('#flow-binding-current')
        ?.scrollIntoView?.({ block: 'nearest' });
  }
  function selectRecord(record: FlowRecord) {
    const node = selection.nodes.value.find((n) => n.id === record.nodeId);
    if (node) selectNode(node, record);
  }
  async function loadDetail(
    taskId: string,
    signal: AbortSignal,
    executionId?: string,
    releaseId?: string,
  ) {
    const previous = detail.value;
    const result = await getFlowTask(taskId, signal, executionId);
    signal.throwIfAborted();
    if (releaseId && result.task.releaseId !== releaseId)
      throw new Error('Release changed');
    const nodes = orderedNodes(result.graph);
    const preferred =
      previous?.task.taskId !== taskId && query.value.pluginId
        ? nodes.find(
            (n) =>
              n.pluginId === query.value.pluginId &&
              (!query.value.version || n.version === query.value.version),
          )
        : undefined;
    detail.value = result;
    selectedId.value = taskId;
    taskDenied.value = false;
    expired.value = selection.sync(previous, preferred);
    pendingTarget = undefined;
  }
  async function loadList(signal: AbortSignal) {
    const result = await listFlowTasks(query.value, signal);
    signal.throwIfAborted();
    page.value = result;
  }
  function showTask(task: FlowTask) {
    if (writing.value) return;
    clearDetail();
    selectedId.value = task.taskId;
    void run(async (signal) => {
      await loadDetail(task.taskId, signal, undefined, task.releaseId);
      if (isPython.value) void refreshWorker();
      if (narrow.value) void nextTick(() => focusTitle.value?.focus());
    });
  }
  function showExecution(id: string) {
    const task = detail.value?.task;
    if (!task || writing.value || id === pendingExecution) return;
    // When A is still displayed while B loads, clicking A withdraws B.
    if (id === detail.value?.selectedExecutionId) {
      if (pendingExecution) {
        cancel();
        if (isPython.value) void refreshWorker();
      }
      return;
    }
    stopWorker();
    void run(
      async (signal) => {
        await loadDetail(task.taskId, signal, id, task.releaseId);
        if (isPython.value) void refreshWorker();
      },
      false,
      id,
    );
  }
  function refresh() {
    if (writing.value) return;
    const selected = detail.value;
    const created = pendingTarget;
    const taskId = created?.taskId ?? selectedId.value;
    stopWorker();
    denied.value = false;
    void run(async (signal) => {
      if (taskId) {
        try {
          await loadDetail(
            taskId,
            signal,
            created?.executionId ?? selected?.selectedExecutionId,
            created?.releaseId ?? selected?.task.releaseId,
          );
          unconfirmed.value = undefined;
        } catch (error_) {
          if (!signal.aborted) detail.value = undefined;
          throw error_;
        }
      }
      await loadList(signal);
      if (!taskId && !narrow.value && page.value?.items[0]) {
        const first = page.value.items[0];
        selectedId.value = first.taskId;
        await loadDetail(first.taskId, signal, undefined, first.releaseId);
      }
      if (isPython.value) void refreshWorker();
    });
  }

  function applyQuery(value: FlowTaskQuery) {
    if (writing.value) return;
    clearDetail();
    page.value = undefined;
    query.value = value;
    filters.keyword = value.keyword ?? '';
    filters.pluginId = value.pluginId ?? '';
    filters.version = value.version ?? '';
    void run(loadList);
  }
  function search() {
    const value = filters.pluginId.trim();
    const matches = pluginOptions.value.filter(({ name }) => name === value);
    const pluginId =
      matches.length === 1 &&
      !pluginOptions.value.some(({ id }) => id === value)
        ? (matches[0]?.id ?? value)
        : value;
    const version = filters.version.trim();
    if (
      (version && !pluginId) ||
      (pluginId && !/^[\w.-]{1,128}$/.test(pluginId))
    ) {
      error.value = message('invalidPlugin');
      return;
    }
    savedFilters.value = undefined;
    applyQuery({
      ...firstPage(),
      keyword: filters.keyword.trim() || undefined,
      pluginId: pluginId || undefined,
      version: version || undefined,
    });
  }
  function reset() {
    const destination = savedFilters.value ?? firstPage();
    savedFilters.value = undefined;
    applyQuery(destination);
  }
  function findReferences(node: FlowNode) {
    savedFilters.value ??= query.value;
    applyQuery({
      ...firstPage(),
      pluginId: node.pluginId,
      version: node.version,
    });
  }
  function back() {
    if (writing.value) return;
    const id = selectedId.value;
    cancel();
    clearDetail();
    error.value = '';
    feedback.value = '';
    void nextTick(() =>
      document
        .querySelector<HTMLElement>(`#flow-row-${CSS.escape(id)}`)
        ?.focus(),
    );
  }

  function askTask(action: FlowTaskAction) {
    const task = detail.value?.task;
    if (
      !task ||
      taskDenied.value ||
      !task.actions.includes(action) ||
      loading.value ||
      workerLoading.value
    )
      return;
    previousFocus = document.activeElement as HTMLElement;
    confirm.value = { kind: 'task', action, target: task };
  }
  function askWorker(
    action: FlowWorkerAction,
    operation?: string,
    record?: FlowRecord,
  ) {
    if (
      !canOperate.value ||
      (record && unconfirmed.value?.retryOf === record.invocationId) ||
      loading.value ||
      workerLoading.value ||
      confirm.value
    )
      return;
    previousFocus = document.activeElement as HTMLElement;
    void refreshWorker({ action, operation, record });
  }
  function dismiss() {
    if (writing.value) return;
    confirm.value = undefined;
  }
  function restoreFocus() {
    if (previousFocus?.isConnected) previousFocus.focus();
    else focusTitle.value?.focus();
    previousFocus = undefined;
  }

  async function writeTask(
    command: Extract<Confirmation, { kind: 'task' }>,
    signal: AbortSignal,
  ) {
    const { target, action } = command;
    const executionId = detail.value?.selectedExecutionId;
    let failed: unknown;
    try {
      await controlFlowTask(target, action, signal);
    } catch (error_) {
      const status = flowErrorStatus(error_);
      if (status === 401) throw error_;
      if (status === 403) {
        taskDenied.value = true;
        error.value = message('actionDenied');
        return;
      }
      failed = error_;
    }
    signal.throwIfAborted();
    try {
      await loadDetail(target.taskId, signal, executionId, target.releaseId);
      await loadList(signal);
    } catch (error_) {
      if (!signal.aborted) detail.value = undefined;
      throw error_;
    }
    if (failed) throw failed;
    const state = detail.value?.task.state;
    const done =
      state ===
      { PAUSE: 'PAUSED', RESUME: 'RUNNING', STOP: 'CANCELLED' }[action];
    if (done) feedback.value = message('updated');
    else error.value = message('verifyTask');
  }

  async function writeWorker(
    command: Exclude<Confirmation, { kind: 'task' }>,
    signal: AbortSignal,
  ) {
    const { target, action, kind, retryOf } = command;
    let operation;
    let failed: unknown;
    try {
      operation = await controlFlowWorker(command, signal);
    } catch (error_) {
      const status = flowErrorStatus(error_);
      if (status === 401) throw error_;
      if (status === 403) {
        worker.value = undefined;
        workerError.value = message('actionDenied');
        return;
      }
      failed = error_;
    }
    signal.throwIfAborted();
    // A lost POST response does not prove that the worker did nothing. Read the
    // original execution even if the worker itself is temporarily unreachable.
    if (kind === 'inference' && retryOf)
      unconfirmed.value = { requestId: command.requestId, retryOf };
    worker.value = undefined;
    let fresh: FlowWorker | undefined;
    try {
      fresh = await getFlowWorker(target, signal);
      signal.throwIfAborted();
      worker.value = fresh;
    } catch (error_) {
      const status = flowErrorStatus(error_);
      if (signal.aborted || status === 401 || status === 403) throw error_;
      failed ??= error_;
    }
    if (kind === 'inference' && detail.value) {
      const { task, selectedExecutionId } = detail.value;
      await loadDetail(
        task.taskId,
        signal,
        selectedExecutionId,
        task.releaseId,
      );
    }
    if (failed || !fresh) throw failed ?? new Error('Missing worker readback');
    if (unconfirmed.value?.requestId === command.requestId)
      unconfirmed.value = undefined;
    if (!operation || operation.state === 'FAILED') {
      workerError.value = message('operationFailed');
      return;
    }
    const matched = fresh.operations.some(
      (item) =>
        item.operationId === operation.operationId &&
        item.state === 'SUCCEEDED' &&
        item.action === action &&
        item.retryOf === retryOf,
    );
    const verified =
      kind === 'inference'
        ? selection.records.value.some(
            (item) =>
              item.retryOf === retryOf &&
              item.source === 'MANUAL' &&
              item.state === 'SUCCEEDED',
          )
        : fresh.state === (action === 'STOP' ? 'STOPPED' : 'RUNNING');
    if (matched && verified && fresh.revision !== target.revision)
      feedback.value = message(
        kind === 'inference' ? 'recomputed' : 'verified',
      );
    else workerError.value = message('unconfirmed');
  }
  function submit() {
    const command = confirm.value;
    if (!command || writing.value) return;
    void run(async (signal) => {
      try {
        await (command.kind === 'task'
          ? writeTask(command, signal)
          : writeWorker(command, signal));
      } finally {
        if (!signal.aborted) confirm.value = undefined;
      }
    }, true);
  }

  watch(
    () => [props.active, props.target] as const,
    ([active, target]) => {
      cancel();
      if (!active || (!target && denied.value)) return;
      if (target && target !== previousTarget) {
        previousTarget = target;
        clearDetail();
        savedFilters.value = undefined;
        denied.value = false;
        if ('taskId' in target) {
          pendingTarget = target;
          selectedId.value = target.taskId;
          query.value = firstPage();
          Object.assign(filters, initialFilters());
          page.value = undefined;
        } else {
          applyQuery({ ...firstPage(), ...target });
          return;
        }
      }
      refresh();
    },
    { immediate: true },
  );
  onBeforeUnmount(cancel);
  return {
    ...selection,
    chooseAttempt(value: number) {
      expired.value = false;
      selection.chooseAttempt(value);
    },
    chooseFrame(frame: string) {
      expired.value = false;
      selection.chooseFrame(frame);
    },
    applyQuery,
    askTask,
    askWorker,
    back,
    canOperate,
    confirm,
    denied,
    detail,
    dismiss,
    error,
    expired,
    feedback,
    filters,
    findReferences,
    isPython,
    loading,
    narrow,
    page,
    pluginOptions,
    query,
    refresh,
    refreshWorker,
    reset,
    restoreFocus,
    savedFilters,
    search,
    selectNode,
    selectRecord,
    selectedId,
    showDetail,
    showExecution,
    showTask,
    submit,
    taskDenied,
    unconfirmed,
    worker,
    workerError,
    workerLoading,
    writing,
  };
}
