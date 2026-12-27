<script lang="ts" setup>
import type { DeviceApi } from '#/api/device';
import type { LabEvent } from '#/composables/useSseEvents';

import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue';

import { useAccess } from '@vben/access';

import { Button, message, Select, Switch } from 'ant-design-vue';

import {
  broadcast,
  controlAlarm,
  controlRecordStart,
  controlRecordStop,
  getDeviceChannelPage,
  liveStart,
  liveStop,
  ptzControl,
  queryAlarm,
  queryCatalog,
  queryDeviceInfo,
  queryDeviceStatus,
  queryMobilePosition,
  queryPreset,
  queryRecord,
  rebootDevice,
  toggleDeviceSubscription,
} from '#/api/device';
import DeviceCommandPanel from '#/components/DeviceCommandPanel.vue';
import MediaPlayer from '#/components/MediaPlayer.vue';
import PtzControl from '#/components/PtzControl.vue';
import SipTimeline from '#/components/SipTimeline.vue';
import { $t } from '#/locales';

import { mergeDeviceEvents } from '../data';
import GbTalkButton from './gb-talk-button.vue';
import { useDeviceConfig } from './use-device-config';

/**
 * 设备操作面板（§4.3）。
 *
 * 复用红线（去重核心）：
 *  - PTZ / 点播 直接调既有 /ptz、/live 端点（与协议台 ServerPanel 同源），不重建。
 *  - PtzControl / MediaPlayer / SipTimeline 一律 import 复用。
 *  - 支链命令（query-status/preset/mobile-position、config、record、alarm、broadcast）调 S2 新端点。
 *
 * 本组件 prop 驱动（device），由 device-detail.vue 抽屉包裹，便于单测。
 */
const props = withDefaults(
  defineProps<{
    /** 挂载即自动点播（列表「实时点播」入口）。 */
    autoLive?: boolean;
    /** 选中设备；null 时命令禁用。 */
    device?: DeviceApi.DeviceVO | null;
    /** 设备相关 SSE 事件（已按 deviceId 过滤），用于时间线。 */
    events?: LabEvent[];
  }>(),
  { autoLive: false, device: null, events: () => [] },
);

const emit = defineEmits<{
  /**
   * 开关成功后由详情抽屉同步当前订阅，并通知列表更新对应的设备。
   */
  subscriptionChange: [
    { enabled: boolean; kind: 'alarm' | 'catalog' | 'position' },
  ];
}>();

const { hasAccessByCodes } = useAccess();

const loading = ref(false);

/** 点播播放器弹窗。 */
const playerOpen = ref(false);
const playerUrls = ref<DeviceApi.LivePlayVO['playUrls']>(undefined);
const playerTitle = ref('');
const playerTalkTarget = ref<{ channelId: string; deviceId: string }>();

const deviceId = computed(() => props.device?.deviceId ?? '');
const hasDevice = computed(() => !!deviceId.value);
const broadcastOpen = ref(false);
const { config, configStatus, requestConfig } = useDeviceConfig(
  () => deviceId.value,
  () => props.events,
);

/* 点播与 PTZ 共享同一条目录记录，切换设备时立即丢弃旧请求及其选择。 */
const channelOptions = ref<Array<{ label: string; value: string }>>([]);
const channelId = ref('');
const channelLoading = ref(false);
let catalogRequest: AbortController | undefined;

async function loadChannels(preferred = '') {
  catalogRequest?.abort();
  const id = deviceId.value;
  channelId.value = '';
  channelOptions.value = [];
  channelLoading.value = !!id;
  if (!id) {
    return false;
  }
  const request = new AbortController();
  catalogRequest = request;
  try {
    const resp = await getDeviceChannelPage(
      { page: 1, size: 200 },
      { deviceId: id },
      request.signal,
    );
    if (request.signal.aborted) return false;
    channelOptions.value = resp.items.map((c) => ({
      label: c.name ? `${c.channelId} · ${c.name}` : c.channelId,
      value: c.channelId,
    }));
    // 旧协议台的短编码在空目录时可追加序号，完整国标编码不能再拼成 22 位。
    const legacy = id.length <= 18 ? `${id}01` : '';
    channelId.value = channelOptions.value.some((o) => o.value === preferred)
      ? preferred
      : (channelOptions.value[0]?.value ?? legacy);
    return !!channelId.value;
  } catch {
    if (!request.signal.aborted) message.error($t('device.channel.loadFailed'));
    return false;
  } finally {
    if (!request.signal.aborted) channelLoading.value = false;
  }
}

// 表格应用 SSE 时会替换行对象。详情独立保留最新读数，不依赖列表引用或有限的时间线历史。
const overview = shallowRef<DeviceApi.DeviceVO | null>(null);
let lastSeq = -1;
watch(
  [() => props.device, () => props.events],
  ([row, events], [previous]) => {
    if (row !== previous) {
      overview.value = row;
      lastSeq = -1;
    }
    if (!row) return;
    const pending = events.filter((ev) => ev.seq > lastSeq);
    const latest = pending.at(-1);
    if (!latest) return;
    lastSeq = latest.seq;
    overview.value =
      mergeDeviceEvents([overview.value ?? row], pending)[0] ?? row;
  },
  { immediate: true },
);
const isOnline = computed(() => overview.value?.status === 1);

/** 设备访问地址 ip:port（缺失回退占位）。 */
const address = computed(() => {
  const ip = overview.value?.ip;
  const port = overview.value?.port;
  if (!ip) {
    return '—';
  }
  return port ? `${ip}:${port}` : ip;
});

/** 协议/类型展示名（typeName 优先，回退 protocolName）。 */
const typeName = computed(
  () => props.device?.typeName ?? props.device?.protocolName ?? '—',
);

/** Unix 毫秒 → 本地时间字符串（后端 Time 字段均毫秒）。 */
function fmtTime(ms?: number) {
  return ms ? new Date(ms).toLocaleString() : '—';
}

/**
 * 统一命令执行：校验设备在线 + 权限码，再调 fn，最后 toast。
 * 任一前置不满足直接 return（权限双重防护 §4.3）。
 */
async function run(
  code: string,
  fn: () => Promise<unknown>,
  okKey = 'device.msg.cmdSent',
) {
  if (!hasDevice.value) {
    return;
  }
  if (!hasAccessByCodes([code])) {
    message.error($t('device.msg.noPermission'));
    return;
  }
  loading.value = true;
  try {
    await fn();
    message.success($t(okKey));
  } catch {
    message.error($t('device.msg.cmdFailed'));
  } finally {
    loading.value = false;
  }
}

/**
 * 设备命令分发（DeviceCommandPanel emit）。
 *
 * 命令集与协议验证台对等（验证台「验协议」、设备页「管设备」）；此处注入的是
 * 设备页实现：权限码门禁（Device:Cmd:*）+ #/api/device 端点。
 */
function onCommand({
  code,
  configType,
}: {
  code: string;
  configType?: string;
}) {
  const id = deviceId.value;
  // 录像 / 报警查询后端强制时间范围（Unix 毫秒），默认最近 24h。
  // G1：录像结果走 device.recordinfo 通知，列表本体暂无读端点 → 仅触发 + 提示。
  const endTime = Date.now();
  const startTime = endTime - 24 * 60 * 60 * 1000;
  const map: Record<
    string,
    { fn: () => Promise<unknown>; ok?: string; perm: string }
  > = {
    queryCatalog: { perm: 'Device:Cmd:Query', fn: () => queryCatalog(id) },
    queryInfo: { perm: 'Device:Cmd:Query', fn: () => queryDeviceInfo(id) },
    queryStatus: { perm: 'Device:Cmd:Query', fn: () => queryDeviceStatus(id) },
    queryPreset: { perm: 'Device:Cmd:Query', fn: () => queryPreset(id) },
    queryMobilePosition: {
      perm: 'Device:Cmd:Query',
      fn: () => queryMobilePosition(id),
    },
    configDownload: {
      perm: 'Device:Cmd:Config',
      fn: () => requestConfig(configType ?? 'BASIC'),
    },
    recordStart: {
      perm: 'Device:Cmd:Record',
      fn: () => controlRecordStart(id),
    },
    recordStop: { perm: 'Device:Cmd:Record', fn: () => controlRecordStop(id) },
    recordQuery: {
      perm: 'Device:Cmd:Record',
      ok: 'device.msg.recordQuerySent',
      fn: () => queryRecord({ deviceId: id, startTime, endTime }),
    },
    alarmQuery: {
      perm: 'Device:Cmd:Alarm',
      fn: () => queryAlarm({ deviceId: id, startTime, endTime }),
    },
    // 详情页没有指定报警方式或类型，复位当前设备的全部活动报警。
    alarmControl: {
      perm: 'Device:Cmd:Alarm',
      fn: () =>
        controlAlarm({ deviceId: id, alarmMethod: '0', alarmType: '0' }),
    },
    broadcast: {
      perm: 'Device:Cmd:Broadcast',
      fn: async () => {
        const sent = await broadcast(id);
        if (!sent) throw new Error('Broadcast');
        if (id === deviceId.value) broadcastOpen.value = true;
      },
    },
    reboot: { perm: 'Device:Cmd:Config', fn: () => rebootDevice(id) },
  };
  const entry = map[code];
  if (!entry) {
    return;
  }
  run(entry.perm, entry.fn, entry.ok);
}

/* ------------------------- 订阅（GB28181-2022 §9.11 SUBSCRIBE 意图开关） -------------------------
   订阅是有状态开关（非一次性 query）：开即下发 SUBSCRIBE、关即撤销，状态由后端
   按设备回填到 device.subscription{catalog,position,alarm}。开关采用「成功才提交」语义：
   先乐观置位，失败回退原值（与列表/协议台一致），权限门禁 Device:Subscription:Edit。 */
const subState = ref({ alarm: false, catalog: false, position: false });
const subLoading = ref({ alarm: false, catalog: false, position: false });

/** 从 device.subscription 初始化开关态（设备切换时同步）。 */
watch(
  () => props.device?.subscription,
  (sub) => {
    subState.value = {
      alarm: sub?.alarm ?? false,
      catalog: sub?.catalog ?? false,
      position: sub?.position ?? false,
    };
  },
  { immediate: true, deep: true },
);

const SUB_TYPE: Record<
  'alarm' | 'catalog' | 'position',
  DeviceApi.SubscriptionType
> = {
  alarm: 'ALARM',
  catalog: 'CATALOG',
  position: 'MOBILE_POSITION',
};

/** 开关订阅：成功提交、失败回退（CellSwitch 风格）。 */
async function onSubscriptionToggle(
  kind: 'alarm' | 'catalog' | 'position',
  enabled: boolean,
) {
  const id = deviceId.value;
  if (!id) {
    return;
  }
  if (!hasAccessByCodes(['Device:Subscription:Edit'])) {
    message.error($t('device.msg.noPermission'));
    return;
  }
  subLoading.value[kind] = true;
  try {
    const changed = await toggleDeviceSubscription(id, SUB_TYPE[kind], enabled);
    if (changed === false) throw new Error('Subscription');
    if (deviceId.value !== id) return;
    subState.value[kind] = enabled; // 成功才提交
    emit('subscriptionChange', { kind, enabled });
    message.success(
      $t(enabled ? 'device.msg.subscribeOn' : 'device.msg.subscribeOff', [
        $t(`device.subscription.${kind}`),
      ]),
    );
  } catch {
    message.error($t('device.msg.cmdFailed'));
  } finally {
    subLoading.value[kind] = false;
  }
}

/* ----------------------------- PTZ（复用 /ptz） ----------------------------- */
function onPtz(payload: {
  channelId?: string;
  command: string;
  deviceId: string;
  speed: number;
}) {
  if (
    !channelId.value ||
    payload.channelId !== channelId.value ||
    payload.deviceId !== deviceId.value
  )
    return;
  run('Device:Cmd:Ptz', () => ptzControl(payload), 'device.msg.ptzSent');
}

/* ----------------------------- 点播（复用 /live） ----------------------------- */
let playerEpoch = 0;
let currentStream: string | undefined;
function releaseStream(stream?: string) {
  if (stream)
    void liveStop(stream).catch(() =>
      message.error($t('device.msg.stopFailed')),
    );
}

function onLiveStart() {
  if (
    !hasDevice.value ||
    !channelId.value ||
    playerOpen.value ||
    loading.value
  ) {
    return;
  }
  if (!hasAccessByCodes(['Device:Cmd:Live'])) {
    message.error($t('device.msg.noPermission'));
    return;
  }
  loading.value = true;
  const target = { deviceId: deviceId.value, channelId: channelId.value };
  const epoch = ++playerEpoch;
  liveStart(target)
    .then((vo) => {
      if (epoch !== playerEpoch) {
        releaseStream(vo?.streamId);
        return;
      }
      // GB 直播首选 HTTP-FLV（首帧快）；有可播地址才开弹窗，失败不打扰。
      if (vo?.playUrls && Object.keys(vo.playUrls).length > 0) {
        message.success($t('device.msg.liveSent'));
        currentStream = vo.streamId;
        playerUrls.value = vo.playUrls;
        playerTitle.value = `${target.deviceId} · ${target.channelId}`;
        playerTalkTarget.value = target;
        playerOpen.value = true;
      } else {
        releaseStream(vo?.streamId);
        message.error($t('device.msg.liveUnavailable'));
      }
    })
    .catch(() => {
      if (epoch === playerEpoch)
        message.error($t('device.msg.liveUnavailable'));
    })
    .finally(() => {
      if (epoch === playerEpoch) loading.value = false;
    });
}

function onPlayerClose() {
  playerEpoch++;
  playerOpen.value = false;
  playerTalkTarget.value = undefined;
  playerUrls.value = undefined;
  releaseStream(currentStream);
  currentStream = undefined;
}

watch(
  deviceId,
  async () => {
    onPlayerClose();
    broadcastOpen.value = false;
    loading.value = false;
    if ((await loadChannels()) && props.autoLive) onLiveStart();
  },
  { immediate: true },
);
watch(
  () => props.events.findLast((event) => event.topic === 'device.catalog')?.seq,
  (seq) => {
    if (seq !== undefined) void loadChannels(channelId.value);
  },
);
onBeforeUnmount(() => {
  catalogRequest?.abort();
  onPlayerClose();
});
</script>

<template>
  <div
    class="sentinel"
    :class="{ 'is-online': isOnline, 'no-device': !hasDevice }"
  >
    <!-- 状态带：脉冲雷达点 + 设备身份 + 网格纹理（记忆点） -->
    <header class="sentinel-band">
      <div class="band-grid" aria-hidden="true"></div>
      <div class="band-main">
        <span class="radar" :class="{ live: isOnline }" aria-hidden="true">
          <span class="radar-core"></span>
          <span class="radar-wave"></span>
        </span>
        <div class="band-id">
          <div class="band-name">{{ device?.name || $t('device.title') }}</div>
          <div class="band-code">{{ device?.deviceId ?? '—' }}</div>
        </div>
      </div>
      <div class="band-status">
        <span class="status-dot"></span>
        {{
          isOnline ? $t('device.status.online') : $t('device.status.offline')
        }}
      </div>
    </header>

    <!-- 概览读数条：单行紧凑（状态/通道/类型/地址/心跳/注册），不挤占操作区 -->
    <section class="meta-rail">
      <div class="meta-cell">
        <span class="meta-key">{{ $t('device.field.channelCount') }}</span>
        <span class="meta-val">{{ overview?.channelCount ?? 0 }}</span>
      </div>
      <div class="meta-cell">
        <span class="meta-key">{{ $t('device.field.type') }}</span>
        <span class="meta-val mono">{{ typeName }}</span>
      </div>
      <div class="meta-cell meta-grow">
        <span class="meta-key">{{ $t('device.field.ip') }}</span>
        <span class="meta-val mono">{{ address }}</span>
      </div>
      <div class="meta-cell meta-grow">
        <span class="meta-key">{{ $t('device.field.keepaliveTime') }}</span>
        <span class="meta-val mono sm">{{
          fmtTime(overview?.keepaliveTime)
        }}</span>
      </div>
      <div class="meta-cell meta-grow">
        <span class="meta-key">{{ $t('device.field.registerTime') }}</span>
        <span class="meta-val mono sm">{{
          fmtTime(overview?.registerTime)
        }}</span>
      </div>
    </section>

    <!-- SUB 订阅（GB28181-2022 §9.11 SUBSCRIBE 意图开关：目录 / 位置 / 告警；状态后端回填） -->
    <section class="deck">
      <div class="deck-label">
        <span class="deck-no">SUB</span>{{ $t('device.section.subscribe') }}
      </div>
      <div class="sub-switches">
        <label class="sub-switch">
          <Switch
            :checked="subState.catalog"
            :loading="subLoading.catalog"
            :disabled="!hasDevice"
            size="small"
            @change="(v) => onSubscriptionToggle('catalog', !!v)"
          />
          <span class="sub-text">{{ $t('device.subscription.catalog') }}</span>
        </label>
        <label class="sub-switch">
          <Switch
            :checked="subState.position"
            :loading="subLoading.position"
            :disabled="!hasDevice"
            size="small"
            @change="(v) => onSubscriptionToggle('position', !!v)"
          />
          <span class="sub-text">{{ $t('device.subscription.position') }}</span>
        </label>
        <label class="sub-switch">
          <Switch
            :checked="subState.alarm"
            :loading="subLoading.alarm"
            :disabled="!hasDevice"
            size="small"
            @change="(v) => onSubscriptionToggle('alarm', !!v)"
          />
          <span class="sub-text">{{ $t('device.subscription.alarm') }}</span>
        </label>
      </div>
    </section>

    <!-- 01 云台 -->
    <section class="deck">
      <div class="deck-label">
        <span class="deck-no">01</span>{{ $t('device.section.ptz') }}
      </div>
      <PtzControl
        :device-id="deviceId"
        :channel-id="channelId"
        :disabled="!hasDevice || loading || !channelId"
        @command="onPtz"
      />
    </section>

    <!-- 02 全协议命令面板（与协议验证台同源组件，能力对等） -->
    <section class="deck">
      <div class="deck-label">
        <span class="deck-no">02</span>{{ $t('device.section.commands') }}
      </div>
      <DeviceCommandPanel
        :disabled="!hasDevice || loading"
        @command="onCommand"
      >
        <template #config>
          <div
            v-if="configStatus || config"
            class="config-result"
            role="status"
          >
            <span v-if="configStatus">{{
              $t(`device.msg.${configStatus}`)
            }}</span>
            <template v-else-if="config">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <strong>{{ config.type }}</strong>
                <a :href="config.href" :download="config.filename">{{
                  $t('device.action.saveJson')
                }}</a>
              </div>
              <dl>
                <div v-for="(value, key) in config.values" :key="key">
                  <dt>{{ $t(`device.configField.${key}`) }}</dt>
                  <dd>{{ value }}</dd>
                </div>
              </dl>
            </template>
          </div>
        </template>
        <template #other>
          <GbTalkButton
            v-if="
              broadcastOpen &&
              channelId &&
              hasAccessByCodes(['Device:Cmd:Broadcast'])
            "
            :device-id="deviceId"
            :channel-id="channelId"
            broadcast
          />
        </template>
      </DeviceCommandPanel>
    </section>

    <!-- 03 点播（指定通道）：通道下拉 + 起播按钮，返回 playUrls 后开 MediaPlayer 弹窗 -->
    <section class="deck">
      <div class="deck-label">
        <span class="deck-no">03</span>{{ $t('device.section.media') }}
      </div>
      <div class="media-row">
        <Select
          v-model:value="channelId"
          class="channel-select"
          :options="channelOptions"
          :loading="channelLoading"
          :disabled="!hasDevice || loading || channelLoading"
          :placeholder="$t('device.channel.select')"
          show-search
          option-filter-prop="label"
        />
        <Button
          v-if="hasDevice && !channelLoading && !channelId"
          @click="loadChannels()"
        >
          {{ $t('device.channel.reload') }}
        </Button>
        <Button
          type="primary"
          :disabled="!hasDevice || loading || !channelId"
          @click="onLiveStart"
        >
          {{ $t('device.action.live') }}
        </Button>
      </div>
    </section>

    <!-- 04 实时事件时间线（复用 SipTimeline，过滤当前设备 device.*） -->
    <section class="deck deck-events">
      <div class="deck-label">
        <span class="deck-no">04</span>{{ $t('device.section.events') }}
      </div>
      <div class="timeline-wrap">
        <SipTimeline
          :events="events"
          :empty-text="$t('device.msg.eventsEmpty')"
        />
      </div>
    </section>

    <!-- 点播播放器弹窗：liveStart 返回 playUrls 后自动起播。 -->
    <MediaPlayer
      :open="playerOpen"
      :play-urls="playerUrls"
      :title="playerTitle"
      format="httpFlv"
      @close="onPlayerClose"
    >
      <template #controls-extra>
        <GbTalkButton
          v-if="
            playerOpen &&
            playerTalkTarget &&
            hasAccessByCodes(['Device:Cmd:Broadcast'])
          "
          :device-id="playerTalkTarget.deviceId"
          :channel-id="playerTalkTarget.channelId"
        />
      </template>
    </MediaPlayer>
  </div>
</template>

<style scoped>
/* ============================ Sentinel Console ============================
   监控指挥台美学：等宽技术读数 + 脉冲雷达状态带 + 序号化分区 + 发丝边框瓦片。
   全部基于主题令牌（hsl(var(--*))），自适应明暗；不引入新 ant 组件、不改业务逻辑。
   ========================================================================= */
.sentinel {
  --mono: 'JetBrains Mono', 'IBM Plex Mono', ui-monospace, 'SF Mono', monospace;
  --hair: hsl(var(--border));
  --glow: var(--success);

  display: flex;
  flex-direction: column;
  gap: 18px;
  padding: 2px;
}

.sentinel.no-device {
  opacity: 0.78;
}

/* ---- 入场：分区自上而下错峰淡入上移 ---- */
.deck,
.meta-rail,
.sentinel-band {
  opacity: 0;
  transform: translateY(10px);
  animation: rise 0.5s cubic-bezier(0.22, 1, 0.36, 1) forwards;
}

/* 错峰：meta-rail(概览) → SUB → PTZ → 命令 → 点播 → 事件，按 section 序递增。
   header 非 section，故 section 序列从 meta-rail 起算（nth-of-type 1..6）。 */
.sentinel section:nth-of-type(1) {
  animation-delay: 0.08s;
}

.sentinel section:nth-of-type(2) {
  animation-delay: 0.13s;
}

.sentinel section:nth-of-type(3) {
  animation-delay: 0.18s;
}

.sentinel section:nth-of-type(4) {
  animation-delay: 0.23s;
}

.sentinel section:nth-of-type(5) {
  animation-delay: 0.28s;
}

.sentinel section:nth-of-type(6) {
  animation-delay: 0.33s;
}

@keyframes rise {
  to {
    opacity: 1;
    transform: translateY(0);
  }
}

/* ============================ 状态带（记忆点） ============================ */
.sentinel-band {
  position: relative;
  display: flex;
  gap: 16px;
  align-items: center;
  justify-content: space-between;
  padding: 18px 20px;
  overflow: hidden;
  background:
    radial-gradient(
      120% 140% at 0% 0%,
      hsl(var(--success) / 12%),
      transparent 55%
    ),
    linear-gradient(
      135deg,
      hsl(var(--card)) 0%,
      hsl(var(--background-deep, var(--background))) 100%
    );
  border: 1px solid var(--hair);
  border-radius: calc(var(--radius) + 4px);
  box-shadow:
    inset 0 1px 0 hsl(var(--foreground) / 6%),
    0 18px 40px -28px hsl(var(--foreground) / 45%);
  animation-delay: 0.02s;
}

/* 离线时去掉绿调，回落中性 */
.sentinel:not(.is-online) .sentinel-band {
  background:
    radial-gradient(
      120% 140% at 0% 0%,
      hsl(var(--muted-foreground) / 10%),
      transparent 55%
    ),
    linear-gradient(
      135deg,
      hsl(var(--card)) 0%,
      hsl(var(--background-deep, var(--background))) 100%
    );
}

.band-grid {
  position: absolute;
  inset: 0;
  pointer-events: none;
  background-image:
    linear-gradient(hsl(var(--foreground) / 4%) 1px, transparent 1px),
    linear-gradient(90deg, hsl(var(--foreground) / 4%) 1px, transparent 1px);
  background-size: 22px 22px;
  mask-image: linear-gradient(90deg, transparent, #000 40%, #000);
}

.band-main {
  position: relative;
  z-index: 1;
  display: flex;
  gap: 14px;
  align-items: center;
  min-width: 0;
}

/* 脉冲雷达点 */
.radar {
  position: relative;
  display: inline-flex;
  flex-shrink: 0;
  width: 14px;
  height: 14px;
}

.radar-core {
  position: absolute;
  inset: 3px;
  background: hsl(var(--muted-foreground));
  border-radius: 50%;
}

.radar.live .radar-core {
  background: hsl(var(--glow));
  box-shadow: 0 0 10px hsl(var(--glow) / 80%);
}

.radar-wave {
  position: absolute;
  inset: 0;
  border: 1px solid hsl(var(--glow));
  border-radius: 50%;
  opacity: 0;
}

.radar.live .radar-wave {
  animation: ping 1.8s cubic-bezier(0, 0, 0.2, 1) infinite;
}

@keyframes ping {
  0% {
    opacity: 0.7;
    transform: scale(0.6);
  }

  70%,
  100% {
    opacity: 0;
    transform: scale(2.4);
  }
}

.band-id {
  min-width: 0;
}

.band-name {
  overflow: hidden;
  text-overflow: ellipsis;
  font-size: 16px;
  font-weight: 650;
  line-height: 1.2;
  color: hsl(var(--foreground));
  white-space: nowrap;
}

.band-code {
  margin-top: 2px;
  font-family: var(--mono);
  font-size: 12px;
  color: hsl(var(--muted-foreground));
  letter-spacing: 0.06em;
}

.band-status {
  position: relative;
  z-index: 1;
  display: inline-flex;
  flex-shrink: 0;
  gap: 7px;
  align-items: center;
  padding: 5px 12px;
  font-family: var(--mono);
  font-size: 11px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.12em;
  border: 1px solid var(--hair);
  border-radius: 999px;
}

.is-online .band-status {
  color: hsl(var(--success));
  background: hsl(var(--success) / 10%);
  border-color: hsl(var(--success) / 35%);
}

.sentinel:not(.is-online) .band-status {
  color: hsl(var(--muted-foreground));
}

.status-dot {
  width: 6px;
  height: 6px;
  background: currentcolor;
  border-radius: 50%;
}

/* ============================ 分区（deck） ============================ */
.deck {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.deck-label {
  display: flex;
  gap: 10px;
  align-items: center;
  font-family: var(--mono);
  font-size: 11px;
  font-weight: 600;
  color: hsl(var(--muted-foreground));
  text-transform: uppercase;
  letter-spacing: 0.18em;
}

.deck-label::after {
  flex: 1;
  height: 1px;
  content: '';
  background: linear-gradient(90deg, var(--hair), transparent);
}

.deck-no {
  display: inline-grid;
  place-items: center;
  min-width: 26px;
  height: 18px;
  padding: 0 6px;
  font-size: 10px;
  color: hsl(var(--accent-foreground, var(--foreground)));
  background: hsl(var(--accent, var(--muted)));
  border-radius: 4px;
}

/* ============================ 订阅快捷分区 ============================ */
.sub-switches {
  display: flex;
  flex-wrap: wrap;
  gap: 12px 28px;
}

.sub-switch {
  display: inline-flex;
  gap: 8px;
  align-items: center;
  cursor: pointer;
}

.sub-text {
  font-size: 13px;
  color: hsl(var(--foreground) / 88%);
}

/* ============================ 概览读数条（单行紧凑） ============================
   取代原概览瓦片网格——发丝边框横条，cell 间竖向分隔，等宽读数；
   释放纵向空间给下方操作区。窄屏自动换行。 */
.meta-rail {
  display: flex;
  flex-wrap: wrap;
  gap: 2px 0;
  padding: 10px 4px;
  background: hsl(var(--card));
  border: 1px solid var(--hair);
  border-radius: var(--radius);
  box-shadow: inset 0 1px 0 hsl(var(--foreground) / 5%);
}

.meta-cell {
  display: flex;
  flex: 0 0 auto;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
  padding: 2px 16px;
  border-left: 1px solid var(--hair);
}

.meta-cell:first-child {
  border-left: 0;
}

/* IP / 时间等长字段占据剩余空间，均分弹性 */
.meta-grow {
  flex: 1 1 150px;
}

.meta-key {
  font-family: var(--mono);
  font-size: 9.5px;
  color: hsl(var(--muted-foreground));
  text-transform: uppercase;
  letter-spacing: 0.14em;
}

.meta-val {
  overflow: hidden;
  text-overflow: ellipsis;
  font-size: 14px;
  font-weight: 650;
  line-height: 1.2;
  color: hsl(var(--foreground));
  white-space: nowrap;
}

.meta-val.mono {
  font-family: var(--mono);
  font-size: 12.5px;
  font-weight: 600;
}

.meta-val.sm {
  font-size: 11.5px;
}

/* ============================ 点播行（通道下拉 + 起播） ============================ */
.config-result {
  padding: 10px 12px;
  margin-top: 6px;
  font-size: 13px;
  background: hsl(var(--muted) / 35%);
  border: 1px solid var(--hair);
  border-radius: var(--radius);
}

.config-result a {
  color: hsl(var(--primary));
  text-decoration: underline;
}

.config-result dl {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 24px;
  margin: 8px 0 0;
}

.config-result dt {
  color: hsl(var(--muted-foreground));
}

.config-result dd {
  margin: 0;
  overflow-wrap: anywhere;
}

.media-row {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  align-items: center;
}

.channel-select {
  flex: 1 1 200px;
  min-width: 0;
  max-width: 360px;
}

/* ============================ 事件流 ============================ */
.deck-events {
  flex: 1;
  min-height: 0;
}

.timeline-wrap {
  min-height: 200px;
  max-height: 340px;
  overflow: hidden;
  background:
    radial-gradient(
      100% 60% at 50% 0%,
      hsl(var(--foreground) / 3%),
      transparent
    ),
    hsl(var(--card));
  border: 1px solid var(--hair);
  border-radius: var(--radius);
  box-shadow: inset 0 1px 0 hsl(var(--foreground) / 5%);
}

/* ============================ 复用组件的指挥台化（仅本视图作用域） ============================
   PtzControl / DeviceCommandPanel 内部用 ant Button + Divider，:deep 重塑为终端按键观感，
   不影响协议验证台等其它引用处（scoped + 仅 .sentinel 下生效）。 */
.sentinel :deep(.ant-btn:not(.ant-btn-primary)) {
  font-family: var(--mono);
  font-size: 12px;
  letter-spacing: 0.04em;
  background: hsl(var(--card));
  border-color: var(--hair);
  transition:
    border-color 0.18s,
    box-shadow 0.18s,
    transform 0.12s;
}

.sentinel :deep(.ant-btn:not(.ant-btn-primary):not([disabled]):hover) {
  color: hsl(var(--foreground));
  border-color: hsl(var(--foreground) / 35%);
  box-shadow: 0 0 0 3px hsl(var(--foreground) / 6%);
  transform: translateY(-1px);
}

.sentinel :deep(.ant-btn-dangerous:not([disabled]):hover) {
  border-color: hsl(var(--destructive) / 55%);
  box-shadow: 0 0 0 3px hsl(var(--destructive) / 12%);
}

.sentinel :deep(.ant-btn-primary) {
  font-weight: 600;
  letter-spacing: 0.04em;
  box-shadow: 0 8px 22px -12px hsl(var(--primary) / 80%);
}

/* DeviceCommandPanel 内部分组 Divider → 收窄为次级标签 */
.sentinel :deep(.device-command-panel .ant-divider) {
  margin: 14px 0 10px;
  font-family: var(--mono);
  font-size: 10px;
  color: hsl(var(--muted-foreground));
  text-transform: uppercase;
  letter-spacing: 0.16em;
  border-color: var(--hair);
}

.sentinel :deep(.device-command-panel .ant-divider:first-child) {
  margin-top: 0;
}

@media (prefers-reduced-motion: reduce) {
  .deck,
  .sentinel-band {
    opacity: 1;
    transform: none;
    animation: none;
  }

  .radar.live .radar-wave {
    animation: none;
  }
}
</style>
