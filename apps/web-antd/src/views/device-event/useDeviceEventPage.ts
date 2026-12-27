import type { DeviceEventApi } from '#/api/device-event';
import type { DeviceEventSseNoticeFrame } from '#/composables/useDeviceEventStream';

import {
  computed,
  onActivated,
  onBeforeUnmount,
  onDeactivated,
  onMounted,
  ref,
  shallowReactive,
  shallowRef,
  watch,
} from 'vue';

import { useAccess } from '@vben/access';
import { useAccessStore } from '@vben/stores';

import {
  classifyDeviceEventError,
  getDeviceEvent,
  getDeviceEventTypes,
  listDeviceEvents,
} from '#/api/device-event';
import { currentSession } from '#/api/session';
import { useDeviceEventStream } from '#/composables/useDeviceEventStream';
import { $t } from '#/locales';

import { dedupePageEvents, parseRevision } from './data';

type Event = DeviceEventApi.DeviceEventVO;
type Query = DeviceEventApi.DeviceEventPageReq & { page: number; size: number };
type Block = '' | 'forbidden' | 'missing' | 'unauthorized';
type Issue = 'invalid' | 'missing' | 'pending';

interface EventState {
  confirmed?: Event;
  issue?: Issue;
  removedAt?: bigint;
  request?: {
    controller: AbortController;
    forList: boolean;
    recheck?: boolean;
  };
  target?: bigint;
}

const defaults = { page: 1, size: 20 };

/**
 * The list owns membership and order. The drawer and the row read the same
 * confirmed event, never the notification. Each request is its own generation:
 * replacing the controller invalidates even a response that ignores abort().
 */
export function useDeviceEventPage(options: {
  closeDrawer: () => void;
  clearDraft: () => void;
}) {
  const access = useAccessStore();
  const { hasAccessByCodes } = useAccess();
  const canQuery = computed(() => hasAccessByCodes(['Device:Device:Query']));
  const authBlocked = ref<Block>('');
  const query = shallowRef<Query>(defaults);
  const eventTypes = shallowRef<DeviceEventApi.DeviceEventTypeItem[]>([]);
  const typesError = ref('');
  const typesLoading = ref(false);
  const loading = ref(false);
  const listError = ref('');
  const missingRow = ref('');
  const total = ref(0);
  const lastReadAt = ref<null | number>(null);
  const states = shallowReactive(new Map<string, EventState>());
  const ids = shallowRef<string[]>([]);
  const selected = ref('');
  const drawer = computed(() => states.get(selected.value));
  const rows = computed(() =>
    ids.value.flatMap((id) => states.get(id)?.confirmed ?? []),
  );

  let active = false;
  let wasHidden = false;
  let awaitingCodes = false;
  let listReady = false;
  let invalidQuery = false;
  let listRequest: AbortController | undefined;
  let typesRequest: AbortController | undefined;
  let refreshTimer: ReturnType<typeof setTimeout> | undefined;

  const stream = useDeviceEventStream({
    canSubscribe: allowed,
    onEvent: onNotice,
    // A rejected query must not be retried by a reconnect health check.
    onHealthProbe: () => (invalidQuery ? loadTypes() : readList(true)),
    onReady: recover,
  });

  function allowed() {
    return (
      active &&
      !authBlocked.value &&
      !awaitingCodes &&
      !!access.accessToken?.trim() &&
      !access.loginExpired &&
      canQuery.value
    );
  }

  function stateFor(id: string) {
    let state = states.get(id);
    if (!state) {
      state = shallowReactive<EventState>({});
      states.set(id, state);
    }
    return state;
  }

  // Retain revision floors in the stream, not historical event details. An
  // old snapshot cannot restore a row just because the current page is empty.
  function releaseIfUnused(id: string) {
    if (!id || selected.value === id || ids.value.includes(id)) return;
    const state = states.get(id);
    if (!state || state.request) return;
    if (state.removedAt === undefined) {
      states.delete(id);
    } else {
      state.confirmed = undefined;
    }
  }

  function cancelList() {
    listRequest?.abort();
    listRequest = undefined;
    loading.value = false;
    clearTimeout(refreshTimer);
    refreshTimer = undefined;
  }

  function cancelDetails() {
    for (const [id, state] of states) {
      state.request?.controller.abort();
      state.request = undefined;
      releaseIfUnused(id);
    }
  }

  function clear(reason: Block = '') {
    authBlocked.value = reason;
    cancelList();
    cancelDetails();
    typesRequest?.abort();
    typesRequest = undefined;
    if (reason === 'unauthorized' || reason === 'forbidden') {
      stream.tripAuthCircuitBreaker(reason);
    } else {
      stream.close();
      stream.resetState();
    }
    options.closeDrawer();
    selected.value = '';
    states.clear();
    ids.value = [];
    total.value = 0;
    lastReadAt.value = null;
    eventTypes.value = [];
    typesLoading.value = false;
    typesError.value = '';
    listError.value = '';
    missingRow.value = '';
    listReady = false;
    invalidQuery = false;
    if (reason) {
      query.value = defaults;
      options.clearDraft();
    }
  }

  function failure(error: unknown) {
    const info = classifyDeviceEventError(error);
    if (info.kind === 'unauthorized' || info.kind === 'forbidden') {
      clear(info.kind);
    } else if (info.kind !== 'abort') {
      return info;
    }
    return undefined;
  }

  // Both initial reads must be allowed to report an authorization failure.
  // A dictionary error alone does not invalidate a successful page.
  function subscribe() {
    if (allowed() && listReady && !typesLoading.value) stream.ensureConnected();
  }

  async function loadTypes() {
    if (!allowed()) return;
    typesRequest?.abort();
    const request = new AbortController();
    typesRequest = request;
    typesLoading.value = true;
    typesError.value = '';
    try {
      const response = await getDeviceEventTypes({ signal: request.signal });
      if (typesRequest === request) eventTypes.value = response.items;
    } catch (error) {
      if (typesRequest !== request) return;
      const info = failure(error);
      if (info) {
        typesError.value =
          info.kind === 'invalid'
            ? $t('deviceEvent.invalid')
            : $t('deviceEvent.typesLoadError');
      }
    } finally {
      if (typesRequest === request) {
        typesRequest = undefined;
        typesLoading.value = false;
        subscribe();
      }
    }
  }

  function confirm(state: EventState, event: Event, source: 'detail' | 'list') {
    const revision = parseRevision(event.revision);
    const previous = parseRevision(state.confirmed?.revision);
    if (revision === null || (previous !== null && revision < previous)) return;
    state.confirmed = event;
    state.removedAt = undefined;
    stream.recordConfirmedRevision(event.eventId, event.revision);
    if (state.target === undefined || revision >= state.target) {
      state.target = undefined;
      if (state.issue !== 'invalid' || source === 'detail')
        state.issue = undefined;
    }
  }

  async function readList(silent = false, correctPage = true) {
    if (!allowed() || (silent && invalidQuery)) return;
    cancelList();
    const request = new AbortController();
    listRequest = request;
    const submitted = query.value;
    loading.value = !silent;
    if (!silent) missingRow.value = '';
    listError.value = '';
    try {
      const response = await listDeviceEvents(submitted, {
        signal: request.signal,
      });
      if (listRequest !== request || submitted !== query.value) return;
      const last = Math.max(1, Math.ceil(response.total / submitted.size));
      if (correctPage && submitted.page > last) {
        query.value = { ...submitted, page: last };
        cancelDetails();
        await readList(silent, false);
        return;
      }
      const items = dedupePageEvents(response.items);
      // Validate the whole snapshot before publishing any item or its total.
      // A stale row is safe only if the higher revision still belongs here.
      const staleMembership = items.some((event) => {
        const state = states.get(event.eventId);
        const revision = parseRevision(event.revision);
        if (revision === null) return true;
        if (state?.removedAt !== undefined && revision < state.removedAt)
          return true;
        const current = state?.confirmed;
        const known = stream.getConfirmedRevision(event.eventId);
        return (
          known !== undefined &&
          revision < known &&
          (!current ||
            (submitted.status && current.status !== submitted.status))
        );
      });
      if (staleMembership) {
        listError.value = $t('deviceEvent.pending');
        return;
      }
      for (const event of items) {
        const state = stateFor(event.eventId);
        confirm(state, event, 'list');
        if (
          state.target !== undefined &&
          !state.request &&
          state.issue !== 'invalid'
        )
          state.issue = 'pending';
      }
      ids.value = items.map((event) => event.eventId);
      if (ids.value.includes(missingRow.value)) missingRow.value = '';
      for (const id of states.keys()) releaseIfUnused(id);
      total.value = response.total;
      lastReadAt.value = Date.now();
      invalidQuery = false;
      listReady = true;
      subscribe();
    } catch (error) {
      if (listRequest !== request) return;
      const info = failure(error);
      if (!info) return;
      invalidQuery = info.kind === 'invalid';
      listError.value = invalidQuery
        ? $t('deviceEvent.invalid')
        : $t('deviceEvent.loadError');
    } finally {
      if (listRequest === request) {
        listRequest = undefined;
        loading.value = false;
      }
    }
  }

  function submit(next: Query) {
    if (!allowed()) return;
    cancelDetails();
    query.value = next;
    invalidQuery = false;
    void readList();
  }

  // A creation, gap or loss of membership invalidates the old total as well
  // as its rows. One request after the burst lets the server fill the page.
  function scheduleList() {
    if (refreshTimer !== undefined || invalidQuery) return;
    cancelList();
    refreshTimer = setTimeout(() => {
      refreshTimer = undefined;
      void readList(true);
    }, 250);
  }

  function remove(id: string) {
    if (ids.value.includes(id)) {
      ids.value = ids.value.filter((item) => item !== id);
      total.value = Math.max(0, total.value - 1);
    }
    scheduleList();
  }

  async function readDetail(id: string, forList = false) {
    if (!id || !allowed()) return;
    const state = stateFor(id);
    if (state.request) {
      state.request.forList ||= forList;
      return;
    }
    const controller = new AbortController();
    state.request = { controller, forList };
    try {
      // Newer notices can arrive while a read is pending. One immediate
      // follow-up is enough. Lag or failure stays visible for explicit retry.
      for (let attempt = 0; attempt < 2; attempt++) {
        const event = await getDeviceEvent(id, { signal: controller.signal });
        if (state.request?.controller !== controller) return;
        if (event.eventId !== id || parseRevision(event.revision) === null) {
          state.issue = 'pending';
          return;
        }
        const previous = state.confirmed?.status;
        confirm(state, event, 'detail');
        lastReadAt.value = Date.now();
        const status = state.confirmed?.status;
        if (query.value.status && previous !== status) {
          if (status === query.value.status) {
            scheduleList();
          } else {
            remove(id);
          }
        }
        if (state.target === undefined) return;
      }
      state.issue = 'pending';
    } catch (error) {
      if (state.request?.controller !== controller) return;
      const info = failure(error);
      if (!info) return;
      if (info.kind === 'notFound') {
        state.removedAt =
          state.target ?? parseRevision(state.confirmed?.revision) ?? undefined;
        state.confirmed = undefined;
        state.target = undefined;
        state.issue = 'missing';
        // A shared read is announced once. Keep a list notice through the
        // silent refill when no drawer is presenting this event's 404.
        missingRow.value = selected.value === id ? '' : id;
        remove(id);
      } else {
        state.issue = info.kind === 'invalid' ? 'invalid' : 'pending';
      }
    } finally {
      if (state.request?.controller === controller) {
        const { recheck } = state.request;
        state.request = undefined;
        if (recheck && selected.value === id && canRecoverDetail(state)) {
          void readDetail(id);
        }
        releaseIfUnused(id);
      }
    }
  }

  function closeDetail() {
    const id = selected.value;
    const state = drawer.value;
    selected.value = '';
    if (state?.request && !state.request.forList) {
      state.request.controller.abort();
      state.request = undefined;
    }
    releaseIfUnused(id);
  }

  function select(id: string) {
    if (!allowed() || !ids.value.includes(id)) return false;
    closeDetail();
    selected.value = id;
    missingRow.value = '';
    void readDetail(id);
    return true;
  }

  function onNotice(
    frame: DeviceEventSseNoticeFrame,
    { gap }: { gap: boolean },
  ) {
    if (!allowed()) return;
    const id = frame.eventId;
    const inList = ids.value.includes(id);
    const isSelected = selected.value === id;
    if (frame.type === 'event.created' || gap || !inList) scheduleList();
    if (!inList && !isSelected && invalidQuery) return;
    // An off-page event may enter the next result. Its announced revision
    // remains a target until that list has been checked against it.
    const state = stateFor(id);
    if (state.target !== undefined && state.target >= frame.revisionBigInt)
      return;
    state.target = frame.revisionBigInt;
    if (
      state.issue !== 'invalid' &&
      (isSelected || (inList && !gap && frame.type === 'event.updated'))
    ) {
      void readDetail(id, inList);
    }
  }

  function canRecoverDetail(state: EventState) {
    return state.issue !== 'invalid' && state.issue !== 'missing';
  }

  function recover() {
    if (!allowed()) return;
    void readList(true);
    const state = drawer.value;
    if (!state || !canRecoverDetail(state)) return;
    // A read that began before the connection opened cannot cover its gap.
    // Keep the current request shared and queue at most one new read.
    if (state.request) state.request.recheck = true;
    else void readDetail(selected.value);
  }

  function visibilityChanged() {
    const hidden = document.visibilityState === 'hidden';
    if (wasHidden && !hidden) recover();
    wasHidden = hidden;
  }

  function start() {
    if (!active) return;
    if (awaitingCodes || !access.accessToken?.trim() || access.loginExpired) {
      clear('unauthorized');
    } else if (canQuery.value) {
      authBlocked.value = '';
      stream.resetState();
      void loadTypes();
      void readList();
    } else {
      clear('missing');
    }
  }

  // Login starts by changing the session, before fresh codes are installed.
  // A repeated token must never make the previous user's permissions usable.
  watch(
    currentSession,
    () => {
      awaitingCodes = true;
      clear('unauthorized');
    },
    { flush: 'sync' },
  );
  watch(
    [
      () => access.accessToken,
      () => access.loginExpired,
      () => access.accessCodes,
      canQuery,
    ],
    (next, previous) => {
      if (next[2] !== previous[2]) awaitingCodes = false;
      clear('unauthorized');
      start();
    },
    { flush: 'sync' },
  );

  function activate() {
    if (active) return;
    active = true;
    wasHidden = document.visibilityState === 'hidden';
    document.addEventListener('visibilitychange', visibilityChanged);
    start();
  }

  function deactivate() {
    if (!active) return;
    active = false;
    document.removeEventListener('visibilitychange', visibilityChanged);
    clear();
  }

  onMounted(activate);
  onActivated(activate);
  onDeactivated(deactivate);
  onBeforeUnmount(deactivate);

  return {
    authBlocked,
    closeDetail,
    drawer,
    eventTypes,
    lastReadAt,
    listError,
    loading,
    loadTypes,
    missingNotice: computed(() => !!missingRow.value),
    page: computed(() => query.value.page),
    pageChange: (page: number, size: number) =>
      submit({ ...query.value, page, size }),
    readList,
    retry: () => readDetail(selected.value),
    retryRow: (id: string) => readDetail(id, true),
    rowState: (id: string) => states.get(id),
    rows,
    select,
    size: computed(() => query.value.size),
    stream,
    submit,
    total,
    typesError,
    typesLoading,
  };
}
