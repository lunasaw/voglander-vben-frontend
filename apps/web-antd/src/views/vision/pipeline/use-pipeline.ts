import type { Field } from './use-grant-picker';

import type {
  Action,
  Catalog,
  Change,
  Channel,
  DraftAction,
  DraftMode,
  Grant,
  Preview,
  Source,
  Task,
  Template,
} from '#/api/vision/pipeline';
import type { TaskFilter } from '#/api/vision/pipeline-tasks';

import {
  computed,
  nextTick,
  onActivated,
  onBeforeUnmount,
  onDeactivated,
  ref,
  shallowRef,
  watch,
} from 'vue';

import { useVbenDrawer } from '@vben/common-ui';
import { useAccessStore, useUserStore } from '@vben/stores';

import { ApiRequestError } from '#/api/request';
import { currentSession } from '#/api/session';
import {
  controlTask,
  createTask,
  getCatalog,
  getChanges,
  getChannels,
  getGrants,
  getOriginal,
  getTasks,
  OriginalError,
  pageSize,
  preview,
  publishTemplate,
  setGrant,
} from '#/api/vision/pipeline';
import { canEditLabels, getOrganized } from '#/api/vision/pipeline-tasks';
import { $t } from '#/locales';
import {
  stableFingerprint,
  useIdempotentSubmit,
} from '#/views/image/shared/idempotent-submit';

import { actionsFor, canReadTasks, matchingGrant } from './presentation';
import { useGrantPicker } from './use-grant-picker';
import { useTaskBatch } from './use-task-batch';
import { useTaskLabels } from './use-task-labels';
import { useTemplateDrafts } from './use-template-drafts';

type Mode = 'batch' | 'grant' | 'labels' | 'review' | 'start' | 'versions';
const grantFields: Field[] = ['userId', 'deviceId', 'channelId'];

function failureCode(error: unknown) {
  if (error instanceof OriginalError) return error.status;
  if (error instanceof ApiRequestError) return error.meta.httpStatus;
  return undefined;
}

export function usePipeline() {
  const auth = useAccessStore();
  const user = useUserStore();
  const picker = useGrantPicker();
  const invalidGrant = ref<'rights' | Field>();
  const submit = useIdempotentSubmit();
  const catalog = shallowRef<Catalog>();
  const selectedRelease = ref<string>();
  const template = computed(() =>
    catalog.value?.items.find((row) => row.releaseId === selectedRelease.value),
  );
  const drafts = useTemplateDrafts(reload, manage);
  const grants = shallowRef<Grant[]>([]);
  const grantRelease = ref<string>();
  const grantsReady = computed(
    () =>
      !!grantRelease.value && grantRelease.value === template.value?.releaseId,
  );
  const tasks = shallowRef<Task[]>([]);
  const taskTotal = ref(0);
  const taskPage = ref(1);
  const canList = computed(() => canReadTasks(catalog.value));
  const mode = ref<Mode>();
  const organized = ref(false);
  const applied = shallowRef<TaskFilter>({});
  const labels = useTaskLabels();
  const listPending = ref(false);
  let ordinaryPage = 1;
  const batch = useTaskBatch(
    run,
    () => (mode.value === 'batch' ? template.value : undefined),
    refreshBatch,
    () => organized.value,
  );
  const channels = shallowRef<Channel[]>([]);
  const channelKey = ref<string>();
  const result = shallowRef<Preview>();
  const ready = ref(false);
  const selectedTask = shallowRef<Task>();
  const changes = shallowRef<Change[]>([]);
  const changePage = ref(1);
  const changeTotal = ref(0);
  const image = ref('');
  const selectedEvent = ref('');
  const zoomed = ref(false);
  const error = ref('');
  const notice = ref('');
  const busy = ref(false);
  const writing = ref(false);
  let pending: AbortController | undefined;
  let trigger: HTMLElement | undefined;
  let active = true;
  const pendingCanvas = computed(
    () =>
      mode.value === 'versions' &&
      drafts.canvasOpen &&
      drafts.dirty &&
      !!drafts.pendingId,
  );
  const [Drawer, drawer] = useVbenDrawer({
    closeIconPlacement: 'right',
    openAutoFocus: false,
    onBeforeClose: () =>
      !writing.value && !drafts.publishedConflict && !pendingCanvas.value,
    onOpened() {
      if (document.activeElement?.closest('.panel')) return;
      if (mode.value)
        focusField(
          {
            batch: 'batch-search',
            labels: 'group',
            grant: 'userId',
            start: 'channel',
            review: 'refresh',
            versions: 'source',
          }[mode.value],
        );
    },
    onClosed() {
      if (trigger?.isConnected) trigger.focus({ preventScroll: true });
      else if (trigger) focusField('tasks-refresh');
      trigger = undefined;
    },
    onOpenChange(open) {
      if (!open && mode.value) {
        const warning = batchExitWarning();
        cancel();
        clearPanel();
        error.value = warning;
      }
    },
  });
  function discardPendingCanvas() {
    if (busy.value || !pendingCanvas.value) return;
    // Only an explicit confirmation may release the pending close guard.
    drafts.clear();
    void drawer.close();
  }

  function focusField(field: string) {
    document.querySelector<HTMLElement>(`#pipeline-${field}`)?.focus();
  }
  function clearImage() {
    if (image.value) URL.revokeObjectURL(image.value);
    image.value = '';
    zoomed.value = false;
    selectedEvent.value = '';
  }
  function clearPreview() {
    result.value = undefined;
    ready.value = false;
  }
  function clearGrants() {
    grantRelease.value = undefined;
    grants.value = [];
  }
  function clearReview() {
    clearImage();
    selectedTask.value = undefined;
    changes.value = [];
    changeTotal.value = 0;
  }
  function clearTasks() {
    tasks.value = [];
    taskTotal.value = 0;
    taskPage.value = 1;
  }
  function clearPanel() {
    clearReview();
    clearPreview();
    mode.value = undefined;
    channels.value = [];
    channelKey.value = undefined;
    invalidGrant.value = undefined;
    picker.clear();
    drafts.clear();
    labels.edit();
    listPending.value = false;
    batch.clear();
  }
  function cancel() {
    pending?.abort();
    pending = undefined;
    busy.value = false;
    writing.value = false;
    drawer.unlock();
  }
  function reset(keepPendingStarts = false) {
    cancel();
    clearPanel();
    void drawer.close();
    catalog.value = undefined;
    selectedRelease.value = undefined;
    clearGrants();
    clearTasks();
    error.value = '';
    notice.value = '';
    submit.reset();
    if (!keepPendingStarts) batch.clear(true);
    clearOrganization();
  }
  function clearOrganization() {
    organized.value = false;
    applied.value = {};
    ordinaryPage = 1;
  }

  // One user operation owns the page until its readback. Closing a read, navigating or changing session invalidates it.
  async function run(
    job: (signal: AbortSignal) => Promise<void>,
    write = false,
  ) {
    if (busy.value || !active || !auth.accessToken) return;
    const request = new AbortController();
    pending = request;
    busy.value = true;
    writing.value = write;
    if (write && mode.value) drawer.lock();
    error.value = '';
    notice.value = '';
    try {
      await job(request.signal);
    } catch (error_) {
      if (request.signal.aborted) return;
      const status = failureCode(error_);
      if (status === 401 || status === 403) {
        const summary =
          status === 403 && mode.value === 'batch'
            ? batch.interrupted()
            : undefined;
        reset(!!summary);
        error.value = [$t('pipeline.denied'), summary]
          .filter(Boolean)
          .join(' ');
      } else if (mode.value === 'versions' && drafts.publishedConflict) {
        // The published conflict has its own explicit discard action.
        error.value = '';
      } else if (mode.value === 'labels' && listPending.value) {
        error.value = $t('pipeline.labels.listFailed');
      } else if (error_ instanceof OriginalError) {
        const reason =
          status === 409 ? 'pipeline.pending' : 'pipeline.unavailable';
        error.value = $t(status === 410 ? 'pipeline.expired' : reason);
      } else {
        if (write && mode.value === 'grant') {
          // Discard the pre-write form. Only a fresh grant list may seed its next edit.
          clearPanel();
          await finish();
          if (request.signal.aborted) return;
        }
        error.value = $t(
          status === 409 ? 'pipeline.conflict' : 'pipeline.failed',
        );
      }
    } finally {
      if (pending === request) {
        busy.value = false;
        writing.value = false;
        drawer.unlock();
        pending = undefined;
      }
    }
  }
  async function readTasks(
    page: number,
    signal: AbortSignal,
    filter = applied.value,
  ) {
    const data = organized.value
      ? await getOrganized(page, filter, signal)
      : await getTasks(page, signal);
    signal.throwIfAborted();
    const last = Math.max(1, Math.ceil(data.total / pageSize));
    if (organized.value && page > last && data.items.length === 0) {
      await readTasks(last, signal, filter);
      return;
    }
    tasks.value = data.items;
    taskTotal.value = data.total;
    taskPage.value = page;
    applied.value = filter;
  }

  function invalidateBatchList() {
    // Keep the page and filters, but never let the old revision seed an edit.
    tasks.value = [];
    taskTotal.value = 0;
  }

  function batchExitWarning() {
    if (mode.value !== 'batch' || !organized.value) return '';
    if (
      batch.rows.some((row) => row.labelAttempted && row.stage === 'readFailed')
    ) {
      invalidateBatchList();
      return $t('pipeline.batch.labelsPending');
    }
    return batch.listFailed ? $t('pipeline.batch.listFailed') : '';
  }

  async function refreshBatch(signal: AbortSignal) {
    const page = organized.value ? taskPage.value : 1;
    try {
      await readTasks(page, signal);
    } catch (error_) {
      if (!signal.aborted && organized.value) invalidateBatchList();
      throw error_;
    }
  }

  function toggleOrganized() {
    if (!canList.value || busy.value || mode.value) return undefined;
    if (!organized.value) ordinaryPage = taskPage.value;
    organized.value = !organized.value;
    applied.value = {};
    clearTasks();
    return listTasks(organized.value ? 1 : ordinaryPage);
  }

  function filterTasks(filter: TaskFilter) {
    if (!organized.value || !canList.value || mode.value || busy.value)
      return undefined;
    clearTasks();
    applied.value = filter;
    return listTasks(1);
  }

  async function refreshLabels(signal: AbortSignal) {
    const taskId = labels.current?.taskId;
    // If refreshing the filtered page fails, the write has already been
    // verified. Only retry the read, never re-submit the old revision.
    listPending.value = true;
    await readTasks(taskPage.value, signal);
    signal.throwIfAborted();
    notice.value = $t(
      tasks.value.some((row) => row.taskId === taskId)
        ? 'pipeline.labels.saved'
        : 'pipeline.labels.moved',
    );
    await finish();
  }

  function saveLabels() {
    const row = labels.current;
    if (
      busy.value ||
      mode.value !== 'labels' ||
      !organized.value ||
      !row ||
      !canEditLabels(row) ||
      listPending.value ||
      !tasks.value.some(
        (task) => task.taskId === row.taskId && canEditLabels(task),
      )
    )
      return undefined;
    const target = labels.prepare();
    if (!target) return undefined;
    return run(async (signal) => {
      const saved = await labels.save(target, signal);
      signal.throwIfAborted();
      syncLabels();
      if (saved) await refreshLabels(signal);
    }, true);
  }

  function syncLabels() {
    const fresh = labels.current;
    if (fresh)
      tasks.value = tasks.value.map((row) =>
        row.taskId === fresh.taskId ? fresh : row,
      );
  }

  function rereadLabels() {
    if (
      mode.value !== 'labels' ||
      !organized.value ||
      (!labels.pending && !listPending.value)
    )
      return undefined;
    return run(async (signal) => {
      const saved = listPending.value || (await labels.reconcile(signal));
      signal.throwIfAborted();
      syncLabels();
      if (saved) await refreshLabels(signal);
    }, true);
  }
  async function readGrants(item: Template, signal: AbortSignal) {
    const data = await getGrants(item.releaseId, signal);
    signal.throwIfAborted();
    if (!Array.isArray(data)) throw new Error('Invalid grant list');
    grants.value = data;
    grantRelease.value = item.releaseId;
  }
  async function reload(signal: AbortSignal, expectedId?: string) {
    clearGrants();
    const data = await getCatalog(signal);
    signal.throwIfAborted();
    const preferred = expectedId ?? selectedRelease.value;
    batch.retainAuthorized(data.items);
    catalog.value = data;
    selectedRelease.value =
      data.items.find((item) => item.releaseId === preferred)?.releaseId ??
      data.items[0]?.releaseId;
    clearTasks();
    const item = template.value;
    if (data.canManage && item) await readGrants(item, signal);
    if (
      (mode.value === 'versions' || mode.value === 'grant') &&
      !data.canManage
    ) {
      reset();
      error.value = $t('pipeline.denied');
      return;
    }
    if (canList.value) await readTasks(1, signal);
    else clearOrganization();
    if (expectedId && expectedId !== item?.releaseId)
      throw new Error('Release not found in catalog');
  }
  function selectRelease(id: string) {
    const next = catalog.value?.items.find((item) => item.releaseId === id);
    if (!next || busy.value || mode.value || next === template.value) return;
    selectedRelease.value = id;
    clearPreview();
    clearGrants();
    error.value = '';
    notice.value = '';
    if (catalog.value?.canManage)
      void run((signal) => readGrants(next, signal));
  }
  function refresh() {
    return run(reload);
  }
  function listTasks(page: number) {
    return run((signal) => readTasks(page, signal));
  }
  function publish() {
    if (!catalog.value?.canManage || template.value) return undefined;
    return run(async (signal) => {
      await publishTemplate(signal);
      signal.throwIfAborted();
      await reload(signal);
    }, true);
  }
  async function finish() {
    writing.value = false;
    drawer.unlock();
    await drawer.close();
  }
  function openPanel(kind: Mode, event: Event, task?: Task) {
    const item = template.value;
    if (!item || busy.value || mode.value) return undefined;
    if ((kind === 'grant' || kind === 'versions') && !catalog.value?.canManage)
      return undefined;
    if (kind === 'grant' && !grantsReady.value) return undefined;
    if ((kind === 'start' || kind === 'batch') && !item.canUse)
      return undefined;
    if (kind === 'labels') {
      if (
        !organized.value ||
        !task ||
        !tasks.value.includes(task) ||
        !canEditLabels(task)
      )
        return undefined;
      labels.edit(task);
    }
    if (kind === 'review' && (!task?.canReview || !tasks.value.includes(task)))
      return undefined;
    trigger = event.currentTarget as HTMLElement;
    mode.value = kind;
    selectedTask.value = task;
    drawer.open();
    return loadPanel();
  }
  function manage(job: (signal: AbortSignal) => Promise<void>, write = false) {
    if (mode.value !== 'versions' || !catalog.value?.canManage)
      return undefined;
    return run(job, write);
  }
  function listDrafts(page: number) {
    const item = template.value;
    if (!item || drafts.publishedConflict) return undefined;
    return manage((signal) => drafts.list(page, item.releaseId, signal));
  }
  async function openLiteFlow(event: Event) {
    const item = template.value;
    if (!item || !catalog.value?.canManage) return;
    const loading = openPanel('versions', event);
    const request = pending;
    if (!loading || !request) return;
    // viewRelease uses manage itself. Wait for the version list to release
    // the page lock, then check the same panel and catalog are still active.
    await loading;
    if (
      request.signal.aborted ||
      error.value ||
      mode.value !== 'versions' ||
      !catalog.value?.canManage ||
      template.value !== item ||
      busy.value
    )
      return;
    if (!drafts.versions.some((row) => row.releaseId === item.releaseId)) {
      error.value = $t('pipeline.versions.missingRelease');
      return;
    }
    await drafts.viewRelease(item.releaseId);
  }

  function openDraft(id: string) {
    if (
      !drafts.items.some((row) => row.draftId === id) &&
      id !== drafts.pendingId
    )
      return undefined;
    return manage((signal) => drafts.open(id, signal));
  }
  // A read-only canvas may show a different template or historical release.
  // Viewing it must never retarget the selected current release.
  const sourceMismatch = computed(() => {
    const viewed = drafts.releaseCanvas;
    const source = drafts.source;
    return (
      !!viewed && (!source?.current || viewed.releaseId !== source.releaseId)
    );
  });
  const canCreateDraft = computed(
    () =>
      mode.value === 'versions' &&
      !!catalog.value?.canManage &&
      !busy.value &&
      !drafts.draft &&
      !drafts.pendingId &&
      !!drafts.source?.current &&
      !sourceMismatch.value,
  );
  function createDraft(kind: DraftMode) {
    if (!canCreateDraft.value) return undefined;
    return manage((signal) => drafts.create(kind, signal), true);
  }
  function commitDraft(action: DraftAction) {
    if (drafts.publishedConflict) return undefined;
    if (action === 'save') {
      const invalid = drafts.validateFields();
      if (invalid) {
        if (invalid !== 'canvas') focusField(invalid);
        return undefined;
      }
    }
    return manage(async (signal) => {
      await drafts.commit(action, signal);
      signal.throwIfAborted();
      if (action === 'publish' && drafts.draft?.state === 'PUBLISHED') {
        notice.value = $t('pipeline.versions.done', {
          name: template.value?.templateName,
        });
        await finish();
      }
    }, true);
  }
  function loadPanel() {
    const item = template.value;
    if (!item) return undefined;
    if (mode.value === 'labels') return undefined;
    if (mode.value === 'batch' && item.canUse)
      return run((signal) => batch.load(item, signal));
    if (mode.value === 'versions') return listDrafts(1);
    if (mode.value === 'review') return listChanges(1);
    if (mode.value === 'grant')
      return run(async (signal) => {
        if (!picker.options.userId.page) await picker.load('userId', signal);
        if (!picker.options.deviceId.page)
          await picker.load('deviceId', signal);
        if (picker.draft.deviceId && !picker.options.channelId.page)
          await picker.load('channelId', signal);
      });
    return run(async (signal) => {
      const data = await getChannels(item.releaseId, signal);
      signal.throwIfAborted();
      channels.value = data;
    });
  }
  function more(field: Field) {
    return run((signal) => picker.load(field, signal));
  }
  function choose(field: Field, value: string) {
    if (mode.value !== 'grant' || !grantsReady.value) return;
    invalidGrant.value = undefined;
    picker.choose(field, value, grants.value);
    error.value = '';
    if (field === 'deviceId') void more('channelId');
  }
  function saveGrant() {
    if (mode.value !== 'grant' || !grantsReady.value) return undefined;
    const missing = grantFields.find((field) => !picker.draft[field]);
    if (missing || !(picker.draft.canUse || picker.draft.canReview)) {
      invalidGrant.value = missing ?? 'rights';
      focusField(invalidGrant.value);
      return undefined;
    }
    invalidGrant.value = undefined;
    return updateGrant({ ...picker.draft });
  }
  function updateGrant(grant: Grant) {
    const item = template.value;
    if (!item || !catalog.value?.canManage || !grantsReady.value)
      return undefined;
    return run(async (signal) => {
      const id = user.userInfo?.id ?? user.userInfo?.userId;
      const affectsSelf = !id || String(id) === grant.userId;
      clearGrants();
      if (affectsSelf) {
        // A lost acknowledgement must not leave old task controls or review data visible.
        catalog.value = undefined;
        clearOrganization();
        clearTasks();
        clearReview();
      }
      await setGrant(item.releaseId, grant, signal);
      signal.throwIfAborted();
      await (affectsSelf
        ? reload(signal, item.releaseId)
        : readGrants(item, signal));
      signal.throwIfAborted();
      const saved = matchingGrant(grants.value, grant);
      if (
        !!saved?.canUse !== grant.canUse ||
        !!saved?.canReview !== grant.canReview
      )
        throw new Error('Grant changed');
      if (mode.value) await finish();
    }, true);
  }

  function selectChannel(key: string) {
    channelKey.value = key;
    clearPreview();
    error.value = '';
  }
  const channelOptions = computed(() =>
    channels.value.map((c) => ({
      value: JSON.stringify([c.deviceId, c.channelId]),
      disabled: !c.online,
      label: [
        c.deviceName || c.deviceId,
        c.channelName || c.channelId,
        c.online ? '' : $t('pipeline.offline'),
      ]
        .filter(Boolean)
        .join(' / '),
    })),
  );
  function source(): Source | undefined {
    const chosen =
      channels.value[
        channelOptions.value.findIndex((o) => o.value === channelKey.value)
      ];
    if (!chosen?.online || !template.value?.canUse) return undefined;
    return {
      releaseId: template.value.releaseId,
      deviceId: chosen.deviceId,
      channelId: chosen.channelId,
    };
  }
  function testFrame() {
    const data = source();
    if (!data) {
      error.value = $t('pipeline.missingChannel');
      focusField('channel');
      return undefined;
    }
    clearPreview();
    return run(async (signal) => {
      const frame = await preview(data, signal);
      signal.throwIfAborted();
      if (
        typeof frame.hasPerson !== 'boolean' ||
        !Number.isFinite(frame.observedTime) ||
        !frame.imageBase64?.startsWith('/9j/')
      )
        throw new Error('Invalid preview');
      result.value = frame;
    });
  }
  function badImage() {
    clearPreview();
    clearImage();
    error.value = $t('pipeline.unavailable');
  }
  function start() {
    const data = source();
    if (!data || !result.value || !ready.value) return undefined;
    return run(async (signal) => {
      const key = submit.begin(stableFingerprint(data));
      const created = await createTask(data, key, signal);
      signal.throwIfAborted();
      await readTasks(1, signal);
      submit.reset();
      notice.value = $t('pipeline.accepted', { id: created.taskId });
      await finish();
    }, true);
  }
  function control(task: Task, action: Action) {
    if (!tasks.value.includes(task) || !actionsFor(task).includes(action))
      return undefined;
    return run(async (signal) => {
      await controlTask(task.taskId, action, signal);
      signal.throwIfAborted();
      await readTasks(taskPage.value, signal);
    }, true);
  }
  function listChanges(page: number) {
    const task = selectedTask.value;
    if (!task?.canReview || busy.value) return undefined;
    clearImage();
    changes.value = [];
    changeTotal.value = 0;
    changePage.value = page;
    return run(async (signal) => {
      const data = await getChanges(task.taskId, page, signal);
      signal.throwIfAborted();
      changes.value = data.items;
      changeTotal.value = data.total;
    });
  }
  function showOriginal(row: Change) {
    const task = selectedTask.value;
    if (
      busy.value ||
      !task?.canReview ||
      row.taskId !== task.taskId ||
      row.evidenceStatus !== 'READY' ||
      !changes.value.includes(row)
    )
      return undefined;
    clearImage();
    return run(async (signal) => {
      const blob = await getOriginal(task.taskId, row.eventId, signal);
      signal.throwIfAborted();
      image.value = URL.createObjectURL(blob);
      selectedEvent.value = row.eventId;
      await nextTick();
      if (!signal.aborted) focusField('image');
    });
  }
  // After an interrupted readback the previous save is locked. Bring the
  // recovery action and its adjacent message into the drawer viewport.
  watch(
    () =>
      mode.value === 'versions' &&
      !busy.value &&
      !!error.value &&
      !!drafts.pendingId,
    (retry) => {
      if (!retry) return;
      const button = document.querySelector<HTMLElement>(
        '#pipeline-reread-draft',
      );
      button?.focus({ preventScroll: true });
      button?.scrollIntoView({ block: 'center', behavior: 'instant' });
    },
    { flush: 'post' },
  );
  const identity = [
    () => auth.accessToken,
    currentSession,
    () => user.userInfo?.id ?? user.userInfo?.userId,
  ] as const;
  // Cancel old work synchronously even if the next login gets the same token.
  // Only a token rotation within the same login may keep unresolved starts.
  watch(
    [...identity],
    ([token, generation, account], [oldToken, oldGeneration, oldAccount]) => {
      reset(
        !!token &&
          !!oldToken &&
          account !== undefined &&
          account !== null &&
          oldAccount === account &&
          generation === oldGeneration,
      );
    },
    { flush: 'sync' },
  );
  // Wait for the current tick's login/logout mutations to settle before loading.
  watch(
    [...identity],
    ([token]) => {
      if (token && active && user.userInfo) void refresh();
    },
    { immediate: true },
  );
  onDeactivated(() => {
    active = false;
    reset();
  });
  onActivated(() => {
    if (!active) {
      active = true;
      void refresh();
    }
  });
  onBeforeUnmount(() => {
    active = false;
    reset();
  });
  return {
    Drawer,
    drawer,
    mode,
    catalog,
    template,
    grants,
    grantsReady,
    drafts,
    pendingCanvas,
    discardPendingCanvas,
    selectRelease,
    listDrafts,
    openLiteFlow,
    openDraft,
    sourceMismatch,
    canCreateDraft,
    createDraft,
    commitDraft,
    canList,
    taskPage,
    organized,
    toggleOrganized,
    filterTasks,
    batch,
    labels,
    saveLabels,
    rereadLabels,
    listPending,
    tasks,
    taskTotal,
    channelKey,
    channelOptions,
    result,
    ready,
    selectedTask,
    selectedEvent,
    changes,
    changePage,
    changeTotal,
    image,
    zoomed,
    error,
    notice,
    busy,
    writing,
    picker,
    grantFields,
    invalidGrant,
    refresh,
    publish,
    listTasks,
    openPanel,
    loadPanel,
    more,
    choose,
    saveGrant,
    updateGrant,
    selectChannel,
    testFrame,
    badImage,
    start,
    control,
    listChanges,
    showOriginal,
    clearImage,
  };
}
