<script lang="ts" setup>
import type { Dayjs } from 'dayjs';

import type { VNode } from 'vue';

import type { DeviceEventApi } from '#/api/device-event';

import { computed, nextTick, reactive, ref } from 'vue';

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
  DEVICE_EVENT_MAX_ID_LENGTH,
  DEVICE_EVENT_MAX_TIME_MS,
  DEVICE_EVENT_MIN_TIME_MS,
} from '#/api/device-event';
import { $t } from '#/locales';

import {
  formatDurationMs,
  formatEventTime,
  getEventModeLabel,
  getEventStatusMeta,
  getTimeSourceLabel,
} from './data';
import EventDetailDrawer from './modules/EventDetailDrawer.vue';
import { useDeviceEventPage } from './useDeviceEventPage';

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

const validationError = ref('');
const pageRoot = ref<HTMLElement>();
const triggerId = ref('');
let focusedControl: EventTarget | null = null;

function rememberFocus(event: FocusEvent) {
  focusedControl = event.target;
}

// Locate the current row by identity. A re-read may have replaced the button
// or removed the row entirely while a detail request was pending.
function focusList(id?: string) {
  const root = pageRoot.value;
  if (!root?.isConnected || triggerId.value || authBlocked.value) return;
  const trigger =
    id &&
    [
      ...root.querySelectorAll<HTMLButtonElement>('button[data-event-detail]'),
    ].find((button) => button.dataset.eventDetail === id);
  const target =
    trigger ||
    root.querySelector<HTMLButtonElement>('.event-status-strip button');
  target?.focus();
}

function beforeRetryRemoved({ el }: VNode, id?: string) {
  // Check ownership at removal, not at request start. A user may already
  // have tabbed to a filter or opened the drawer while waiting.
  if (!el || focusedControl !== el || document.activeElement !== el) return;
  void nextTick(() => {
    if (focusedControl === el && document.activeElement === document.body) {
      focusList(id);
    }
  });
}

const [DetailDrawer, detailDrawerApi] = useVbenDrawer({
  connectedComponent: EventDetailDrawer,
  destroyOnClose: true,
  onOpenChange(open) {
    if (!open) closeDetail();
  },
  onClosed() {
    if (!triggerId.value || drawer.value) return;
    const id = triggerId.value;
    triggerId.value = '';
    void nextTick(() => focusList(id));
  },
});

const {
  authBlocked,
  closeDetail,
  drawer,
  eventTypes,
  lastReadAt,
  listError,
  loading,
  loadTypes,
  missingNotice,
  page,
  pageChange,
  readList,
  retry,
  retryRow,
  rows,
  rowState,
  select,
  size,
  stream,
  submit,
  total,
  typesError,
  typesLoading,
} = useDeviceEventPage({
  clearDraft,
  closeDrawer() {
    // A session can reset and regain permissions before Vue's next DOM patch.
    // A removed control from the old session must never focus the new page.
    focusedControl = null;
    if (!triggerId.value) return;
    triggerId.value = '';
    void detailDrawerApi.close();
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
    width: 120,
  },
]);

function onSearch() {
  validationError.value = '';
  const deviceId = filterForm.deviceId.trim();
  const channelId = filterForm.channelId.trim();

  if (
    deviceId.length > DEVICE_EVENT_MAX_ID_LENGTH ||
    channelId.length > DEVICE_EVENT_MAX_ID_LENGTH
  ) {
    validationError.value = $t('deviceEvent.validation.idTooLong');
    return;
  }
  if (channelId && !deviceId) {
    validationError.value = $t('deviceEvent.validation.channelRequiresDevice');
    return;
  }

  let from: number | undefined;
  let to: number | undefined;
  if (filterForm.timeRange && filterForm.timeRange.length === 2) {
    const [start, end] = filterForm.timeRange;
    from = Math.trunc(start.valueOf());
    to = Math.trunc(end.valueOf());
    if (
      !Number.isSafeInteger(from) ||
      !Number.isSafeInteger(to) ||
      from < DEVICE_EVENT_MIN_TIME_MS ||
      to > DEVICE_EVENT_MAX_TIME_MS ||
      from >= to
    ) {
      validationError.value = $t('deviceEvent.validation.invalidTimeRange');
      return;
    }
  }

  submit({
    ...(deviceId ? { deviceId } : {}),
    ...(channelId ? { channelId } : {}),
    ...(filterForm.protocol ? { protocol: filterForm.protocol } : {}),
    ...(filterForm.eventType ? { eventType: filterForm.eventType } : {}),
    ...(filterForm.eventMode ? { eventMode: filterForm.eventMode } : {}),
    ...(filterForm.status ? { status: filterForm.status } : {}),
    ...(typeof from === 'number' ? { from } : {}),
    ...(typeof to === 'number' ? { to } : {}),
    page: 1,
    size: size.value,
  });
}

function clearDraft() {
  filterForm.deviceId = '';
  filterForm.channelId = '';
  filterForm.protocol = undefined;
  filterForm.eventType = undefined;
  filterForm.eventMode = undefined;
  filterForm.status = undefined;
  filterForm.timeRange = undefined;
  validationError.value = '';
}

function onReset() {
  clearDraft();
  submit({ page: 1, size: 20 });
}

function openDetail(row: DeviceEventApi.DeviceEventVO) {
  if (select(row.eventId)) {
    triggerId.value = row.eventId;
    detailDrawerApi.open();
  }
}
</script>

<template>
  <Page auto-content-height>
    <DetailDrawer
      :confirmed-event="drawer?.confirmed"
      :issue="drawer?.issue"
      :reading="!!drawer?.request"
      @retry="retry"
    />

    <div
      ref="pageRoot"
      class="device-event-page space-y-4"
      :inert="!!triggerId"
      @focusin="rememberFocus"
    >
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
          <Button size="small" :loading="loading" @click="readList()">
            {{ $t('deviceEvent.stream.refresh') }}
          </Button>
        </div>
      </header>

      <Alert
        v-if="authBlocked === 'missing'"
        show-icon
        type="warning"
        :message="$t('deviceEvent.noPermission')"
      />
      <Alert
        v-else-if="authBlocked === 'forbidden'"
        show-icon
        type="warning"
        :message="$t('deviceEvent.forbidden')"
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
              <Button
                size="small"
                :loading="typesLoading"
                @vue:before-unmount="beforeRetryRemoved"
                @click="loadTypes()"
              >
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
            v-if="missingNotice"
            class="mb-3"
            show-icon
            type="warning"
            aria-atomic="true"
            :message="$t('deviceEvent.notFound')"
          />
          <Alert
            v-if="listError"
            class="mb-3"
            show-icon
            type="error"
            :message="listError"
          >
            <template #action>
              <Button
                size="small"
                @vue:before-unmount="beforeRetryRemoved"
                @click="readList()"
              >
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
                  :data-event-detail="record.eventId"
                  @click="openDetail(record as DeviceEventApi.DeviceEventVO)"
                >
                  {{ $t('deviceEvent.action.detail') }}
                </Button>
                <div
                  v-if="rowState(record.eventId)?.issue"
                  class="cell-sub"
                  role="status"
                >
                  {{
                    $t(
                      rowState(record.eventId)?.issue === 'invalid'
                        ? 'deviceEvent.invalid'
                        : 'deviceEvent.pending',
                    )
                  }}
                  <Button
                    type="link"
                    size="small"
                    :loading="!!rowState(record.eventId)?.request"
                    @vue:before-unmount="
                      beforeRetryRemoved($event, record.eventId)
                    "
                    @click="retryRow(record.eventId)"
                  >
                    {{ $t('deviceEvent.action.retry') }}
                  </Button>
                </div>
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
              @change="pageChange"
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
