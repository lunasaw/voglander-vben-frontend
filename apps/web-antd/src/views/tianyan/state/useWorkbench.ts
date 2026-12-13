import type {
  Capabilities,
  EventQuery,
  EventRow,
  FeedFrame,
  Observation,
  Position,
  RecentEvidence,
  ReferenceRoute,
  Region,
  TargetType,
  Task,
} from '../api/types';

import {
  computed,
  onBeforeUnmount,
  onMounted,
  ref,
  shallowRef,
  watch,
} from 'vue';

import { createFeedConnection, tianyan } from '../api';
import {
  activeRouteLegs,
  canFollowNeighbor,
  compactObservations,
  orderObservations,
  revisionStore,
} from './model';

const taskStorage = 'voglander.tianyan.selected-task';
const allowedSamples = {
  PERSON_DEMO: ['P-01', 'P-02'],
  VEHICLE_DEMO: ['V-01', 'V-02'],
};
const permanent = new Set([
  'FAILED',
  'POLICY_REVOKED',
  'STOPPED',
  'COMPLETED',
  'CANCELLED',
]);
const safeStorage = (id?: string) => {
  try {
    if (id === undefined) return sessionStorage.getItem(taskStorage) ?? '';
    if (id) sessionStorage.setItem(taskStorage, id);
    else sessionStorage.removeItem(taskStorage);
  } catch {
    return '';
  }
  return '';
};

export function useWorkbench() {
  const capabilities = shallowRef<Capabilities>();
  const disposed = new AbortController();
  const ready = computed(() => capabilities.value?.enabled === true);
  const issue = ref('');
  const actionError = ref('');
  const loading = ref(true);
  const mutation = ref(false);
  const selectedRegion = shallowRef<Region>();
  const regions = ref<Region[]>([]);
  const regionPath = ref<Region[]>([]);
  const regionQ = ref('');
  const regionNext = ref('');
  const regionBusy = ref(false);
  const targetType = ref<TargetType>('VEHICLE_DEMO');
  const targetRef = ref('V-01');
  const targetSamples = computed(() => allowedSamples[targetType.value]);
  const lastRequest = new Map<string, string>();
  const eventRows = ref<EventRow[]>([]);
  const eventCursor = ref('');
  const eventBusy = ref(false);
  const recentRows = ref<RecentEvidence[]>([]);
  const recentCollapsed = ref(false);
  const buckets = ref<{ count: number; label: string; regionCode: string }[]>(
    [],
  );
  const tasks = ref<Task[]>([]);
  const task = shallowRef<Task>();
  const before = ref('');
  const historyBusy = ref(false);
  const observations = ref<Observation[]>([]);
  const eventDetail = shallowRef<EventRow>();
  const selectedObservation = ref('');
  const pending = computed(() => {
    const index = selectedObservation.value
      ? observations.value.findIndex(
          (o) => o.observationId === selectedObservation.value,
        )
      : -1;
    return index < 0 ? 0 : observations.value.length - index - 1;
  });
  const activeObservation = computed(() =>
    selectedObservation.value
      ? observations.value.find(
          (x) => x.observationId === selectedObservation.value,
        )
      : observations.value.at(-1),
  );
  const latestHit = computed(
    () =>
      observations.value.findLast((o) => o.kind === 'HIT') ??
      task.value?.observedLatest,
  );
  const evidenceId = computed(
    () =>
      eventDetail.value?.evidenceId ??
      (activeObservation.value?.kind === 'HIT'
        ? activeObservation.value.evidenceId
        : undefined) ??
      undefined,
  );
  const cameraHits = computed(() => {
    const byCamera = new Map<string, Observation>();
    for (const row of observations.value) {
      if (row.kind === 'HIT' && row.cameraId && row.position)
        byCamera.set(row.cameraId, row);
    }
    return [...byCamera.values()].reverse();
  });
  const cameraEvidence = computed(() => {
    const rows = Object.values(task.value?.lastEvidenceByCamera ?? {}).concat(
      observations.value,
    );
    const byCamera = new Map<string, Observation>();
    for (const row of orderObservations(rows)) {
      if (row.kind === 'HIT' && row.cameraId && row.evidenceId)
        byCamera.set(row.cameraId, row);
    }
    return [...byCamera.values()].reverse();
  });
  const nodes = computed(() => compactObservations(observations.value));
  const eventSearch = ref('');
  const eventKind = ref('');
  const autoLocked = ref(false);
  const bubblePaused = ref(false);
  const dragging = ref(false);
  const popup = ref<'layers' | 'region' | 'search' | 'tasks'>();
  const follow = ref<'catching-up' | 'closed' | 'offline' | 'ready'>('closed');
  const notice = ref('');
  const mapTarget = shallowRef<{
    position: Position;
    reason: 'focus' | 'neighbor';
  }>();
  const routes = ref<ReferenceRoute[]>([]);
  const routeBusy = ref(false);
  let queryRequest: AbortController | undefined;
  let eventQuerySnapshot: EventQuery | undefined;
  let viewport: string | undefined;
  let viewportTimer: ReturnType<typeof setTimeout> | undefined;
  let regionRequest: AbortController | undefined;
  let taskRequest: AbortController | undefined;
  let currentRouteRequest: AbortController | undefined;
  let workspaceFeed: AbortController | undefined;
  let taskFeed: AbortController | undefined;
  let neighborRequest: AbortController | undefined;
  let searchTimer: ReturnType<typeof setTimeout> | undefined;
  let regionTimer: ReturnType<typeof setTimeout> | undefined;
  let refreshTimer: ReturnType<typeof setTimeout> | undefined;
  let neighbors = new Map<string, Region>();
  let quietSince = Date.now();
  let serverDelta = 0;
  let workspaceCursor: null | string | undefined;
  let observationRevision = revisionStore<Observation>();
  const eventRevision = revisionStore<EventRow>();
  const eventTombstones = new Map<string, number>();
  let refreshPending = false;
  function mergeEvent(row: EventRow) {
    if (row.revision > (eventTombstones.get(row.eventId) ?? -1))
      eventRevision.upsert(row.eventId, row);
  }
  const now = () => Date.now() + serverDelta;

  function filter(): EventQuery {
    const time = now();
    return {
      bbox: eventSearch.value.trim() ? undefined : viewport,
      from: new Date(time - 15 * 60_000).toISOString(),
      to: new Date(time).toISOString(),
      kind: eventKind.value || undefined,
      q: eventSearch.value.trim() || undefined,
      regionCode: selectedRegion.value?.code,
      regionVersion: capabilities.value!.regionVersion,
    };
  }
  async function loadEvents(older = false) {
    if (!ready.value || (older && (!eventCursor.value || eventBusy.value)))
      return;
    if (!older) {
      queryRequest?.abort();
      queryRequest = new AbortController();
    }
    const ctl = queryRequest!;
    if (!ctl || ctl.signal.aborted) return;
    if (!older) {
      eventCursor.value = '';
      eventQuerySnapshot = filter();
    }
    const params = eventQuerySnapshot;
    if (!params) return;
    eventBusy.value = true;
    try {
      if (older) {
        const page = await tianyan.events(
          { ...params, cursor: eventCursor.value, limit: 50 },
          ctl.signal,
        );
        if (ctl.signal.aborted) return;
        for (const row of page.items) mergeEvent(row);
        eventCursor.value = page.nextCursor ?? '';
      } else {
        const [page, counts, recent] = await Promise.all([
          tianyan.events({ ...params, limit: 50 }, ctl.signal),
          tianyan.aggregates(params, ctl.signal),
          tianyan.recent({ ...params, limit: 5 }, ctl.signal),
        ]);
        if (ctl.signal.aborted) return;
        eventRevision.clear();
        for (const row of page.items) mergeEvent(row);
        eventCursor.value = page.nextCursor ?? '';
        buckets.value = counts.items;
        recentRows.value = recent.items.filter(
          (row) => row.revision > (eventTombstones.get(row.eventId) ?? -1),
        );
      }
      listEvents();
    } catch {
      if (!ctl.signal.aborted)
        notice.value = '事件目录暂时不可用，稍后可重试。';
    } finally {
      if (!ctl.signal.aborted) {
        eventBusy.value = false;
        if (refreshPending) {
          refreshPending = false;
          scheduleRefresh();
        }
      }
    }
  }
  function setViewport(bbox: string) {
    if (bbox === viewport) return;
    viewport = bbox;
    if (task.value || eventDetail.value || eventSearch.value.trim()) return;
    clearTimeout(viewportTimer);
    viewportTimer = setTimeout(() => {
      void loadEvents();
    }, 250);
  }
  function listEvents() {
    eventRows.value = eventRevision
      .values()
      .sort(
        (a, b) =>
          Date.parse(b.occurredAt) - Date.parse(a.occurredAt) ||
          b.eventId.localeCompare(a.eventId),
      );
  }
  async function loadRegions(append = false) {
    if (!ready.value || (append && !regionNext.value)) return;
    regionRequest?.abort();
    const ctl = new AbortController();
    regionRequest = ctl;
    regionBusy.value = true;
    try {
      const page = await tianyan.regions(
        {
          cursor: append ? regionNext.value : undefined,
          limit: 50,
          parentCode: regionPath.value.at(-1)?.code,
          q: regionQ.value.trim() || undefined,
          version: capabilities.value!.regionVersion,
        },
        ctl.signal,
      );
      if (ctl.signal.aborted) return;
      regions.value = append ? [...regions.value, ...page.items] : page.items;
      regionNext.value = page.nextCursor ?? '';
    } catch {
      if (!ctl.signal.aborted) {
        regions.value = [];
        notice.value = '行政目录暂时不可用。';
      }
    } finally {
      if (!ctl.signal.aborted) regionBusy.value = false;
    }
  }
  function browseRegion(region?: Region, back?: number, fromLookup = false) {
    regionPath.value =
      back === undefined
        ? region
          ? [...(fromLookup ? [] : regionPath.value), region]
          : []
        : regionPath.value.slice(0, back);
    regionQ.value = '';
    regionNext.value = '';
    regions.value = [];
    if (region && !region.hasChildren) {
      regionRequest?.abort();
      regionBusy.value = false;
    } else void loadRegions();
  }
  async function setRegion(region?: Region) {
    if (selectedRegion.value?.code !== region?.code) {
      // The replacement directory may be slow or fail. Don't leave old
      // evidence or selectable events under the new region in the meantime.
      // Keep the thumbnail strip collapsed when leaving an open detail.
      // Opening a thumbnail also requests a ticket for the new region.
      recentCollapsed.value = !!eventDetail.value && !task.value;
      eventDetail.value = undefined;
      eventRevision.clear();
      eventRows.value = [];
      recentRows.value = [];
      buckets.value = [];
      if (mapTarget.value?.reason === 'focus' && !task.value)
        mapTarget.value = undefined;
    }
    selectedRegion.value = region;
    viewport = undefined;
    clearTimeout(viewportTimer);
    quietSince = now();
    neighbors = new Map();
    neighborRequest?.abort();
    if (region && isCity(region)) {
      neighborRequest = new AbortController();
      const ctl = neighborRequest;
      try {
        const page = await tianyan.neighbors(
          region.code,
          capabilities.value!.regionVersion,
          ctl.signal,
        );
        if (!ctl.signal.aborted)
          neighbors = new Map(page.items.map((row) => [row.code, row]));
      } catch {
        /* No authorized neighbor list means no movement. */
      }
    }
  }
  function isCity(region: Region) {
    return ['CITY', 'PREFECTURE', 'city', 'prefecture'].includes(region.level);
  }
  function applyRegion() {
    void setRegion(regionPath.value.at(-1));
    popup.value = undefined;
    void loadEvents();
  }
  function openEvent(row: EventRow) {
    recentCollapsed.value = false;
    eventDetail.value = row;
    popup.value = undefined;
    if (row.position)
      mapTarget.value = { position: row.position, reason: 'focus' };
  }
  function openRecent(row: RecentEvidence) {
    openEvent(
      eventRows.value.find((x) => x.eventId === row.eventId) ?? {
        cameraId: row.cameraId,
        cameraName: row.cameraName,
        eventId: row.eventId,
        evidenceId: row.evidenceId,
        kind: 'EVENT',
        occurredAt: row.occurredAt,
        position: row.position,
        receivedAt: row.occurredAt,
        regionCode: row.regionCode ?? '',
        revision: 0,
        title: row.title ?? '事件抓拍',
      },
    );
  }
  function review(observation: Observation) {
    eventDetail.value = undefined;
    if (
      !observations.value.some(
        (item) => item.observationId === observation.observationId,
      )
    )
      storeObs(observation);
    selectedObservation.value = observation.observationId;
    if (observation.kind === 'HIT' && observation.position) {
      mapTarget.value = { position: observation.position, reason: 'focus' };
    }
  }
  function followLatest() {
    selectedObservation.value = '';
    eventDetail.value = undefined;
    if (
      activeObservation.value?.kind === 'HIT' &&
      activeObservation.value.position
    ) {
      mapTarget.value = {
        position: activeObservation.value.position,
        reason: 'focus',
      };
    }
  }

  async function refreshTasks() {
    try {
      const page = await tianyan.tasks(disposed.signal);
      if (!disposed.signal.aborted) tasks.value = page.items;
    } catch {
      /* Keep read-only cached list until reconnect; task API still adjudicates access. */
    }
  }
  function clearTask() {
    taskRequest?.abort();
    taskFeed?.abort();
    currentRouteRequest?.abort();
    task.value = undefined;
    observations.value = [];
    selectedObservation.value = '';
    routes.value = [];
    routeBusy.value = false;
    before.value = '';
    observationRevision = revisionStore<Observation>();
    safeStorage('');
  }
  function storeObs(row: Observation) {
    if (row.taskId !== task.value?.taskId) return;
    if (observationRevision.upsert(row.observationId, row)) settleObs();
  }
  function settleObs() {
    observations.value = orderObservations(observationRevision.values());
  }
  async function loadHistory() {
    const id = task.value?.taskId;
    const ctl = taskRequest;
    if (!id || !ctl || !before.value || historyBusy.value) return;
    historyBusy.value = true;
    try {
      const page = await tianyan.observations(id, before.value, ctl.signal);
      if (ctl.signal.aborted || task.value?.taskId !== id) return;
      for (const row of page.items)
        observationRevision.upsert(row.observationId, row);
      settleObs();
      before.value = page.nextBefore ?? '';
    } catch {
      if (!ctl.signal.aborted)
        notice.value = '更早记录暂时加载失败，不影响当前回看。';
    } finally {
      if (!ctl.signal.aborted) historyBusy.value = false;
    }
  }
  async function selectTask(id: string, preserveFocus = false) {
    const previousFocus = preserveFocus ? selectedObservation.value : '';
    clearTask();
    historyBusy.value = false;
    eventDetail.value = undefined;
    popup.value = undefined;
    const ctl = new AbortController();
    taskRequest = ctl;
    try {
      const snapshot = await tianyan.task(id, ctl.signal);
      if (ctl.signal.aborted) return;
      task.value = snapshot;
      const page = await tianyan.observations(id, undefined, ctl.signal);
      if (ctl.signal.aborted) return;
      for (const row of page.items)
        observationRevision.upsert(row.observationId, row);
      settleObs();
      if (
        previousFocus &&
        observations.value.some((o) => o.observationId === previousFocus)
      )
        selectedObservation.value = previousFocus;
      before.value = page.nextBefore ?? '';
      safeStorage(id);
      const latest = snapshot.observedLatest;
      if (
        latest?.kind === 'HIT' &&
        latest.position &&
        !selectedObservation.value
      ) {
        mapTarget.value = { position: latest.position, reason: 'focus' };
      }
      startStream(id, snapshot.snapshotCursor);
    } catch {
      if (!ctl.signal.aborted) {
        clearTask();
        notice.value = '任务不可访问，或暂时无法加载。';
      }
    }
  }
  async function createTask() {
    if (
      !selectedRegion.value ||
      !ready.value ||
      mutation.value ||
      !targetSamples.value.includes(targetRef.value)
    )
      return;
    const data = {
      regionCode: selectedRegion.value.code,
      regionVersion: capabilities.value!.regionVersion,
      targetRef: targetRef.value,
      targetType: targetType.value,
    };
    const signature = JSON.stringify(data);
    const key = lastRequest.get(signature) || crypto.randomUUID();
    lastRequest.set(signature, key);
    mutation.value = true;
    actionError.value = '';
    try {
      const result = await tianyan.create(data, key);
      lastRequest.delete(signature);
      if (disposed.signal.aborted) return;
      await Promise.all([refreshTasks(), selectTask(result.taskId)]);
    } catch {
      if (!disposed.signal.aborted)
        actionError.value = '创建任务失败。请核对区域与演练权限，稍后可重试。';
    } finally {
      mutation.value = false;
    }
  }
  async function stopTask() {
    const id = task.value?.taskId;
    if (mutation.value || !id || !task.value || permanent.has(task.value.state))
      return;
    const signature = 'stop:' + id;
    const key = lastRequest.get(signature) || crypto.randomUUID();
    lastRequest.set(signature, key);
    mutation.value = true;
    actionError.value = '';
    try {
      await tianyan.stop(id, key);
      lastRequest.delete(signature);
      if (disposed.signal.aborted) return;
      if (task.value?.taskId === id && taskRequest) {
        const current = await tianyan.task(id, taskRequest.signal);
        if (
          task.value?.taskId === id &&
          current.revision >= task.value.revision
        )
          task.value = current;
      }
      await refreshTasks();
    } catch {
      if (!disposed.signal.aborted)
        actionError.value = '停止请求未确认，可以原样重试。';
    } finally {
      mutation.value = false;
    }
  }
  const isRunning = computed(
    () => !!task.value && !permanent.has(task.value.state),
  );
  function scheduleRefresh() {
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => {
      if (eventBusy.value) {
        refreshPending = true;
        return;
      }
      if (!eventDetail.value && !selectedObservation.value && !popup.value)
        void loadEvents();
    }, 400);
  }
  function applyFrame(frame: FeedFrame, live: boolean, taskId?: string) {
    if (frame.payload) {
      if (frame.type === 'observation.upsert')
        frame.observation = frame.payload as Observation;
      if (frame.type === 'event.upsert')
        frame.event = frame.payload as EventRow;
      if (frame.type === 'task.state') frame.task = frame.payload as Task;
    }
    if (frame.type === 'observation.upsert' && frame.observation && taskId) {
      storeObs(frame.observation);
      if (
        !selectedObservation.value &&
        activeObservation.value?.kind === 'HIT' &&
        activeObservation.value.observationId ===
          frame.observation.observationId &&
        frame.observation.position
      ) {
        mapTarget.value = {
          position: frame.observation.position,
          reason: 'focus',
        };
      }
    } else if (
      frame.type === 'observation.remove' &&
      frame.entityId &&
      frame.revision !== undefined &&
      taskId
    ) {
      if (observationRevision.remove(frame.entityId, frame.revision))
        settleObs();
    } else if (
      frame.type === 'task.state' &&
      taskId &&
      task.value?.taskId === taskId
    ) {
      if (
        frame.task &&
        frame.task.taskId === taskId &&
        frame.task.revision > task.value.revision
      )
        task.value = frame.task;
      else if (taskRequest)
        void tianyan
          .task(taskId, taskRequest.signal)
          .then((value) => {
            if (
              task.value?.taskId === taskId &&
              value.revision >= task.value.revision
            )
              task.value = value;
          })
          .catch(() => {});
    } else if (!taskId && frame.type === 'event.upsert' && frame.event) {
      const row = frame.event,
        region = selectedRegion.value;
      const isNew =
        live &&
        frame.fresh !== false &&
        frame.live !== false &&
        Math.abs(now() - Date.parse(row.receivedAt)) < 15_000 &&
        Math.abs(Date.parse(row.receivedAt) - Date.parse(row.occurredAt)) <
          15_000;
      if (isNew && row.regionCode === region?.code) quietSince = now();
      if (
        region &&
        canFollowNeighbor({
          block:
            autoLocked.value ||
            dragging.value ||
            !!popup.value ||
            !!eventDetail.value ||
            !!task.value ||
            document.hidden,
          candidateRegion: row.regionCode,
          city: isCity(region),
          connected: follow.value === 'ready',
          isNew,
          neighbors: new Set(neighbors.keys()),
          now: now(),
          quietSince,
        })
      ) {
        void setRegion(neighbors.get(row.regionCode));
        if (row.position)
          mapTarget.value = { position: row.position, reason: 'neighbor' };
        notice.value = `当前城市 60 秒无新事件，已切换至邻区 ${selectedRegion.value?.label ?? row.regionCode}。`;
        void loadEvents();
      } else scheduleRefresh();
    } else if (!taskId && frame.type === 'event.remove') {
      if (frame.entityId && frame.revision !== undefined) {
        eventTombstones.set(
          frame.entityId,
          Math.max(eventTombstones.get(frame.entityId) ?? -1, frame.revision),
        );
        if (eventTombstones.size > 1500)
          eventTombstones.delete(eventTombstones.keys().next().value!);
      }
      if (
        frame.entityId &&
        frame.revision !== undefined &&
        eventRevision.remove(frame.entityId, frame.revision)
      ) {
        if (eventDetail.value?.eventId === frame.entityId)
          eventDetail.value = undefined;
        recentRows.value = recentRows.value.filter(
          (x) => x.eventId !== frame.entityId,
        );
        listEvents();
      }
      scheduleRefresh();
    } else if (frame.type === 'evidence.state') scheduleRefresh();
  }
  function startStream(taskId?: string, after?: null | string) {
    const connectFeed = createFeedConnection(taskId);
    const ctl = new AbortController();
    let cursor = after;
    let attempts = 0;
    let restart: ReturnType<typeof setTimeout> | undefined;
    if (taskId) {
      taskFeed?.abort();
      taskFeed = ctl;
    } else {
      workspaceFeed?.abort();
      workspaceFeed = ctl;
    }
    ctl.signal.addEventListener('abort', () => clearTimeout(restart), {
      once: true,
    });
    const run = async () => {
      let live = false;
      if (!taskId) follow.value = 'catching-up';
      let authorizationBlocked = false;
      try {
        await connectFeed({
          after: cursor,
          signal: ctl.signal,
          onFrame(frame, id) {
            if (ctl.signal.aborted) return;
            if (frame.type === 'reset') {
              ctl.abort();
              eventDetail.value = undefined;
              if (taskId) void selectTask(taskId, true);
              else {
                workspaceCursor = undefined;
                if (task.value) clearTask();
                eventRows.value = [];
                recentRows.value = [];
                buckets.value = [];
                eventRevision.clear();
                eventTombstones.clear();
                void initialize(true);
              }
              return;
            }
            if (frame.type === 'ready') {
              if (!taskId) follow.value = 'ready';
              live = true;
              attempts = 0;
            } else applyFrame(frame, live, taskId);
            cursor = frame.resumeCursor || id || cursor;
            if (!taskId) workspaceCursor = cursor;
          },
        });
      } catch (err) {
        if (err instanceof Error && err.message === 'AUTH_REQUIRED') {
          authorizationBlocked = true;
          if (taskId) clearTask();
          else {
            clearTask();
            eventRows.value = [];
            recentRows.value = [];
            buckets.value = [];
            eventDetail.value = undefined;
          }
        }
      } finally {
        if (ctl.signal.aborted) return;
        if (!taskId) follow.value = 'offline';
        if (!authorizationBlocked)
          restart = setTimeout(
            run,
            Math.min(10_000, 700 * 2 ** Math.min(attempts++, 4)),
          );
      }
    };
    void run();
  }

  async function updateRoutes() {
    const id = task.value?.taskId;
    const legs = activeRouteLegs(observations.value).slice(-8);
    currentRouteRequest?.abort();
    if (!id || !legs.length) {
      routes.value = [];
      routeBusy.value = false;
      return;
    }
    const ctl = new AbortController();
    currentRouteRequest = ctl;
    routeBusy.value = true;
    try {
      const result: ReferenceRoute[] = [];
      for (const leg of legs) {
        if (ctl.signal.aborted) return;
        let row: ReferenceRoute = {
          referenceOnly: true,
          status: 'UNAVAILABLE',
        };
        for (let i = 0; i < 4; i++) {
          try {
            row = await tianyan.route(
              id,
              leg.from.observationId,
              leg.to.observationId,
              ctl.signal,
            );
          } catch {
            break;
          }
          if (row.status !== 'PENDING' || ctl.signal.aborted) break;
          await new Promise((resolve) => setTimeout(resolve, 400 * (i + 1)));
        }
        result.push(row);
      }
      if (!ctl.signal.aborted) routes.value = result;
    } finally {
      if (!ctl.signal.aborted) routeBusy.value = false;
    }
  }
  async function initialize(reset = false) {
    issue.value = '';
    loading.value = true;
    try {
      const value = await tianyan.capabilities(disposed.signal);
      if (disposed.signal.aborted) return;
      const oldVersion = capabilities.value?.regionVersion;
      capabilities.value = value;
      const serverTime = Date.parse(value.serverTime);
      if (Number.isFinite(serverTime)) serverDelta = serverTime - Date.now();
      if (!value.enabled) {
        clearTask();
        workspaceFeed?.abort();
        return;
      }
      if (reset && oldVersion && oldVersion !== value.regionVersion)
        void setRegion();
      await Promise.all([loadEvents(), refreshTasks()]);
      if (disposed.signal.aborted) return;
      startStream(undefined, workspaceCursor);
      const remembered = safeStorage();
      const found =
        tasks.value.find((item) => item.taskId === remembered) ??
        tasks.value.find((item) => !permanent.has(item.state));
      if (found && !task.value) void selectTask(found.taskId);
    } catch {
      if (!disposed.signal.aborted) issue.value = '天眼服务暂时不可用。';
    } finally {
      if (!disposed.signal.aborted) loading.value = false;
    }
  }
  watch([eventSearch, eventKind], () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(loadEvents, 250);
  });
  watch(regionQ, () => {
    clearTimeout(regionTimer);
    if (
      popup.value === 'region' &&
      regionPath.value.at(-1)?.hasChildren !== false
    )
      regionTimer = setTimeout(loadRegions, 250);
  });
  watch(targetType, () => {
    targetRef.value = targetSamples.value[0]!;
  });
  watch(
    () =>
      task.value?.taskId +
      ':' +
      activeRouteLegs(observations.value)
        .slice(-8)
        .map((x) => x.key)
        .join(','),
    updateRoutes,
  );
  onMounted(initialize);
  onBeforeUnmount(() => {
    disposed.abort();
    queryRequest?.abort();
    regionRequest?.abort();
    taskRequest?.abort();
    workspaceFeed?.abort();
    taskFeed?.abort();
    neighborRequest?.abort();
    currentRouteRequest?.abort();
    clearTimeout(searchTimer);
    clearTimeout(regionTimer);
    clearTimeout(refreshTimer);
    clearTimeout(viewportTimer);
  });
  return {
    actionError,
    activeObservation,
    applyRegion,
    autoLocked,
    before,
    browseRegion,
    bubblePaused,
    buckets,
    cameraEvidence,
    cameraHits,
    capabilities,
    clearTask,
    createTask,
    dragging,
    eventBusy,
    eventCursor,
    eventDetail,
    eventKind,
    eventRows,
    eventSearch,
    evidenceId,
    follow,
    followLatest,
    historyBusy,
    initialize,
    isRunning,
    issue,
    loadEvents,
    loadHistory,
    loadRegions,
    latestHit,
    loading,
    mapTarget,
    mutation,
    nodes,
    notice,
    openEvent,
    openRecent,
    pending,
    popup,
    ready,
    recentCollapsed,
    recentRows,
    regionBusy,
    regionNext,
    regionPath,
    regionQ,
    regions,
    review,
    routeBusy,
    routes,
    selectedObservation,
    selectedRegion,
    selectTask,
    setViewport,
    stopTask,
    targetRef,
    targetSamples,
    targetType,
    task,
    tasks,
  };
}
