<script lang="ts" setup>
import type {
  OnvifCamera,
  OnvifInformation,
  OnvifPreview,
} from '#/api/media/onvif';

import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue';
import { useAccess } from '@vben/access';
import { useAppConfig } from '@vben/hooks';
import { useAccessStore } from '@vben/stores';
import {
  Alert,
  Button,
  Descriptions,
  Drawer,
  Empty,
  Input,
  Select,
  Space,
} from 'ant-design-vue';
import { buildMediaPreviewUrls } from '#/api/media/media-preview';
import {
  inspectOnvif,
  previewOnvif,
  resolveOnvif,
  stopOnvif,
} from '#/api/media/onvif';
import SampleDeviceTimeline from '#/components/SampleDeviceTimeline.vue';
import { readSampleHistory } from '#/components/sample-device-history';
import { $t } from '#/locales';
import MediaPlayer from '../media-player/index.vue';

import OnvifPresence from './onvif-presence.vue';
import OnvifPtz from './onvif-ptz.vue';
import OnvifEventPanel from './OnvifEventPanel.vue';
import OnvifPerson from './onvif-person.vue';
import OnvifCloudRecording from './cloud-recording-panel.vue';
import DeviceRecordingPanel from './device-recording-panel.vue';

const props = defineProps<{
  camera: null | OnvifCamera;
  open: boolean;
  state: { enabled: boolean; nativeUri?: boolean };
  nodeOptions: { id: string; name: string }[];
}>();
defineEmits<{ 'update:open': [value: boolean] }>();
const { hasAccessByCodes } = useAccess();
const canOperate = computed(() => hasAccessByCodes(['Media:Onvif:Operate']));
const tr = (key: string) => $t(`media.onvif.${key}`);
const selected = computed(() => props.camera);
const startupHistory = computed(() => readSampleHistory(selected.value?.startupHistory));
const auth = reactive({ password: '', username: '' });
const profile = ref<string>();
const details = ref<null | OnvifInformation>(null);
const streamUri = ref<null | { address: string; parametersHidden: boolean }>(
  null,
);
const preview = ref<null | (OnvifPreview & { cameraId: string })>(null);
const action = ref('');
const format = ref('httpFlv');
const timer = ref<ReturnType<typeof setTimeout>>();
const operationError = ref('');
let operationId = 0;
let previewGeneration = 0;
let previewRequest: { cameraId: string; profile: string; credentials: typeof auth } | undefined;

const access = useAccessStore();
const { apiURL } = useAppConfig(import.meta.env, import.meta.env.PROD);
const previewUrls = computed(() =>
  preview.value
    ? buildMediaPreviewUrls(apiURL || '', preview.value)
    : undefined,
);
const previewHeaders = computed(() =>
  access.accessToken
    ? { Authorization: `Bearer ${access.accessToken}` }
    : undefined,
);
const nativeProfile = '@zlm-default';
const profileOptions = computed(() => [
  ...(details.value && props.state.nativeUri
    ? [{ label: tr('nativeProfile'), value: nativeProfile }]
    : []),
  ...(details.value?.profiles || []).map((p) => ({
    label: [
      p.name || p.token,
      p.codec,
      p.width && p.height ? `${p.width}×${p.height}` : '',
      p.fps ? `${p.fps} fps` : '',
    ]
      .filter(Boolean)
      .join(' · '),
    value: p.token,
  })),
]);
async function detachPreview() {
  previewGeneration++;
  previewRequest = undefined;
  const instance = preview.value;
  preview.value = null;
  if (timer.value) clearTimeout(timer.value);
  timer.value = undefined;
  if (instance) {
    try {
      await stopOnvif(instance.cameraId, instance.stream);
    } catch {
      /* The server-side lease expires even if this request fails. */
    }
  }
}

function installPreview(cameraId: string, result: OnvifPreview) {
  preview.value = { ...result, cameraId };
  if (timer.value) clearTimeout(timer.value);
  timer.value = setTimeout(
    () => {
      operationError.value = tr('expired');
      void detachPreview();
    },
    Math.max(0, result.expiresAt - Date.now()),
  );
}

async function recoverPreview() {
  const instance = preview.value;
  const target = previewRequest;
  if (!instance || !target || !props.open || target.cameraId !== selected.value?.id || !canOperate.value) {
    throw { code: 403 };
  }
  const run = previewGeneration;
  // The existing stop endpoint validates owner and releases the old lease.
  // It is safe to retry once the node is back; never allocate a second lease
  // while ownership of the previous one is uncertain.
  await stopOnvif(instance.cameraId, instance.stream);
  if (run !== previewGeneration) return;
  const result = await previewOnvif(target.cameraId, target.profile, target.credentials);
  if (run !== previewGeneration) {
    void stopOnvif(target.cameraId, result.stream).catch(() => {});
    return;
  }
  installPreview(target.cameraId, result);
}

async function clearDetails() {
  operationId++;
  action.value = '';
  operationError.value = '';
  const pending = detachPreview();
  details.value = null;
  streamUri.value = null;
  profile.value = undefined;
  auth.password = '';
  auth.username = '';
  await pending;
}

async function request(kind: 'inspect' | 'preview' | 'resolve') {
  const id = selected.value?.id;
  if (!id || action.value || selected.value?.startupExample === true) return;
  const run = ++operationId;
  const token = profile.value === nativeProfile ? '' : profile.value;
  const credentials = { ...auth };
  action.value = kind;
  operationError.value = '';
  try {
    if (kind === 'inspect') {
      await detachPreview();
      const result = await inspectOnvif(id, credentials);
      if (run !== operationId) return;
      details.value = result;
      profile.value =
        result.profiles[0]?.token ??
        (props.state.nativeUri ? nativeProfile : undefined);
      streamUri.value = null;
    } else if (token !== undefined && kind === 'resolve') {
      const result = await resolveOnvif(id, token, credentials);
      if (run === operationId) streamUri.value = result;
    } else if (token !== undefined) {
      await detachPreview();
      const result = await previewOnvif(id, token, credentials);
      if (run !== operationId) {
        void stopOnvif(id, result.stream).catch(() => {});
        return;
      }
      previewRequest = { cameraId: id, profile: token, credentials };
      installPreview(id, result);
    }
  } catch {
    if (run === operationId) operationError.value = tr(`${kind}Error`);
  } finally {
    if (run === operationId) action.value = '';
  }
}

watch(profile, () => {
  if (action.value === 'preview') { operationId++; action.value = ''; }
  streamUri.value = null;
  void detachPreview();
});

watch(() => selected.value?.id, () => { void clearDetails(); });
onBeforeUnmount(() => {
  void clearDetails();
});
</script>
<template>
  <Drawer
    :open="open"
    @update:open="$emit('update:open', $event)"
    width="min(760px, 100vw)"
    :title="selected?.name || tr('details')"
    @close="clearDetails"
  >
    <div v-if="selected" class="flex flex-col gap-4 [overflow-wrap:anywhere]">
      <Descriptions size="small" :column="1" bordered>
        <Descriptions.Item :label="tr('address')">{{
          selected.address
        }}</Descriptions.Item>
        <Descriptions.Item :label="tr('node')">{{
          nodeOptions.find((n) => n.id === selected?.node)?.name ||
          selected.node
        }}</Descriptions.Item>
        <Descriptions.Item v-if="selected.startupExample === true && selected.status === 'offline'" :label="$t('device.field.status')">
          {{ $t('device.status.offline') }}
        </Descriptions.Item>
      </Descriptions>
      <SampleDeviceTimeline v-if="selected.startupExample === true" startup :history="startupHistory" />
      <OnvifPresence
        v-if="open && selected.startupExample !== true"
        :camera-id="selected.id"
        :credentials="auth"
        :can-operate="canOperate"
      />
      <Alert
        v-if="selected.startupExample !== true && !canOperate"
        show-icon
        type="info"
        :message="tr('readOnly')"
      />
      <template v-else-if="selected.startupExample !== true">
        <Alert show-icon type="info" :message="tr('credentialHint')" />
        <Space wrap>
          <Input
            v-model:value="auth.username"
            autocomplete="off"
            :aria-label="tr('username')"
            :placeholder="tr('username')"
            :disabled="!!action"
          />
          <Input.Password
            v-model:value="auth.password"
            autocomplete="new-password"
            :aria-label="tr('password')"
            :placeholder="tr('password')"
            :disabled="!!action"
          />
          <Button
            :loading="action === 'inspect'"
            :disabled="!!action || !state.enabled"
            type="primary"
            @click="request('inspect')"
            >{{ tr('inspect') }}</Button
          >
        </Space>
        <Alert
          v-if="operationError"
          show-icon
          type="warning"
          :message="operationError"
        />
        <template v-if="details">
          <Descriptions size="small" :column="{ xs: 1, sm: 2 }" bordered>
            <Descriptions.Item :label="tr('manufacturer')">{{
              details.manufacturer || '–'
            }}</Descriptions.Item>
            <Descriptions.Item :label="tr('model')">{{
              details.model || '–'
            }}</Descriptions.Item>
            <Descriptions.Item :label="tr('firmware')">{{
              details.firmware || '–'
            }}</Descriptions.Item>
            <Descriptions.Item :label="tr('serial')">{{
              details.serial || '–'
            }}</Descriptions.Item>
          </Descriptions>
          <div class="flex flex-wrap items-center gap-2">
            <Select
              v-model:value="profile"
              :options="profileOptions"
              :disabled="!!action"
              :placeholder="tr('profile')"
              class="min-w-64"
            />
            <Button
              :disabled="!profile || !!action"
              :loading="action === 'resolve'"
              @click="request('resolve')"
              >{{ tr('resolve') }}</Button
            >
            <Button
              type="primary"
              :disabled="!profile || !!action"
              :loading="action === 'preview'"
              @click="request('preview')"
              >{{ tr('preview') }}</Button
            >
          </div>
          <Empty
            v-if="!profileOptions.length"
            :description="tr('noProfiles')"
          />
          <div v-if="streamUri" class="rounded-md border p-3">
            <code class="break-all">{{ streamUri.address }}</code>
            <p
              v-if="streamUri.parametersHidden"
              class="text-muted-foreground mt-1 text-xs"
            >
              {{ tr('hiddenParams') }}
            </p>
          </div>
        </template>
        <template v-if="preview && previewUrls">
          <Space>
            <Select
              v-model:value="format"
              :options="[
                { label: 'HTTP-FLV', value: 'httpFlv' },
                { label: 'WebRTC', value: 'webrtc' },
              ]"
            />
            <Button @click="detachPreview">{{ tr('stop') }}</Button>
          </Space>
          <MediaPlayer
            :recover-preview="recoverPreview"
            :preview-headers="previewHeaders"
            :preview-urls="previewUrls"
            :current-format="format"
            autoplay
          />
        </template>
        <OnvifPtz
          v-if="open && canOperate && details"
          :key="'ptz-' + selected.id"
          :camera-id="selected.id"
          :credentials="auth"
          :profile="profile"
          :disabled="!!action"
        />
        <OnvifEventPanel
          v-if="open"
          :key="'event-' + selected.id"
          :device-id="selected.id"
          :can-operate="canOperate"
          :credentials="auth"
        />
        <OnvifCloudRecording
          v-if="open && details"
          :key="'cloud-' + selected.id"
          :device-id="selected.id"
          :profile="profile === nativeProfile ? undefined : profile"
          :credentials="auth"
          :can-operate="canOperate"
        />
        <DeviceRecordingPanel
          v-if="open && details"
          :key="'device-recording-' + selected.id"
          :active="open"
          :camera-id="selected.id"
          :can-operate="canOperate"
          :credentials="auth"
        />
        <OnvifPerson
          v-if="open && canOperate"
          :key="'person-' + selected.id"
          :camera-id="selected.id"
        />
      </template>
    </div>
  </Drawer>
</template>
