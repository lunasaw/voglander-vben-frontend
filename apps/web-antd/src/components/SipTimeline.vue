<script lang="ts" setup>
import type { LabEvent } from '#/composables/useSseEvents';

import { computed } from 'vue';

import { Empty, Tag } from 'ant-design-vue';

import { $t } from '#/locales';

import { topicColor, topicLabel } from './device-event-topics';

/**
 * 设备实时事件时间线。
 *
 * 按最新事件置顶渲染方向箭头、时间、事件主题标签与摘要。
 */
const props = defineProps<{
  /** 空态提示文案。 */
  emptyText?: string;
  events: LabEvent[];
  showProtocolFields?: boolean;
}>();

/** 最新事件在顶部。 */
const ordered = computed(() =>
  [...props.events].toSorted((a, b) => b.seq - a.seq),
);

function timeOf(ts: number): string {
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

/** 摘要：按事件类型提取关键字段。 */
function summaryOf(ev: LabEvent): string {
  const d = ev.data ?? {};
  if (props.showProtocolFields) {
    return [
      'direction',
      'status',
      'result',
      'controlType',
      'configType',
      'sumNum',
      'changes',
      'source',
      'code',
      'sn',
      'channelCount',
      'count',
      'expires',
      'expire',
      'moving',
    ]
      .filter((key) => ['boolean', 'number', 'string'].includes(typeof d[key]))
      .map((key) => `${key}=${d[key]}`)
      .join(' · ');
  }
  let outcome = '';
  if (d.result === 'OK') outcome = $t('device.event.received');
  if (d.result === 'ERROR') outcome = $t('device.event.rejected');
  if (ev.topic === 'device.control') {
    const actions: Record<string, string> = {
      PTZCmd: 'device.event.ptz',
      Record: 'device.action.recordStart',
      ResetAlarm: 'device.action.alarmControl',
      StopRecord: 'device.action.recordStop',
      TeleBoot: 'device.action.reboot',
    };
    const label = actions[d.controlType];
    return [label && $t(label), outcome].filter(Boolean).join(' · ');
  }
  if (
    ev.topic === 'device.config_download' ||
    ev.topic === 'device.broadcast'
  ) {
    return [d.configType, outcome, d.sn && `SN ${d.sn}`]
      .filter(Boolean)
      .join(' · ');
  }
  if (d.result === 'ERROR') return outcome;
  if (ev.topic === 'device.status') {
    if (d.online === 'ONLINE') return $t('device.event.online');
    if (d.online === 'OFFLINE') return $t('device.event.offline');
    return d.status ?? d.online ?? '';
  }
  if (ev.topic === 'device.catalog_notify' && d.changes !== undefined) {
    return $t('device.event.changed', [d.changes]);
  }
  if (
    ['device.alarm_query', 'device.preset', 'device.recordinfo'].includes(
      ev.topic,
    )
  ) {
    return d.sumNum === undefined
      ? outcome
      : $t('device.event.total', [d.sumNum]);
  }
  if (ev.topic === 'alarm.new') {
    return (
      [d.channelId, d.alarmType, d.alarmLevel].filter(Boolean).join(' · ') ||
      (d.deviceId ?? '')
    );
  }
  if (ev.topic === 'device.catalog') {
    return `${$t('device.field.channelCount')}: ${d.channelCount ?? 0}`;
  }
  if (ev.topic === 'device.info') {
    return `${d.manufacturer ?? ''} / ${d.model ?? ''} / ${d.firmware ?? ''}`;
  }
  if (ev.topic === 'device.mobileposition') {
    let source = '';
    if (d.source === 'QUERY') source = $t('device.event.query');
    if (d.source === 'NOTIFY') source = $t('device.event.notify');
    return [source, d.position ? `lng,lat=${d.position}` : d.deviceId]
      .filter(Boolean)
      .join(' · ');
  }
  if (ev.topic === 'device.register') {
    return `${d.remoteIp ?? ''}:${d.remotePort ?? ''} ${d.transport ?? ''} expire=${
      d.expire ?? ''
    }`;
  }
  if (ev.topic === 'session.invite_ok') {
    return `callId=${d.callId ?? ''}`;
  }
  return d.deviceId ?? d.clientId ?? d.platformId ?? '';
}
</script>

<template>
  <div class="sip-timeline">
    <Empty
      v-if="ordered.length === 0"
      :description="emptyText || $t('device.msg.eventsEmpty')"
      class="py-8"
    />
    <ul v-else class="timeline-list">
      <li
        v-for="ev in ordered"
        :key="ev.seq"
        class="timeline-item"
        :class="ev.dir === 'in' ? 'dir-in' : 'dir-out'"
      >
        <span class="arrow">{{ ev.dir === 'in' ? '⬇' : '⬆' }}</span>
        <span class="time">{{ timeOf(ev.ts) }}</span>
        <Tag
          :color="ev.data?.result === 'ERROR' ? 'red' : topicColor(ev.topic)"
          class="topic-tag"
        >
          {{ topicLabel(ev.topic) }}
        </Tag>
        <span class="summary" :title="summaryOf(ev)">{{ summaryOf(ev) }}</span>
      </li>
    </ul>
  </div>
</template>

<style scoped>
.sip-timeline {
  height: 100%;
  overflow-y: auto;
}

.timeline-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 0;
  margin: 0;
  list-style: none;
}

.timeline-item {
  display: flex;
  gap: 8px;
  align-items: center;
  padding: 6px 8px;
  font-size: 13px;
  border-left: 3px solid transparent;
  border-radius: 4px;
}

.timeline-item.dir-in {
  background-color: hsl(var(--accent) / 30%);
  border-left-color: #2f54eb;
}

.timeline-item.dir-out {
  background-color: hsl(var(--accent) / 15%);
  border-left-color: #52c41a;
}

.arrow {
  font-size: 14px;
  font-weight: bold;
}

.time {
  font-variant-numeric: tabular-nums;
  color: hsl(var(--muted-foreground));
}

.topic-tag {
  margin: 0;
}

.summary {
  overflow: hidden;
  text-overflow: ellipsis;
  font-family: var(--font-mono, monospace);
  white-space: nowrap;
}
</style>
