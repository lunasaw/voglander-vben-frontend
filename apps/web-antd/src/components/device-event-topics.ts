import { $t } from '#/locales';

/**
 * 设备实时事件展示元数据。
 *
 * 维护设备详情时间线消费的 `device.*` / `session.*` / `alarm.*` topic → 标题 / 颜色映射。
 */

interface TopicMeta {
  /** device.event.<labelKey> */
  labelKey: string;
  /** ant-design-vue Tag color 或语义色 */
  color: string;
}

export const TOPIC_META: Record<string, TopicMeta> = {
  'device.register': { labelKey: 'register', color: 'green' },
  'device.online': { labelKey: 'online', color: 'green' },
  'device.offline': { labelKey: 'offline', color: 'red' },
  'device.keepalive': { labelKey: 'keepalive', color: 'blue' },
  'device.catalog': { labelKey: 'catalog', color: 'cyan' },
  'device.catalog_notify': { labelKey: 'catalogNotify', color: 'cyan' },
  'device.control': { labelKey: 'control', color: 'blue' },
  'device.broadcast': { labelKey: 'broadcast', color: 'geekblue' },
  'device.alarm_query': { labelKey: 'alarmQuery', color: 'orange' },
  'device.info': { labelKey: 'deviceInfo', color: 'cyan' },
  'device.status': { labelKey: 'deviceStatus', color: 'cyan' },
  'device.ptz_position': { labelKey: 'ptzPosition', color: 'geekblue' },
  'device.preset': { labelKey: 'preset', color: 'cyan' },
  'device.config': { labelKey: 'config', color: 'purple' },
  'device.config_download': { labelKey: 'configDownload', color: 'purple' },
  'device.recordinfo': { labelKey: 'recordInfo', color: 'cyan' },
  'device.mobileposition': { labelKey: 'mobilePosition', color: 'green' },
  'session.invite_ok': { labelKey: 'inviteOk', color: 'purple' },
  'session.bye': { labelKey: 'bye', color: 'orange' },
  'alarm.new': { labelKey: 'alarm', color: 'red' },
};

/**
 * 设备详情时间线订阅的 topic 全集：
 * `device.*`（上报/查询应答）+ `session.*`（点播会话）+ `alarm.*`（报警上报/查询应答）。
 */
export const DEVICE_DETAIL_TOPICS: string[] = Object.keys(TOPIC_META);

/** 取 topic 的展示标题（找不到映射时回退原始 topic）。 */
export function topicLabel(topic: string): string {
  const meta = TOPIC_META[topic];
  return meta ? $t(`device.event.${meta.labelKey}`) : topic;
}

/** 取 topic 的标签颜色。 */
export function topicColor(topic: string): string {
  return TOPIC_META[topic]?.color ?? 'default';
}
