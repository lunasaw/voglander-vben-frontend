<script lang="ts" setup>
import type { DeviceEventApi } from '#/api/device-event';

import { computed, onBeforeUnmount, ref } from 'vue';

import { useVbenDrawer } from '@vben/common-ui';

import {
  Alert,
  Button,
  Collapse,
  Descriptions,
  Spin,
  Tag,
} from 'ant-design-vue';

import { classifyDeviceEventError, getDeviceEvent } from '#/api/device-event';
import { $t } from '#/locales';

import {
  formatDurationMs,
  formatEventTime,
  getEventModeLabel,
  getEventStatusMeta,
  getTimeSourceLabel,
} from '../data';

export interface EventDetailDrawerInput {
  eventId: string;
  initialEvent?: DeviceEventApi.DeviceEventVO;
}

const emit = defineEmits<{
  closed: [];
  forbidden: [message: string];
  loaded: [event: DeviceEventApi.DeviceEventVO];
  notFound: [eventId: string];
  unauthorized: [message: string];
}>();

const currentEventId = ref('');
const confirmedEvent = ref<DeviceEventApi.DeviceEventVO | null>(null);
const loading = ref(false);
const notFound = ref(false);
const errorBanner = ref('');
const diagnosticPanels = ref<string[]>([]);

let readGeneration = 0;
let activeController: AbortController | null = null;

function cancelActiveRead() {
  activeController?.abort();
  activeController = null;
}

async function fetchDetail(eventId: string) {
  if (!eventId) return;
  cancelActiveRead();
  const generation = ++readGeneration;
  const controller = new AbortController();
  activeController = controller;
  loading.value = true;
  notFound.value = false;
  errorBanner.value = '';

  try {
    const detail = await getDeviceEvent(eventId, {
      signal: controller.signal,
    });
    if (generation !== readGeneration) return;
    confirmedEvent.value = detail;
    emit('loaded', detail);
  } catch (error) {
    if (generation !== readGeneration) return;
    const info = classifyDeviceEventError(error);
    if (info.kind === 'abort') return;

    if (info.kind === 'notFound') {
      confirmedEvent.value = null;
      notFound.value = true;
      errorBanner.value = $t('deviceEvent.drawer.notFound');
      emit('notFound', eventId);
      return;
    }

    if (info.kind === 'unauthorized') {
      confirmedEvent.value = null;
      drawerApi.close();
      emit('unauthorized', info.message);
      return;
    }

    if (info.kind === 'forbidden') {
      confirmedEvent.value = null;
      drawerApi.close();
      emit('forbidden', info.message);
      return;
    }

    // 500 / 网络 / 超时：若已有已确认版本，保留旧版本并显示“更新待确认”，不以 SSE 补全。
    errorBanner.value = confirmedEvent.value
      ? $t('deviceEvent.drawer.staleUpdate')
      : info.message || $t('deviceEvent.drawer.loadFailed');
  } finally {
    if (generation === readGeneration) {
      loading.value = false;
      activeController = null;
    }
  }
}

const [Drawer, drawerApi] = useVbenDrawer<EventDetailDrawerInput>({
  footer: false,
  onOpenChange(isOpen) {
    if (isOpen) {
      const data = drawerApi.getData();
      diagnosticPanels.value = [];
      notFound.value = false;
      errorBanner.value = '';
      currentEventId.value = data?.eventId ?? '';
      confirmedEvent.value = data?.initialEvent ?? null;
      if (currentEventId.value) {
        void fetchDetail(currentEventId.value);
      }
    } else {
      readGeneration += 1;
      cancelActiveRead();
      emit('closed');
    }
  },
});

const statusMeta = computed(() =>
  confirmedEvent.value ? getEventStatusMeta(confirmedEvent.value.status) : null,
);

const displayOrDash = (value: null | string | undefined) =>
  value === null || value === undefined || value === '' ? '-' : value;

function onRetry() {
  if (currentEventId.value) {
    void fetchDetail(currentEventId.value);
  }
}

/** 供父页面在收到当前打开事件的 SSE 更新或重连时触发回读。 */
function refreshIfOpen(targetEventId?: string) {
  if (!currentEventId.value) return;
  if (targetEventId && targetEventId !== currentEventId.value) return;
  void fetchDetail(currentEventId.value);
}

defineExpose({
  refreshIfOpen,
});

onBeforeUnmount(() => {
  readGeneration += 1;
  cancelActiveRead();
});
</script>

<template>
  <Drawer
    class="event-detail-drawer w-full sm:w-[640px]"
    header-class="event-detail-header"
    :title="$t('deviceEvent.drawer.title')"
    :description="$t('deviceEvent.drawer.subtitle')"
  >
    <div class="event-detail-body space-y-4">
      <div class="event-detail-actions">
        <Button
          size="small"
          :loading="loading"
          :disabled="!currentEventId"
          @click="onRetry"
        >
          {{ $t('deviceEvent.action.retry') }}
        </Button>
      </div>

      <Alert
        v-if="errorBanner"
        show-icon
        :type="notFound ? 'warning' : 'error'"
        :message="errorBanner"
      />

      <Spin :spinning="loading && !confirmedEvent">
        <template v-if="confirmedEvent">
          <section class="detail-section">
            <h4 class="detail-section-title">
              {{ $t('deviceEvent.drawer.section.overview') }}
            </h4>
            <Descriptions size="small" :column="1" bordered>
              <Descriptions.Item
                :label="$t('deviceEvent.drawer.field.eventName')"
              >
                {{ confirmedEvent.eventName }}
                <span class="detail-sub-code">
                  ({{ confirmedEvent.eventType }})
                </span>
              </Descriptions.Item>
              <Descriptions.Item :label="$t('deviceEvent.drawer.field.status')">
                <Tag v-if="statusMeta" :color="statusMeta.color">
                  {{ statusMeta.label }}
                </Tag>
              </Descriptions.Item>
              <Descriptions.Item
                :label="$t('deviceEvent.drawer.field.eventMode')"
              >
                {{ getEventModeLabel(confirmedEvent.eventMode) }}
                <span class="detail-sub-code">
                  ({{ confirmedEvent.eventMode }})
                </span>
              </Descriptions.Item>
              <Descriptions.Item
                :label="$t('deviceEvent.drawer.field.revision')"
              >
                <span class="font-mono">v{{ confirmedEvent.revision }}</span>
              </Descriptions.Item>
              <Descriptions.Item
                :label="$t('deviceEvent.drawer.field.protocol')"
              >
                <Tag>{{ confirmedEvent.protocol }}</Tag>
                <span class="detail-sub-code">
                  {{ confirmedEvent.sourceType }}
                </span>
              </Descriptions.Item>
              <Descriptions.Item
                :label="$t('deviceEvent.drawer.field.deviceName')"
              >
                <span class="break-all">
                  {{ displayOrDash(confirmedEvent.deviceName) }}
                </span>
              </Descriptions.Item>
              <Descriptions.Item
                :label="$t('deviceEvent.drawer.field.deviceId')"
              >
                <span class="break-all font-mono">
                  {{ confirmedEvent.deviceId }}
                </span>
              </Descriptions.Item>
              <Descriptions.Item
                :label="$t('deviceEvent.drawer.field.channelName')"
              >
                <span class="break-all">
                  {{ displayOrDash(confirmedEvent.channelName) }}
                </span>
              </Descriptions.Item>
              <Descriptions.Item
                :label="$t('deviceEvent.drawer.field.channelId')"
              >
                <span class="break-all font-mono">
                  {{ displayOrDash(confirmedEvent.channelId) }}
                </span>
              </Descriptions.Item>
            </Descriptions>
          </section>

          <section class="detail-section">
            <h4 class="detail-section-title">
              {{ $t('deviceEvent.drawer.section.timeline') }}
            </h4>
            <Descriptions size="small" :column="1" bordered>
              <Descriptions.Item
                :label="$t('deviceEvent.drawer.field.occurredTime')"
              >
                <span v-if="confirmedEvent.occurredTime !== null">
                  {{ formatEventTime(confirmedEvent.occurredTime) }}
                </span>
                <span v-else class="text-muted-foreground">
                  {{ $t('deviceEvent.time.unknownOccurred') }}
                </span>
              </Descriptions.Item>
              <Descriptions.Item
                :label="$t('deviceEvent.drawer.field.timeSource')"
              >
                {{ getTimeSourceLabel(confirmedEvent.timeSource) }}
                <span class="detail-sub-code">
                  ({{ confirmedEvent.timeSource }})
                </span>
              </Descriptions.Item>
              <Descriptions.Item
                :label="$t('deviceEvent.drawer.field.receivedTime')"
              >
                {{ formatEventTime(confirmedEvent.receivedTime) }}
              </Descriptions.Item>
              <Descriptions.Item
                :label="$t('deviceEvent.drawer.field.updatedTime')"
              >
                {{ formatEventTime(confirmedEvent.updatedTime) }}
              </Descriptions.Item>
              <Descriptions.Item
                :label="$t('deviceEvent.drawer.field.lastObservedTime')"
              >
                {{ formatEventTime(confirmedEvent.lastObservedTime) }}
              </Descriptions.Item>
              <Descriptions.Item
                :label="$t('deviceEvent.drawer.field.endedTime')"
              >
                {{ formatEventTime(confirmedEvent.endedTime) }}
              </Descriptions.Item>
              <Descriptions.Item
                :label="$t('deviceEvent.drawer.field.durationMs')"
              >
                {{ formatDurationMs(confirmedEvent.durationMs) }}
              </Descriptions.Item>
            </Descriptions>
          </section>

          <section class="detail-section">
            <Collapse v-model:active-key="diagnosticPanels" ghost>
              <Collapse.Panel
                key="diagnostics"
                :header="$t('deviceEvent.drawer.section.diagnostics')"
              >
                <Descriptions size="small" :column="1" bordered>
                  <Descriptions.Item
                    :label="$t('deviceEvent.drawer.field.eventId')"
                  >
                    <span class="break-all font-mono">
                      {{ confirmedEvent.eventId }}
                    </span>
                  </Descriptions.Item>
                  <Descriptions.Item
                    :label="$t('deviceEvent.drawer.field.sourceKey')"
                  >
                    <span class="break-all font-mono">
                      {{ displayOrDash(confirmedEvent.sourceKey) }}
                    </span>
                  </Descriptions.Item>
                  <Descriptions.Item
                    :label="$t('deviceEvent.drawer.field.originalType')"
                  >
                    <span class="break-all font-mono">
                      {{ confirmedEvent.originalType }}
                    </span>
                  </Descriptions.Item>
                  <Descriptions.Item
                    :label="$t('deviceEvent.drawer.field.description')"
                  >
                    <span class="break-all">
                      {{ displayOrDash(confirmedEvent.description) }}
                    </span>
                  </Descriptions.Item>
                  <Descriptions.Item
                    :label="$t('deviceEvent.drawer.field.sourceLevel')"
                  >
                    <span class="break-all">
                      {{ displayOrDash(confirmedEvent.sourceLevel) }}
                    </span>
                  </Descriptions.Item>
                </Descriptions>
              </Collapse.Panel>
            </Collapse>
          </section>
        </template>
      </Spin>
    </div>
  </Drawer>
</template>

<style scoped>
:global(.event-detail-header[data-slot='sheet-header']) {
  column-gap: 0.75rem;
  align-items: flex-start;
}

:global(.event-detail-header > div:first-child) {
  flex: 1 1 0;
  flex-direction: column;
  align-items: flex-start;
  min-width: 0;
  text-align: left;
}

.event-detail-body {
  min-width: 0;
  padding-bottom: 1rem;
}

.event-detail-actions {
  display: flex;
  justify-content: flex-end;
}

.detail-section {
  display: grid;
  gap: 0.5rem;
  min-width: 0;
}

.detail-section-title {
  margin: 0;
  font-size: 0.875rem;
  font-weight: 600;
  color: hsl(var(--foreground));
}

.detail-sub-code {
  margin-left: 0.375rem;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 0.75rem;
  color: hsl(var(--muted-foreground));
}

@media (prefers-reduced-motion: reduce) {
  .event-detail-body * {
    transition: none !important;
    animation: none !important;
  }
}
</style>
