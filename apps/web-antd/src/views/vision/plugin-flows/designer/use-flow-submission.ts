import type { Problem } from './graph';
import type { useFlowEditor } from './use-flow-editor';

import type { FlowCatalog, FlowCreated } from '#/api/vision/plugin-flows';

import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue';

import {
  createFlow,
  flowErrorStatus,
  getFlowCatalog,
  newFlowRequestId,
  validateFlow,
} from '#/api/vision/plugin-flows';

import { analyze, captureReview, validateDraft } from './graph';
import { t } from './labels';

export function useFlowSubmission(
  editor: ReturnType<typeof useFlowEditor>,
  events: {
    created: (result: FlowCreated) => void;
    busy: (value: boolean) => void;
    locate: (problem: Problem) => void;
    forbidden?: () => void;
  },
) {
  const catalog = shallowRef<FlowCatalog>();
  const loading = ref(false);
  const checking = ref(false);
  const submitting = ref(false);
  const problem = shallowRef<Problem>();
  const feedback = ref('');
  const serviceError = ref('');
  const snapshot = shallowRef<ReturnType<typeof captureReview>>();
  const review = computed(() => snapshot.value?.draft);
  const uncertain = ref(false);
  const dialog = ref(false);
  const locked = computed(
    () =>
      loading.value ||
      checking.value ||
      !!review.value ||
      !catalog.value?.creationEnabled,
  );
  const canRefresh = computed(
    () =>
      !loading.value &&
      !checking.value &&
      !submitting.value &&
      (!review.value || uncertain.value),
  );
  const retryWarning = computed(() => {
    if (!uncertain.value || !review.value) return '';
    if (loading.value) return t('loading');
    if (!catalog.value?.creationEnabled) return t('retryUnavailable');
    const issue = validateDraft(review.value, catalog.value);
    if (!issue) return '';
    return issue.code === 'channel' ? t('retryChannel') : t('retryBinding');
  });
  const canSubmit = computed(
    () =>
      !!review.value &&
      dialog.value &&
      !submitting.value &&
      !loading.value &&
      !!catalog.value?.creationEnabled &&
      !retryWarning.value,
  );
  let request: AbortController | undefined;
  let requestId = '';
  function begin() {
    request?.abort();
    request = new AbortController();
    return request.signal;
  }
  function resetReview() {
    dialog.value = false;
    snapshot.value = undefined;
    uncertain.value = false;
    requestId = '';
  }
  function closeReview() {
    if (submitting.value) return;
    dialog.value = false;
    if (!uncertain.value) resetReview();
  }
  function clearProblem() {
    problem.value = undefined;
    feedback.value = '';
  }
  function denied(status?: number) {
    if (status !== 401 && status !== 403) return false;
    catalog.value = undefined;
    resetReview();
    editor.reset();
    clearProblem();
    serviceError.value = t('forbidden');
    events.forbidden?.();
    return true;
  }
  function report(issue: Problem, message?: string) {
    problem.value = issue;
    feedback.value = message ?? t(issue.code);
    events.locate(issue);
  }
  async function load() {
    if (!canRefresh.value) return;
    const signal = begin();
    loading.value = true;
    serviceError.value = '';
    clearProblem();
    try {
      const result = await getFlowCatalog(signal);
      if (signal.aborted) return;
      catalog.value = result;
      if (result.creationEnabled && editor.dirty && !uncertain.value) {
        const draft = editor.draft;
        const stale =
          draft.channelId &&
          !result.channels.some(
            (c) =>
              c.deviceId === draft.deviceId && c.channelId === draft.channelId,
          );
        const issue = analyze(draft.graph, result.plugins).problem;
        if (stale) report({ code: 'channel', field: 'channel' });
        else if (issue?.code === 'binding') report(issue);
      }
    } catch (error) {
      if (signal.aborted) return;
      const status = flowErrorStatus(error);
      if (!denied(status)) {
        catalog.value = undefined;
        serviceError.value = status === 404 ? t('unavailable') : t('network');
      }
    } finally {
      if (!signal.aborted) loading.value = false;
    }
  }

  async function check() {
    if (!catalog.value || locked.value) return;
    clearProblem();
    const draft = editor.draft;
    const issue = validateDraft(draft, catalog.value);
    if (issue) {
      report(issue);
      return;
    }
    const signal = begin();
    checking.value = true;
    try {
      const result = await validateFlow(draft, signal);
      if (signal.aborted || draft !== editor.draft) return;
      const first = result.issues[0];
      if (first) {
        const nodeId = draft.graph.nodes.find((n) => n.id === first.nodeId)?.id;
        if (first.code === 'CHANNEL_UNAVAILABLE')
          report({ code: 'channel', field: 'channel' }, first.message);
        else {
          let code: Problem['code'] = 'port';
          if (first.code === 'INVALID_CONFIG') code = 'parameter';
          if (first.code === 'PLUGIN_UNAVAILABLE') code = 'binding';
          report({ nodeId, code }, first.message);
        }
        return;
      }
      // Never show a preview for a different graph or an incomplete server order.
      const order = analyze(draft.graph, catalog.value.plugins).order;
      if (
        !result.valid ||
        order.length !== result.order.length ||
        order.some((id, i) => result.order[i] !== id)
      ) {
        feedback.value = t('invalid');
        return;
      }
      const confirmed = captureReview(draft, catalog.value, result.order);
      if (!confirmed) {
        feedback.value = t('invalid');
        return;
      }
      requestId = newFlowRequestId();
      snapshot.value = confirmed;
      dialog.value = true;
    } catch (error) {
      if (!signal.aborted && !denied(flowErrorStatus(error)))
        feedback.value = t('failed');
    } finally {
      if (!signal.aborted) checking.value = false;
    }
  }
  async function submit() {
    if (!canSubmit.value || !review.value || !requestId) return;
    const signal = begin();
    submitting.value = true;
    events.busy(true);
    try {
      const created = await createFlow(review.value, requestId, signal);
      if (signal.aborted) return;
      resetReview();
      editor.reset();
      events.created(created);
    } catch (error) {
      if (signal.aborted) return;
      const status = flowErrorStatus(error);
      if (status === 401 && denied(status)) return;
      if (
        status === 400 ||
        status === 403 ||
        status === 404 ||
        status === 409
      ) {
        resetReview();
        feedback.value = status === 409 ? t('conflict') : t('rejected');
      } else {
        // Only an explicit retry may resubmit the original, immutable draft and key.
        uncertain.value = true;
      }
    } finally {
      if (!signal.aborted) {
        submitting.value = false;
        events.busy(false);
      }
    }
  }
  function deactivate() {
    request?.abort();
    if (submitting.value) {
      uncertain.value = true;
      submitting.value = false;
      events.busy(false);
    }
    closeReview();
    loading.value = false;
    checking.value = false;
    catalog.value = undefined;
    clearProblem();
  }
  watch(() => editor.draft, clearProblem, { flush: 'sync' });
  onBeforeUnmount(deactivate);
  return {
    catalog,
    canRefresh,
    canSubmit,
    loading,
    checking,
    submitting,
    locked,
    problem,
    feedback,
    serviceError,
    review,
    snapshot,
    retryWarning,
    dialog,
    uncertain,
    load,
    check,
    submit,
    closeReview,
    deactivate,
  };
}
