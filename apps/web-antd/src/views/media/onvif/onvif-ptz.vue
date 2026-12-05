<script setup lang="ts">
import type { OnvifCredentials } from '#/api/media/onvif';
import type {
  OnvifPtzMode,
  OnvifPtzPreset,
  OnvifPtzStatus,
  OnvifPtzVector,
} from '#/api/media/onvif-ptz';

import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue';

import { preferences } from '@vben/preferences';

import { Alert, Button, Input, InputNumber, Popconfirm, Select, Space } from 'ant-design-vue';

import { onvifPtz } from '#/api/media/onvif-ptz';
import { ApiRequestError } from '#/api/request';

const props = defineProps<{
  cameraId: string;
  credentials: OnvifCredentials;
  disabled?: boolean;
  profile?: string;
}>();

const t = (zh: string, en: string) => preferences.app.locale.startsWith('zh') ? zh : en;
const ready = computed(() => !!props.profile && props.profile !== '@zlm-default' && !props.disabled);
const status = ref<OnvifPtzStatus>();
const presets = ref<OnvifPtzPreset[]>();
const available = ref(false);
const checking = ref(false);
const busy = ref(false);
const error = ref('');
const presetError = ref('');
const result = ref('');
const name = ref('');
const mode = ref<OnvifPtzMode>('continuous');
const position = reactive<OnvifPtzVector>({ pan: 0, tilt: 0, zoom: 0 });
let generation = 0;

function clear() {
  generation++;
  available.value = false;
  checking.value = false;
  busy.value = false;
  status.value = undefined;
  presets.value = undefined;
  error.value = '';
  presetError.value = '';
  result.value = '';
  name.value = '';
  Object.assign(position, { pan: 0, tilt: 0, zoom: 0 });
}

watch(
  () => [props.cameraId, props.profile, props.credentials.username, props.credentials.password],
  clear,
  { flush: 'sync' },
);
onBeforeUnmount(clear);

function context() {
  if (!ready.value || !props.profile) return undefined;
  return {
    id: props.cameraId,
    input: { credentials: { ...props.credentials }, profile: props.profile },
  };
}

function statusCode(cause: unknown): number | undefined {
  return cause instanceof ApiRequestError ? cause.meta.httpStatus : undefined;
}

function reason(cause: unknown) {
  switch (statusCode(cause)) {
    case 422: {
      return t('设备拒绝认证，请检查摄像头账号、密码和设备时钟。', 'Camera authentication failed. Check camera credentials and clock.');
    }
    case 501: {
      return t('设备没有声明 ONVIF 云台服务。', 'The device does not advertise an ONVIF PTZ service.');
    }
    case 504: {
      return t('等待设备响应超时，操作结果未知。请先刷新状态。', 'Camera response timed out. Refresh before retrying.');
    }
    case 403: {
      return t('你没有操作此 ONVIF 设备的权限。', 'You do not have permission to operate this device.');
    }
    default: {
      return t('设备未确认操作。请检查媒体配置是否支持云台，再刷新状态。', 'The device did not confirm the operation. Check PTZ support for this profile and refresh.');
    }
  }
}

async function loadPresets(ctx: NonNullable<ReturnType<typeof context>>, run: number) {
  try {
    const values = await onvifPtz.presets(ctx.id, ctx.input);
    if (run === generation) {
      presets.value = values;
      presetError.value = '';
    }
  } catch {
    if (run === generation) {
      presets.value = undefined;
      presetError.value = t('设备未返回预置点。可刷新重试；有些设备不支持预置点。', 'Presets could not be read. Refresh to retry; some cameras do not support presets.');
    }
  }
}

async function refresh() {
  const ctx = context();
  if (!ctx || busy.value || checking.value) return;
  const run = generation;
  checking.value = true;
  error.value = '';
  result.value = '';
  try {
    const item = await onvifPtz.status(ctx.id, ctx.input);
    if (run !== generation) return;
    available.value = true;
    status.value = item;
    if (item.position) Object.assign(position, item.position);
    await loadPresets(ctx, run);
  } catch (cause) {
    if (run !== generation) return;
    status.value = undefined;
    if ([422, 501].includes(statusCode(cause) ?? 0)) available.value = false;
    error.value = reason(cause);
  } finally {
    if (run === generation) checking.value = false;
  }
}

type Action = 'go' | 'move' | 'remove' | 'set' | 'stop';

async function execute(action: Action, vector?: OnvifPtzVector, preset?: string, label = name.value.trim()) {
  const ctx = context();
  if (!ctx || !available.value || busy.value || checking.value) return;
  const run = generation;
  busy.value = true;
  error.value = '';
  result.value = '';
  try {
    if (action === 'move' && vector) {
      await onvifPtz.move(ctx.id, { ...ctx.input, ...vector, mode: mode.value });
    } else if (action === 'stop') {
      await onvifPtz.stop(ctx.id, ctx.input);
    } else if (action === 'set') {
      await onvifPtz.set(ctx.id, { ...ctx.input, name: label, preset });
      if (run === generation) name.value = '';
    } else if (action === 'go' && preset) {
      await onvifPtz.go(ctx.id, { ...ctx.input, preset });
    } else if (action === 'remove' && preset) {
      await onvifPtz.remove(ctx.id, { ...ctx.input, preset });
    } else {
      return;
    }
    if (run !== generation) return;
    result.value = t('设备已应答。下方位置以设备实测回执为准。', 'The camera acknowledged the command. Position is reported by the camera.');
    if (action === 'set' || action === 'remove') {
      await loadPresets(ctx, run);
    } else {
      try {
        const item = await onvifPtz.status(ctx.id, ctx.input);
        if (run === generation) status.value = item;
      } catch {
        if (run === generation) {
          status.value = undefined;
          error.value = t('设备已收到指令，但未返回最新位置。', 'Command acknowledged, but the latest position could not be read.');
        }
      }
    }
  } catch (cause) {
    if (run !== generation) return;
    status.value = undefined;
    if (action === 'set' || action === 'remove') presets.value = undefined;
    error.value = reason(cause);
  } finally {
    if (run === generation) busy.value = false;
  }
}
</script>

<template>
  <section class="space-y-3 rounded-lg border border-border bg-card p-4 text-card-foreground">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <h3 class="m-0 text-base font-medium">{{ t('云台与预置点', 'PTZ & presets') }}</h3>
      <Button :disabled="!ready || busy" :loading="checking" @click="refresh">
        {{ available ? t('刷新设备状态', 'Refresh device status') : t('检查云台能力', 'Check PTZ support') }}
      </Button>
    </div>
    <p v-if="!ready" class="text-sm text-muted-foreground">
      {{ t('请选择具体的 ONVIF 媒体配置。', 'Select an explicit ONVIF media profile.') }}
    </p>
    <Alert v-if="error" type="warning" show-icon :message="error" />
    <p v-if="result" role="status" class="text-sm text-muted-foreground">{{ result }}</p>
    <template v-if="available">
      <p v-if="status?.position" class="text-sm tabular-nums">
        {{ t('水平', 'Pan') }} {{ status.position.pan.toFixed(2) }} ·
        {{ t('俯仰', 'Tilt') }} {{ status.position.tilt.toFixed(2) }} ·
        {{ t('变倍', 'Zoom') }} {{ status.position.zoom.toFixed(2) }}
      </p>
      <p v-if="status?.panTiltState || status?.zoomState" class="text-sm text-muted-foreground">
        {{ t('设备运动状态', 'Device movement state') }}:
        {{ status.panTiltState || '—' }} / {{ status.zoomState || '—' }}
      </p>
      <div class="flex flex-wrap items-center gap-2">
        <Select
          v-model:value="mode"
          :aria-label="t('移动模式', 'Movement mode')"
          :disabled="busy || checking"
          :options="[
            { label: t('点动（一秒）', 'Jog (one second)'), value: 'continuous' },
            { label: t('相对移动', 'Relative move'), value: 'relative' },
            { label: t('绝对位置', 'Absolute position'), value: 'absolute' },
          ]"
        />
        <Button danger :disabled="!ready || busy || checking" @click="execute('stop')">
          {{ t('停止', 'Stop') }}
        </Button>
      </div>
      <Space v-if="mode === 'absolute'" wrap>
        <InputNumber v-model:value="position.pan" :aria-label="t('目标水平', 'Target pan')" :min="-1" :max="1" :step="0.05" />
        <InputNumber v-model:value="position.tilt" :aria-label="t('目标俯仰', 'Target tilt')" :min="-1" :max="1" :step="0.05" />
        <InputNumber v-model:value="position.zoom" :aria-label="t('目标变倍', 'Target zoom')" :min="0" :max="1" :step="0.05" />
        <Button :disabled="!ready || busy || checking || Object.values(position).some(value => value === null)" @click="execute('move', { ...position })">
          {{ t('移动到此位置', 'Move to position') }}
        </Button>
      </Space>
      <Space v-else wrap>
        <Button
          v-for="[zh, en, pan, tilt, zoom] in [
            ['左', 'Left', -0.2, 0, 0], ['右', 'Right', 0.2, 0, 0],
            ['上', 'Up', 0, 0.2, 0], ['下', 'Down', 0, -0.2, 0],
            ['拉近', 'Zoom in', 0, 0, 0.2], ['拉远', 'Zoom out', 0, 0, -0.2],
          ] as const"
          :key="en"
          :disabled="!ready || busy || checking"
          @click="execute('move', { pan, tilt, zoom })"
        >{{ t(zh, en) }}</Button>
      </Space>
      <Alert v-if="presetError" type="info" :message="presetError" />
      <template v-if="presets">
        <div class="flex flex-wrap items-center gap-2">
          <Input v-model:value="name" :maxlength="64" class="max-w-xs" :placeholder="t('新预置点名称', 'New preset name')" :aria-label="t('新预置点名称', 'New preset name')" />
          <Button :disabled="!ready || busy || checking || !name.trim()" @click="execute('set')">
            {{ t('保存当前位置', 'Save current position') }}
          </Button>
        </div>
        <p v-if="presets.length === 0" class="text-sm text-muted-foreground">{{ t('设备还没有保存预置点。', 'No presets saved on the camera.') }}</p>
        <ul v-else class="m-0 list-none space-y-2 p-0">
          <li v-for="preset in presets" :key="preset.token" class="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2">
            <span class="min-w-0 break-all">{{ preset.name || preset.token }}</span>
            <Space wrap>
              <Button size="small" :disabled="!ready || busy || checking" @click="execute('go', undefined, preset.token)">
                {{ t('调用', 'Recall') }}
              </Button>
              <Popconfirm :title="t('用当前位置覆盖这个预置点？', 'Replace this preset with the current position?')" @confirm="execute('set', undefined, preset.token, preset.name || preset.token)">
                <Button size="small" :disabled="!ready || busy || checking">{{ t('覆盖', 'Overwrite') }}</Button>
              </Popconfirm>
              <Popconfirm :title="t('从设备删除这个预置点？', 'Delete this preset from the camera?')" @confirm="execute('remove', undefined, preset.token)">
                <Button danger size="small" :disabled="!ready || busy || checking">{{ t('删除', 'Delete') }}</Button>
              </Popconfirm>
            </Space>
          </li>
        </ul>
      </template>
    </template>
  </section>
</template>
