<script lang="ts" setup>
import type { Dayjs } from 'dayjs';

import type { DeviceEventApi } from '#/api/device-event';
import type { DeviceEventSseNoticeFrame } from '#/composables/useDeviceEventStream';

import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue';

import { useAccess } from '@vben/access';
import { Page, useVbenDrawer } from '@vben/common-ui';

import {
  Alert,
  Button,
  DatePicker,
  Empty,
  Input,
  Pagination,
  Select,
  Space,
  Table,
  Tag,
} from 'ant-design-vue';

import {
  classifyDeviceEventError,
  DEVICE_EVENT_MAX_ID_LENGTH,
  getDeviceEvent,
  getDeviceEventTypes,
  listDeviceEvents,
} from '#/api/device-event';
import { useDeviceEventStream } from '#/composables/useDeviceEventStream';
import { $t } from '#/locales';

import {
  applyDetailUpdate,
  dedupePageEvents,
  formatDurationMs,
  formatEventTime,
  getEventModeLabel,
  getEventStatusMeta,
  getTimeSourceLabel,
  removeEventById,
} from './data';
import EventDetailDrawer from './modules/EventDetailDrawer.vue';

const { hasAccessByCodes } = useAccess();

const canQuery = computed(() => hasAccessByCodes(['Device:Device:Query']));

const filterForm = reactive<{
  channelId: string;
  deviceId: string;
  eventMode: DeviceEventApi.EventMode | undefined;
  eventType: DeviceEventApi.EventType | undefined;
  protocol: DeviceEventApi.Protocol | undefined;
  status: DeviceEventApi.EventStatus | undefined;
  timeRange: [Dayjs, Dayjs] | undefined;
}>({
  channelId: '',
  deviceId: '',
  eventMode: undefined,
  eventType: undefined,
  protocol: undefined,
  status: undefined,
  timeRange: undefined,
});

const page = ref(1);
const size = ref(20);
const total = ref(0);
const rows = ref<DeviceEventApi.DeviceEventVO[]>([]);
const loading = ref(false);
const typesLoading = ref(false);
const eventTypes = ref<DeviceEventApi.DeviceEventTypeItem[]>([]);
const typesError = ref('');
const listError = ref('');
const validationError = ref('');
const authBlocked = ref<'' | 'forbidden' | 'unauthorized'>('');
const lastReadAt = ref<null | number>(null);
const openDetailEventId = ref('');

let lastTriggerElement: HTMLElement | null = null;
let listReadGeneration = 0;
let listController: AbortController | null = null;
let detailUpdateController: AbortController | null = null;
let debouncedRefreshTimer: null | ReturnType<typeof setTimeout> = null;
let typesReadGeneration = 0;
let typesController: AbortController | null = null;

const detailDrawerRef = ref<InstanceType<typeof EventDetailDrawer> | null>(
  null,
);

const [DetailDrawer, detailDrawerApi] = useVbenDrawer({
  connectedComponent: EventDetailDrawer,
  destroyOnClose: true,
});

const stream = useDeviceEventStream({
  autoConnect: false,
  canSubscribe: () => canQuery.value && !authBlocked.value,
  onEvent(frame, meta) {
    handleSseEvent(frame, meta.gap);
  },
  onHealthProbe() {
    void probeSessionHealth();
  },
  onReconnect() {
    void loadList({ silent: true });
    if (openDetailEventId.value) {
      detailDrawerRef.value?.refreshIfOpen(openDetailEventId.value);
    }
  },
});

const streamStatusColor = computed(() => {
  switch (stream.status.value) {
    case 'connecting':
    case 'reconnecting': {
      return 'processing';
    }
    case 'error': {
      return 'error';
    }
    case 'open': {
      return 'success';
    }
    default: {
      return 'default';
    }
  }
});

const streamStatusLabel = computed(() =>
  $t(`deviceEvent.stream.${stream.status.value}`),
);

const protocolOptions = [
  { label: 'GB28181', value: 'GB28181' },
  { label: 'ONVIF', value: 'ONVIF' },
];

const modeOptions = computed(() => [
  { label: getEventModeLabel('INSTANT'), value: 'INSTANT' },
  { label: getEventModeLabel('DURATION'), value: 'DURATION' },
]);

const statusOptions = computed(() => [
  { label: getEventStatusMeta('OCCURRED').label, value: 'OCCURRED' },
  { label: getEventStatusMeta('ACTIVE').label, value: 'ACTIVE' },
  { label: getEventStatusMeta('ENDED').label, value: 'ENDED' },
  { label: getEventStatusMeta('UNKNOWN').label, value: 'UNKNOWN' },
]);

const eventTypeOptions = computed(() =>
  eventTypes.value.map((item) => ({
    label: `${item.eventName} (${item.eventType})`,
    value: item.eventType,
  })),
);

const columns = computed(() => [
  {
    dataIndex: 'occurredTime',
    key: 'time',
    title: $t('deviceEvent.column.time'),
    width: 220,
  },
  {
    dataIndex: 'deviceName',
    key: 'device',
    title: $t('deviceEvent.column.device'),
    width: 190,
  },
  {
    dataIndex: 'channelName',
    key: 'channel',
    title: $t('deviceEvent.column.channel'),
    width: 170,
  },
  {
    dataIndex: 'protocol',
    key: 'protocol',
    title: $t('deviceEvent.column.protocol'),
    width: 100,
  },
  {
    dataIndex: 'eventMode',
    key: 'mode',
    title: $t('deviceEvent.column.mode'),
    width: 88,
  },
  {
    dataIndex: 'status',
    key: 'status',
    title: $t('deviceEvent.column.status'),
    width: 100,
  },
  {
    dataIndex: 'revision',
    key: 'revision',
    title: $t('deviceEvent.column.revision'),
    width: 84,
  },
  {
    dataIndex: 'durationMs',
    key: 'duration',
    title: $t('deviceEvent.column.duration'),
    width: 110,
  },
  {
    fixed: 'right' as const,
    key: 'action',
    title: $t('deviceEvent.column.action'),
    width: 88,
  },
]);

function clearPendingTimers() {
  if (debouncedRefreshTimer !== null) {
    clearTimeout(debouncedRefreshTimer);
    debouncedRefreshTimer = null;
  }
}

function abortActiveRequests() {
  listController?.abort();
  listController = null;
  detailUpdateController?.abort();
  detailUpdateController = null;
  typesController?.abort();
  typesController = null;
}

function clearPageStateOnAuthLoss(reason: 'forbidden' | 'unauthorized') {
  authBlocked.value = reason;
  clearPendingTimers();
  abortActiveRequests();
  stream.tripAuthCircuitBreaker(reason);
  rows.value = [];
  total.value = 0;
  openDetailEventId.value = '';
  detailDrawerApi.close();
}

function buildCurrentQuery(): DeviceEventApi.DeviceEventPageReq | null {
  validationError.value = '';
  const deviceId = filterForm.deviceId.trim();
  const channelId = filterForm.channelId.trim();

  if (
    deviceId.length > DEVICE_EVENT_MAX_ID_LENGTH ||
    channelId.length > DEVICE_EVENT_MAX_ID_LENGTH
  ) {
    validationError.value = $t('deviceEvent.validation.idTooLong');
    return null;
  }
  if (channelId && !deviceId) {
    validationError.value = $t('deviceEvent.validation.channelRequiresDevice');
    return null;
  }

  let from: number | undefined;
  let to: number | undefined;
  if (filterForm.timeRange && filterForm.timeRange.length === 2) {
    const [start, end] = filterForm.timeRange;
    from = Math.trunc(start.valueOf());
    to = Math.trunc(end.valueOf());
    if (from >= to) {
      validationError.value = $t('deviceEvent.validation.invalidTimeRange');
      return null;
    }
  }

  return {
    ...(deviceId ? { deviceId } : {}),
    ...(channelId ? { channelId } : {}),
    ...(filterForm.protocol ? { protocol: filterForm.protocol } : {}),
    ...(filterForm.eventType ? { eventType: filterForm.eventType } : {}),
    ...(filterForm.eventMode ? { eventMode: filterForm.eventMode } : {}),
    ...(filterForm.status ? { status: filterForm.status } : {}),
    ...(typeof from === 'number' ? { from } : {}),
    ...(typeof to === 'number' ? { to } : {}),
    page: page.value,
    size: size.value,
  };
}

async function loadTypes() {
  if (!canQuery.value) {
    clearPageStateOnAuthLoss('forbidden');
    return false;
  }
  typesController?.abort();
  const generation = ++typesReadGeneration;
  const controller = new AbortController();
  typesController = controller;
  typesLoading.value = true;
  typesError.value = '';

  try {
    const resp = await getDeviceEventTypes({ signal: controller.signal });
    if (generation !== typesReadGeneration) return false;
    eventTypes.value = resp?.items ?? [];
    return true;
  } catch (error) {
    if (generation !== typesReadGeneration) return false;
    const info = classifyDeviceEventError(error);
    if (info.kind === 'abort') return false;
    if (info.kind === 'unauthorized') {
      clearPageStateOnAuthLoss('unauthorized');
      return false;
    }
    if (info.kind === 'forbidden') {
      clearPageStateOnAuthLoss('forbidden');
      return false;
    }
    typesError.value = info.message || $t('deviceEvent.typesLoadError');
    return false;
  } finally {
    if (generation === typesReadGeneration) {
      typesLoading.value = false;
      typesController = null;
    }
  }
}

async function loadList(options: { silent?: boolean } = {}) {
  if (!canQuery.value) {
    clearPageStateOnAuthLoss('forbidden');
    return false;
  }
  const req = buildCurrentQuery();
  if (!req) return false;

  listController?.abort();
  const generation = ++listReadGeneration;
  const controller = new AbortController();
  listController = controller;

  if (!options.silent) {
    loading.value = true;
  }
  listError.value = '';

  try {
    const resp = await listDeviceEvents(req, { signal: controller.signal });
    if (generation !== listReadGeneration) return false;
    authBlocked.value = '';
    const deduped = dedupePageEvents(resp?.items ?? []);
    rows.value = deduped;
    total.value = resp?.total ?? 0;
    lastReadAt.value = Date.now();
    stream.seedConfirmedRevisions(deduped);
    return true;
  } catch (error) {
    if (generation !== listReadGeneration) return false;
    const info = classifyDeviceEventError(error);
    if (info.kind === 'abort') return false;
    if (info.kind === 'unauthorized') {
      clearPageStateOnAuthLoss('unauthorized');
      return false;
    }
    if (info.kind === 'forbidden') {
      clearPageStateOnAuthLoss('forbidden');
      return false;
    }
    listError.value = info.message || $t('deviceEvent.loadError');
    return false;
  } finally {
    if (generation === listReadGeneration) {
      loading.value = false;
      listController = null;
    }
  }
}

function scheduleListRefresh() {
  clearPendingTimers();
  debouncedRefreshTimer = setTimeout(() => {
    debouncedRefreshTimer = null;
    void loadList({ silent: true });
  }, 250);
}

async function refreshSingleEvent(eventId: string) {
  detailUpdateController?.abort();
  const controller = new AbortController();
  detailUpdateController = controller;
  try {
    const detail = await getDeviceEvent(eventId, {
      signal: controller.signal,
    });
    rows.value = applyDetailUpdate(rows.value, detail);
    stream.recordConfirmedRevision(detail.eventId, detail.revision);
    lastReadAt.value = Date.now();
  } catch (error) {
    const info = classifyDeviceEventError(error);
    if (info.kind === 'abort') return;
    if (info.kind === 'unauthorized') {
      clearPageStateOnAuthLoss('unauthorized');
      return;
    }
    if (info.kind === 'forbidden') {
      clearPageStateOnAuthLoss('forbidden');
      return;
    }
    if (info.kind === 'notFound') {
      rows.value = removeEventById(rows.value, eventId);
    }
  } finally {
    if (detailUpdateController === controller) {
      detailUpdateController = null;
    }
  }
}

function handleSseEvent(frame: DeviceEventSseNoticeFrame, gap: boolean) {
  if (frame.type === 'event.created' || gap) {
    scheduleListRefresh();
    if (openDetailEventId.value === frame.eventId) {
      detailDrawerRef.value?.refreshIfOpen(frame.eventId);
    }
    return;
  }

  const inCurrentPage = rows.value.some((row) => row.eventId === frame.eventId);
  if (inCurrentPage) {
    void refreshSingleEvent(frame.eventId);
  }
  if (openDetailEventId.value === frame.eventId) {
    detailDrawerRef.value?.refreshIfOpen(frame.eventId);
  }
}

async function probeSessionHealth() {
  await loadList({ silent: true });
}

function onSearch() {
  page.value = 1;
  void loadList();
}

function onReset() {
  filterForm.deviceId = '';
  filterForm.channelId = '';
  filterForm.protocol = undefined;
  filterForm.eventType = undefined;
  filterForm.eventMode = undefined;
  filterForm.status = undefined;
  filterForm.timeRange = undefined;
  validationError.value = '';
  page.value = 1;
  size.value = 20;
  void loadList();
}

function onPageChange(nextPage: number, nextSize: number) {
  page.value = nextPage;
  size.value = nextSize;
  void loadList();
}

function openDetail(row: DeviceEventApi.DeviceEventVO, event?: MouseEvent) {
  if (!canQuery.value) {
    clearPageStateOnAuthLoss('forbidden');
    return;
  }
  lastTriggerElement =
    (event?.currentTarget as HTMLElement | null) ??
    (document.activeElement as HTMLElement | null);
  openDetailEventId.value = row.eventId;
  detailDrawerApi.setData({ eventId: row.eventId, initialEvent: row }).open();
}

function onDrawerLoaded(detail: DeviceEventApi.DeviceEventVO) {
  rows.value = applyDetailUpdate(rows.value, detail);
  stream.recordConfirmedRevision(detail.eventId, detail.revision);
}

function onDrawerNotFound(eventId: string) {
  rows.value = removeEventById(rows.value, eventId);
}

function onDrawerClosed() {
  openDetailEventId.value = '';
  lastTriggerElement?.focus?.();
  lastTriggerElement = null;
}

onMounted(async () => {
  if (!canQuery.value) {
    clearPageStateOnAuthLoss('forbidden');
    return;
  }
  const [, listOk] = await Promise.all([loadTypes(), loadList()]);
  if (listOk && !authBlocked.value && canQuery.value) {
    stream.connect();
  }
});

onBeforeUnmount(() => {
  clearPendingTimers();
  abortActiveRequests();
  stream.close();
});
</script>

<template>
  <Page auto-content-height>
    <DetailDrawer
      ref="detailDrawerRef"
      @closed="onDrawerClosed"
      @forbidden="clearPageStateOnAuthLoss('forbidden')"
      @loaded="onDrawerLoaded"
      @not-found="onDrawerNotFound"
      @unauthorized="clearPageStateOnAuthLoss('unauthorized')"
    />

    <div class="device-event-page space-y-4">
      <header class="event-header">
        <div class="event-header-main">
          <h2 class="event-title">{{ $t('deviceEvent.title') }}</h2>
          <p class="event-subtitle">{{ $t('deviceEvent.subtitle') }}</p>
        </div>
        <div v-if="!authBlocked" class="event-status-strip">
          <Tag :color="streamStatusColor" data-testid="sse-status-tag">
            {{ streamStatusLabel }}
          </Tag>
          <span v-if="lastReadAt !== null" class="event-last-read">
            {{ $t('deviceEvent.stream.lastRead') }}：{{
              formatEventTime(lastReadAt)
            }}
          </span>
          <Button size="small" :loading="loading" @click="loadList()">
            {{ $t('deviceEvent.stream.refresh') }}
          </Button>
        </div>
      </header>

      <Alert
        v-if="authBlocked === 'forbidden'"
        show-icon
        type="warning"
        :message="$t('deviceEvent.noPermission')"
      />
      <Alert
        v-else-if="authBlocked === 'unauthorized'"
        show-icon
        type="error"
        :message="$t('deviceEvent.unauthorized')"
      />

      <template v-else>
        <section class="event-filter-card">
          <Alert
            v-if="typesError"
            class="mb-3"
            show-icon
            type="warning"
            :message="typesError"
          >
            <template #action>
              <Button size="small" :loading="typesLoading" @click="loadTypes()">
                {{ $t('deviceEvent.action.retry') }}
              </Button>
            </template>
          </Alert>

          <form class="filter-grid" novalidate @submit.prevent="onSearch">
            <label class="filter-field">
              <span>{{ $t('deviceEvent.filter.deviceId') }}</span>
              <Input
                v-model:value="filterForm.deviceId"
                allow-clear
                :maxlength="DEVICE_EVENT_MAX_ID_LENGTH"
                :placeholder="$t('deviceEvent.filter.deviceIdPlaceholder')"
              />
            </label>

            <label class="filter-field">
              <span>{{ $t('deviceEvent.filter.channelId') }}</span>
              <Input
                v-model:value="filterForm.channelId"
                allow-clear
                :maxlength="DEVICE_EVENT_MAX_ID_LENGTH"
                :placeholder="$t('deviceEvent.filter.channelIdPlaceholder')"
              />
            </label>

            <label class="filter-field">
              <span>{{ $t('deviceEvent.filter.protocol') }}</span>
              <Select
                v-model:value="filterForm.protocol"
                allow-clear
                :options="protocolOptions"
                :placeholder="$t('deviceEvent.filter.all')"
              />
            </label>

            <label class="filter-field">
              <span>{{ $t('deviceEvent.filter.eventType') }}</span>
              <Select
                v-model:value="filterForm.eventType"
                allow-clear
                :loading="typesLoading"
                :options="eventTypeOptions"
                :placeholder="$t('deviceEvent.filter.all')"
              />
            </label>

            <label class="filter-field">
              <span>{{ $t('deviceEvent.filter.eventMode') }}</span>
              <Select
                v-model:value="filterForm.eventMode"
                allow-clear
                :options="modeOptions"
                :placeholder="$t('deviceEvent.filter.all')"
              />
            </label>

            <label class="filter-field">
              <span>{{ $t('deviceEvent.filter.status') }}</span>
              <Select
                v-model:value="filterForm.status"
                allow-clear
                :options="statusOptions"
                :placeholder="$t('deviceEvent.filter.all')"
              />
            </label>

            <label class="filter-field filter-field-wide">
              <span>{{ $t('deviceEvent.filter.timeRange') }}</span>
              <DatePicker.RangePicker
                v-model:value="filterForm.timeRange"
                class="w-full"
                show-time
              />
            </label>

            <div class="filter-actions">
              <Space>
                <Button html-type="submit" type="primary" :loading="loading">
                  {{ $t('deviceEvent.filter.search') }}
                </Button>
                <Button @click="onReset">
                  {{ $t('deviceEvent.filter.reset') }}
                </Button>
              </Space>
            </div>
          </form>

          <Alert
            v-if="validationError"
            class="mt-3"
            show-icon
            type="error"
            :message="validationError"
          />
        </section>

        <section class="event-table-card">
          <Alert
            v-if="listError"
            class="mb-3"
            show-icon
            type="error"
            :message="listError"
          >
            <template #action>
              <Button size="small" @click="loadList()">
                {{ $t('deviceEvent.action.retry') }}
              </Button>
            </template>
          </Alert>

          <Table
            :columns="columns"
            :data-source="rows"
            :loading="loading"
            :pagination="false"
            row-key="eventId"
            :scroll="{ x: 1080 }"
            size="middle"
          >
            <template #emptyText>
              <Empty :description="$t('deviceEvent.empty')" />
            </template>

            <template #bodyCell="{ column, record }">
              <template v-if="column.key === 'time'">
                <div class="time-cell">
                  <div v-if="record.occurredTime !== null">
                    {{ formatEventTime(record.occurredTime) }}
                  </div>
                  <div v-else class="text-muted-foreground">
                    {{ $t('deviceEvent.time.unknownOccurred') }}
                  </div>
                  <div class="cell-sub">
                    {{ $t('deviceEvent.time.receivedPrefix') }}：{{
                      formatEventTime(record.receivedTime)
                    }}
                    · {{ getTimeSourceLabel(record.timeSource) }}
                  </div>
                </div>
              </template>

              <template v-else-if="column.key === 'device'">
                <div class="break-all">
                  {{ record.deviceName || '-' }}
                </div>
                <div class="cell-sub break-all font-mono">
                  {{ record.deviceId }}
                </div>
              </template>

              <template v-else-if="column.key === 'channel'">
                <div class="break-all">
                  {{ record.channelName || '-' }}
                </div>
                <div class="cell-sub break-all font-mono">
                  {{ record.channelId || '-' }}
                </div>
              </template>

              <template v-else-if="column.key === 'protocol'">
                <Tag>{{ record.protocol }}</Tag>
              </template>

              <template v-else-if="column.key === 'mode'">
                {{ getEventModeLabel(record.eventMode) }}
              </template>

              <template v-else-if="column.key === 'status'">
                <Tag :color="getEventStatusMeta(record.status).color">
                  {{ getEventStatusMeta(record.status).label }}
                </Tag>
              </template>

              <template v-else-if="column.key === 'revision'">
                <span class="font-mono">v{{ record.revision }}</span>
              </template>

              <template v-else-if="column.key === 'duration'">
                {{ formatDurationMs(record.durationMs) }}
              </template>

              <template v-else-if="column.key === 'action'">
                <Button
                  size="small"
                  type="link"
                  @click="
                    openDetail(record as DeviceEventApi.DeviceEventVO, $event)
                  "
                >
                  {{ $t('deviceEvent.action.detail') }}
                </Button>
              </template>
            </template>
          </Table>

          <div class="event-pagination">
            <Pagination
              :current="page"
              :page-size="size"
              :page-size-options="['10', '20', '50', '100']"
              show-size-changer
              :total="total"
              @change="onPageChange"
            />
          </div>
        </section>
      </template>
    </div>
  </Page>
</template>

<style scoped>
.device-event-page {
  min-width: 0;
}

.event-header {
  display: flex;
  flex-wrap: wrap;
  gap: 0.75rem 1rem;
  align-items: center;
  justify-content: space-between;
  padding: 1rem 1.25rem;
  background: hsl(var(--card));
  border: 1px solid hsl(var(--border));
  border-radius: 10px;
}

.event-header-main {
  flex: 1 1 16rem;
  min-width: 0;
}

.event-title {
  margin: 0;
  font-size: 1.05rem;
  font-weight: 600;
  color: hsl(var(--foreground));
}

.event-subtitle {
  margin: 0.25rem 0 0;
  font-size: 0.8125rem;
  line-height: 1.5;
  color: hsl(var(--muted-foreground));
}

.event-status-strip {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
  align-items: center;
}

.event-last-read {
  font-size: 0.75rem;
  color: hsl(var(--muted-foreground));
}

.event-filter-card,
.event-table-card {
  padding: 1rem 1.25rem;
  background: hsl(var(--card));
  border: 1px solid hsl(var(--border));
  border-radius: 10px;
}

.filter-grid {
  display: grid;
  grid-template-columns: repeat(1, minmax(0, 1fr));
  gap: 0.75rem;
  align-items: end;
}

@media (min-width: 640px) {
  .filter-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (min-width: 1024px) {
  .filter-grid {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }

  .filter-field-wide {
    grid-column: span 2;
  }
}

.filter-field {
  display: grid;
  gap: 0.375rem;
  min-width: 0;
  font-size: 0.8125rem;
  font-weight: 500;
  color: hsl(var(--foreground));
}

.filter-actions {
  display: flex;
  align-items: flex-end;
  justify-content: flex-end;
}

.time-cell {
  display: grid;
  gap: 0.125rem;
}

.cell-sub {
  font-size: 0.75rem;
  color: hsl(var(--muted-foreground));
}

.event-pagination {
  display: flex;
  justify-content: flex-end;
  margin-top: 1rem;
}

@media (prefers-reduced-motion: reduce) {
  .device-event-page * {
    transition: none !important;
    animation: none !important;
  }
}
</style>
