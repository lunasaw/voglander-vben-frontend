import type { Field } from './use-grant-picker';

import type {
  Action,
  Catalog,
  Change,
  Channel,
  Grant,
  Preview,
  Source,
  Task,
  Template,
} from '#/api/vision/pipeline';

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
import { useAccessStore } from '@vben/stores';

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
  preview,
  publishTemplate,
  setGrant,
} from '#/api/vision/pipeline';
import { $t } from '#/locales';
import {
  stableFingerprint,
  useIdempotentSubmit,
} from '#/views/image/shared/idempotent-submit';

import { actionsFor, matchingGrant } from './presentation';
import { useGrantPicker } from './use-grant-picker';

type Mode = 'grant' | 'review' | 'start';
const grantFields: Field[] = ['userId', 'deviceId', 'channelId'];

function failureCode(error: unknown) {
  if (error instanceof OriginalError) return error.status;
  if (error instanceof ApiRequestError) return error.meta.httpStatus;
  return undefined;
}

export function usePipeline() {
  const auth = useAccessStore();
  const picker = useGrantPicker();
  const invalidGrant = ref<'rights' | Field>();
  const submit = useIdempotentSubmit();
  const catalog = shallowRef<Catalog>();
  const template = computed(() => catalog.value?.items[0]);
  const grants = shallowRef<Grant[]>([]);
  const tasks = shallowRef<Task[]>([]);
  const taskTotal = ref(0);
  const taskPage = ref(1);
  const canList = computed(
    () => template.value?.canUse === true || template.value?.canReview === true,
  );
  const mode = ref<Mode>();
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
  const [Drawer, drawer] = useVbenDrawer({
    closeIconPlacement: 'right',
    openAutoFocus: false,
    onBeforeClose: () => !writing.value,
    onOpened() {
      if (document.activeElement?.closest('.panel')) return;
      if (mode.value)
        focusField(
          { grant: 'userId', start: 'channel', review: 'refresh' }[mode.value],
        );
    },
    onClosed() {
      if (trigger?.isConnected) trigger.focus({ preventScroll: true });
      trigger = undefined;
    },
    onOpenChange(open) {
      if (!open && mode.value) {
        cancel();
        clearPanel();
        error.value = '';
      }
    },
  });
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
  function clearPanel() {
    clearImage();
    clearPreview();
    mode.value = undefined;
    selectedTask.value = undefined;
    channels.value = [];
    channelKey.value = undefined;
    changes.value = [];
    changeTotal.value = 0;
    invalidGrant.value = undefined;
    picker.clear();
  }
  function cancel() {
    pending?.abort();
    pending = undefined;
    busy.value = false;
    writing.value = false;
    drawer.unlock();
  }
  function reset() {
    cancel();
    clearPanel();
    void drawer.close();
    catalog.value = undefined;
    tasks.value = [];
    grants.value = [];
    taskTotal.value = 0;
    taskPage.value = 1;
    error.value = '';
    notice.value = '';
    submit.reset();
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
        reset();
        error.value = $t('pipeline.denied');
      } else if (error_ instanceof OriginalError) {
        const reason =
          status === 409 ? 'pipeline.pending' : 'pipeline.unavailable';
        error.value = $t(status === 410 ? 'pipeline.expired' : reason);
      } else {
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
  async function readTasks(page: number, signal: AbortSignal) {
    const data = await getTasks(page, signal);
    signal.throwIfAborted();
    tasks.value = data.items;
    taskTotal.value = data.total;
    taskPage.value = page;
  }
  async function readGrants(item: Template, signal: AbortSignal) {
    const data = await getGrants(item.releaseId, signal);
    signal.throwIfAborted();
    grants.value = data;
  }
  async function reload(signal: AbortSignal) {
    const data = await getCatalog(signal);
    signal.throwIfAborted();
    catalog.value = data;
    grants.value = [];
    tasks.value = [];
    taskTotal.value = 0;
    const item = template.value;
    if (data.canManage && item) await readGrants(item, signal);
    if (canList.value) await readTasks(1, signal);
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
    if (kind === 'grant' && !catalog.value?.canManage) return undefined;
    if (kind === 'start' && !item.canUse) return undefined;
    if (kind === 'review' && (!task?.canReview || !tasks.value.includes(task)))
      return undefined;
    trigger = event.currentTarget as HTMLElement;
    mode.value = kind;
    selectedTask.value = task;
    drawer.open();
    return loadPanel();
  }
  function loadPanel() {
    const item = template.value;
    if (!item) return undefined;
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
    invalidGrant.value = undefined;
    picker.choose(field, value, grants.value);
    error.value = '';
    if (field === 'deviceId') void more('channelId');
  }
  function saveGrant() {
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
    if (!item || !catalog.value?.canManage) return undefined;
    return run(async (signal) => {
      await setGrant(item.releaseId, grant, signal);
      signal.throwIfAborted();
      await readGrants(item, signal);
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
  watch(
    [() => auth.accessToken, currentSession],
    ([token]) => {
      reset();
      if (token && active) void refresh();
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
    canList,
    taskPage,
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
