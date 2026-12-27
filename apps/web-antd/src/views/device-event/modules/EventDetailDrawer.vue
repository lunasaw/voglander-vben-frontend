<script lang="ts" setup>
import type { DeviceEventApi } from '#/api/device-event';

import { computed, ref, watch } from 'vue';

import { useVbenDrawer } from '@vben/common-ui';
import { X } from '@vben/icons';

import {
  Alert,
  Button,
  Collapse,
  Descriptions,
  Spin,
  Tag,
} from 'ant-design-vue';

import { $t } from '#/locales';

import {
  formatDurationMs,
  formatEventTime,
  getEventModeLabel,
  getEventStatusMeta,
  getTimeSourceLabel,
} from '../data';

const props = defineProps<{
  confirmedEvent?: DeviceEventApi.DeviceEventVO;
  issue?: 'invalid' | 'missing' | 'pending';
  reading: boolean;
}>();
const emit = defineEmits<{ retry: [] }>();
const diagnosticPanels = ref<string[]>([]);
const body = ref<HTMLElement>();

// A 404 removes the retry and diagnostics controls. Move their focus before
// they disappear so even a drawer with only a close button keeps its Tab loop.
watch(
  () => props.issue,
  (issue) => {
    if (issue === 'missing' && body.value?.contains(document.activeElement)) {
      body.value
        .closest('[role=dialog]')
        ?.querySelector<HTMLButtonElement>('[data-event-close]')
        ?.focus();
    }
  },
);

const [Drawer] = useVbenDrawer({
  closeOnPressEscape: true,
  footer: false,
  openAutoFocus: true,
  onOpenChange() {
    diagnosticPanels.value = [];
  },
});

const statusMeta = computed(() =>
  props.confirmedEvent ? getEventStatusMeta(props.confirmedEvent.status) : null,
);
const errorBanner = computed(() => {
  switch (props.issue) {
    case 'missing': {
      return $t('deviceEvent.notFound');
    }
    case 'invalid': {
      return $t('deviceEvent.invalid');
    }
    case 'pending': {
      return $t('deviceEvent.drawer.staleUpdate');
    }
    default: {
      return '';
    }
  }
});
const displayOrDash = (value: null | string | undefined) =>
  value === null || value === undefined || value === '' ? '-' : value;
</script>

<template>
  <Drawer
    class="event-detail-drawer w-full sm:w-[640px]"
    header-class="event-detail-header"
    :title="$t('deviceEvent.drawer.title')"
    :description="$t('deviceEvent.drawer.subtitle')"
  >
    <template #close-icon>
      <button
        type="button"
        data-event-close
        class="hover:bg-accent hover:text-accent-foreground focus-visible:ring-ring inline-flex size-8 items-center justify-center px-1 text-lg font-medium whitespace-nowrap focus-visible:ring-1 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50"
        :aria-label="$t('deviceEvent.action.close')"
      >
        <X class="size-4" />
      </button>
    </template>
    <div ref="body" class="event-detail-body space-y-4">
      <div v-if="issue !== 'missing'" class="event-detail-actions">
        <Button size="small" :loading="reading" @click="emit('retry')">
          {{ $t('deviceEvent.action.retry') }}
        </Button>
      </div>

      <Alert
        v-if="errorBanner"
        show-icon
        :type="issue === 'missing' ? 'warning' : 'error'"
        :message="errorBanner"
      />

      <Spin :spinning="reading && !confirmedEvent">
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
  margin-top: 1rem;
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
