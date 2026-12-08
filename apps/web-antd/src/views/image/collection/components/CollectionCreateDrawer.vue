<script lang="ts" setup>
import type CollectionScheduleFields from './CollectionScheduleFields.vue';
import type { CollectionScheduleValue } from './CollectionScheduleFields.vue';

import type { VbenFormSchema } from '#/adapter/form';
import type { ImageApi, ImageCollectionMode } from '#/api/image';

import { computed, onBeforeUnmount, ref, watch } from 'vue';

import { useAccess } from '@vben/access';
import { useVbenDrawer } from '@vben/common-ui';

import { Alert, Button, message, Modal, Select } from 'ant-design-vue';

import { useVbenForm } from '#/adapter/form';
import {
  createImageCollection,
  getImageCollectionConstraints,
  getImageCollectionRegionCameras,
} from '#/api/image';
import { $t } from '#/locales';
import {
  stableFingerprint,
  useIdempotentSubmit,
} from '#/views/image/shared/idempotent-submit';

import {
  COLLECTION_MODES,
  collectionRegionErrorStatus,
  normalizedCollectionFingerprint,
} from '../data';
import { useCameraOptions } from '../use-camera-options';
import CollectionRegionPicker from './CollectionRegionPicker.vue';
import ScheduleFields from './CollectionScheduleFields.vue';

interface DrawerPayload extends Partial<ImageApi.CollectionRegionSelection> {
  channelId?: string;
  deviceId?: string;
}

interface CreateFormValues {
  channelId?: string;
  collectionMode?: ImageCollectionMode;
  deviceId?: string;
  retentionPolicy?: string;
  taskName?: string;
}

const emit = defineEmits<{ success: [] }>();
const { hasAccessByCodes } = useAccess();
const camera = useCameraOptions();
const region = ref<ImageApi.CollectionRegionSelection>();
const selectedCameraKey = ref<string>();
const regionalCameras = ref<ImageApi.CollectionRegionCamera[]>([]);
const regionalBusy = ref(false);
const regionalError = ref<number | 'unknown'>();
let regionalRequest: AbortController | undefined;
let initializationTicket = 0;
const pickerGeneration = ref(0);

function cameraKey(camera: ImageApi.CollectionRegionCamera) {
  return JSON.stringify([camera.deviceId, camera.channelId]);
}

const selectedRegionalCamera = computed(() =>
  regionalCameras.value.find(
    (candidate) => cameraKey(candidate) === selectedCameraKey.value,
  ),
);
const regionalOptions = computed(() =>
  regionalCameras.value.map((candidate) => ({
    label: `${candidate.deviceName || candidate.deviceId} / ${candidate.channelName || candidate.channelId} · ${candidate.regionCode}`,
    value: cameraKey(candidate),
  })),
);

async function loadRegionalCameras(next: ImageApi.CollectionRegionSelection) {
  regionalRequest?.abort();
  const request = new AbortController();
  regionalRequest = request;
  regionalBusy.value = true;
  regionalError.value = undefined;
  try {
    const result = await getImageCollectionRegionCameras(next, request.signal);
    if (regionalRequest !== request) return;
    if (result.regionVersion !== next.regionVersion) {
      regionalError.value = 409;
      return;
    }
    regionalCameras.value = result.items;
  } catch (failure) {
    if (regionalRequest !== request || request.signal.aborted) return;
    regionalError.value = collectionRegionErrorStatus(failure);
  } finally {
    if (regionalRequest === request) regionalBusy.value = false;
  }
}

const constraints = ref<ImageApi.CollectionConstraints>();
const constraintsError = ref(false);
const mode = ref<ImageCollectionMode>('ONCE');
const schedule = ref<CollectionScheduleValue>({});
const scheduleRef = ref<InstanceType<typeof CollectionScheduleFields>>();
const validationError = ref<string>();
const submit = useIdempotentSubmit();
let initializing = false;

function reachedBottom(event: Event) {
  const target = event.target as HTMLElement;
  return target.scrollTop + target.clientHeight >= target.scrollHeight - 24;
}

function formSchema(): VbenFormSchema[] {
  const supportedModes = COLLECTION_MODES.filter((value) =>
    constraints.value?.modes?.includes(value),
  );
  return [
    {
      component: 'Input',
      componentProps: {
        'data-testid': 'image-collection-task-name',
        maxlength: 160,
        showCount: true,
      },
      fieldName: 'taskName',
      label: $t('image.collections.field.name'),
    },
    {
      component: 'RadioGroup',
      componentProps: {
        buttonStyle: 'solid',
        optionType: 'button',
        options: supportedModes.map((value) => ({
          label: $t(`image.collections.mode.${value}`),
          value,
        })),
      },
      fieldName: 'collectionMode',
      label: $t('image.collections.field.mode'),
    },
    ...(!region.value
      ? ([
          {
            component: 'Select',
            componentProps: () => ({
              allowClear: true,
              filterOption: false,
              loading: camera.deviceLoading.value,
              onPopupScroll: (event: Event) =>
                reachedBottom(event) && camera.loadMoreDevices(),
              onSearch: camera.searchDevices,
              options: camera.devices.value,
              placeholder: $t('image.collections.camera.devicePlaceholder'),
              showSearch: true,
            }),
            fieldName: 'deviceId',
            label: $t('image.collections.field.deviceId'),
          },
          {
            component: 'Select',
            componentProps: ({ rootValues }) => ({
              allowClear: true,
              filterOption: false,
              loading: camera.channelLoading.value,
              onPopupScroll: (event: Event) =>
                reachedBottom(event) && camera.loadMoreChannels(),
              onSearch: (keyword: string) => {
                const deviceId = rootValues?.deviceId;
                if (typeof deviceId === 'string' && deviceId)
                  camera.searchChannels(deviceId, keyword);
              },
              options: camera.channels.value,
              placeholder: $t('image.collections.camera.channelPlaceholder'),
              showSearch: true,
            }),
            dependencies: {
              disabled: (values) => !values.deviceId,
              triggerFields: ['deviceId'],
            },
            fieldName: 'channelId',
            label: $t('image.collections.field.channelId'),
          },
        ] as VbenFormSchema[])
      : []),
    ...(constraints.value?.retentionPolicies?.length
      ? [
          {
            component: 'Select' as const,
            componentProps: {
              options: constraints.value.retentionPolicies.map((value) => ({
                label: value,
                value,
              })),
            },
            fieldName: 'retentionPolicy',
            label: $t('image.collections.field.retentionPolicy'),
          },
        ]
      : []),
  ];
}

const [Form, formApi] = useVbenForm({
  commonConfig: { colon: true },
  handleValuesChange(values, fieldsChanged) {
    mode.value = (values.collectionMode as ImageCollectionMode) ?? 'ONCE';
    if (!initializing && !region.value && fieldsChanged.includes('deviceId')) {
      void formApi.setFieldValue('channelId', undefined);
      camera.clearChannels();
      if (values.deviceId) {
        void camera.queryChannels(values.deviceId as string);
      }
    }
    if (!initializing) void markContentChanged(values as CreateFormValues);
  },
  schema: formSchema(),
  showDefaultActions: false,
  wrapperClass: 'grid-cols-1 md:grid-cols-2 gap-x-4',
});

async function buildRequest(values?: CreateFormValues) {
  const formValues = values ?? (await formApi.getValues<CreateFormValues>());
  return {
    channelId: region.value
      ? (selectedRegionalCamera.value?.channelId ?? '')
      : (formValues.channelId?.trim() ?? ''),
    collectionMode: formValues.collectionMode ?? mode.value,
    deviceId: region.value
      ? (selectedRegionalCamera.value?.deviceId ?? '')
      : (formValues.deviceId?.trim() ?? ''),
    ...region.value,
    retentionPolicy: formValues.retentionPolicy,
    ...scheduleRef.value?.toRequestFields(),
    taskName: formValues.taskName?.trim() ?? '',
  } as ImageApi.CollectionCreateReq;
}

async function markContentChanged(values?: CreateFormValues) {
  const request = await buildRequest(values);
  submit.contentChanged(
    stableFingerprint(normalizedCollectionFingerprint(request)),
  );
}

watch(schedule, () => void markContentChanged(), { deep: true });
watch(selectedCameraKey, () => void markContentChanged());

function updateRegion(value?: ImageApi.CollectionRegionSelection) {
  regionalRequest?.abort();
  regionalRequest = undefined;
  regionalBusy.value = false;
  regionalError.value = undefined;
  regionalCameras.value = [];
  selectedCameraKey.value = undefined;
  validationError.value = undefined;
  region.value = value;
  camera.clearChannels();
  formApi.setState({ schema: formSchema() });
  void formApi.setValues({ channelId: undefined, deviceId: undefined });
  if (value) void loadRegionalCameras(value);
  else void camera.queryDevices();
  void markContentChanged();
}

onBeforeUnmount(() => regionalRequest?.abort());

function reset() {
  initializationTicket++;
  pickerGeneration.value++;
  regionalRequest?.abort();
  regionalRequest = undefined;
  region.value = undefined;
  regionalBusy.value = false;
  regionalError.value = undefined;
  regionalCameras.value = [];
  selectedCameraKey.value = undefined;
  constraints.value = undefined;
  constraintsError.value = false;
  validationError.value = undefined;
  schedule.value = {};
  mode.value = 'ONCE';
  submit.reset();
  camera.clearChannels();
  void formApi.resetForm();
}

async function initialize(payload: DrawerPayload) {
  reset();
  const ticket = initializationTicket;
  initializing = true;
  if (payload.regionCode && payload.regionVersion) {
    region.value = {
      regionCode: payload.regionCode,
      regionVersion: payload.regionVersion,
    };
  }
  try {
    const loadedConstraints = await getImageCollectionConstraints();
    if (ticket !== initializationTicket) return;
    constraints.value = loadedConstraints;
    formApi.setState({ schema: formSchema() });
    const supported = COLLECTION_MODES.filter((value) =>
      constraints.value?.modes?.includes(value),
    );
    mode.value = supported.includes('ONCE') ? 'ONCE' : (supported[0] ?? 'ONCE');
    if (region.value) void loadRegionalCameras(region.value);
    else {
      await Promise.all([
        camera.queryDevices(),
        payload.deviceId ? camera.resolveDevice(payload.deviceId) : undefined,
      ]);
    }
    if (ticket !== initializationTicket) return;
    await formApi.setValues({
      collectionMode: mode.value,
      deviceId: region.value ? undefined : payload.deviceId,
      retentionPolicy: constraints.value.retentionPolicies?.[0],
      taskName: '',
    });
    if (!region.value && payload.deviceId) {
      await camera.queryChannels(payload.deviceId);
      if (payload.channelId) {
        await camera.resolveChannel(payload.deviceId, payload.channelId);
        await formApi.setFieldValue('channelId', payload.channelId);
      }
    }
  } catch {
    if (ticket === initializationTicket) constraintsError.value = true;
  } finally {
    if (ticket === initializationTicket) initializing = false;
  }
}

function confirmUnknownClose() {
  return new Promise<boolean>((resolve) => {
    Modal.confirm({
      content: $t('image.collections.create.unknownClose'),
      onCancel: () => resolve(false),
      onOk: () => resolve(true),
      title: $t('image.collections.create.unknownTitle'),
    });
  });
}

const [Drawer, drawerApi] = useVbenDrawer<DrawerPayload>({
  confirmText: $t('image.collections.action.create'),
  async onBeforeClose() {
    return submit.isUnknownResult.value ? confirmUnknownClose() : true;
  },
  onConfirm: submitCollection,
  onOpenChange(isOpen) {
    if (!isOpen) {
      reset();
      return;
    }
    void initialize(drawerApi.getData() ?? {});
  },
});

async function submitCollection() {
  if (!hasAccessByCodes(['Image:Collection:Create'])) {
    message.error($t('image.common.permissionDenied'));
    return;
  }
  const request = await buildRequest();
  const modeSupported = constraints.value?.modes?.includes(
    request.collectionMode,
  );
  const selectedChannel = camera.channels.value.find(
    (option) => option.value === request.channelId,
  );
  const selectedDevice = camera.devices.value.find(
    (option) => option.value === request.deviceId,
  );
  if (
    !request.taskName ||
    !request.deviceId ||
    !request.channelId ||
    !modeSupported ||
    (region.value
      ? !selectedRegionalCamera.value ||
        regionalBusy.value ||
        !!regionalError.value
      : selectedDevice?.missing ||
        selectedChannel?.disabled ||
        selectedChannel?.missing) ||
    !scheduleRef.value?.validate()
  ) {
    validationError.value = $t('image.collections.error.invalid');
    return;
  }
  validationError.value = undefined;
  const fingerprint = stableFingerprint(
    normalizedCollectionFingerprint(request),
  );
  const idempotencyKey = submit.begin(fingerprint);
  drawerApi.lock();
  try {
    await createImageCollection(request, idempotencyKey);
    submit.succeed();
    message.success($t('image.collections.create.success'));
    await drawerApi.close();
    emit('success');
  } catch (error) {
    submit.fail(error);
  } finally {
    drawerApi.unlock();
  }
}

watch(
  () => submit.isUnknownResult.value,
  (unknown) => {
    drawerApi.setState({
      confirmText: unknown
        ? $t('image.collections.action.retryCreate')
        : $t('image.collections.action.create'),
    });
  },
);

const cameraError = computed(
  () => camera.deviceError.value || camera.channelError.value,
);
</script>

<template>
  <Drawer
    class="w-full max-w-[640px]"
    :title="$t('image.collections.action.create')"
  >
    <div class="collection-create">
      <Alert
        v-if="constraintsError"
        type="error"
        show-icon
        :message="$t('image.collections.create.constraintsError')"
      >
        <template #action>
          <a @click="initialize(drawerApi.getData() ?? {})">{{
            $t('common.retry')
          }}</a>
        </template>
      </Alert>
      <CollectionRegionPicker
        v-if="constraints"
        :key="pickerGeneration"
        :model-value="region"
        @update:model-value="updateRegion"
      />
      <Form />
      <div v-if="region" class="grid gap-2">
        <label for="region-camera">区域内可用通道</label>
        <Select
          id="region-camera"
          data-testid="image-collection-region-camera"
          v-model:value="selectedCameraKey"
          :options="regionalOptions"
          :loading="regionalBusy"
          :disabled="!!regionalError"
          option-filter-prop="label"
          placeholder="选择本区域内的设备及通道"
          show-search
        />
        <Alert
          v-if="regionalError"
          show-icon
          type="warning"
          :message="
            regionalError === 403
              ? '无权查看该区域的采集通道。'
              : regionalError === 409
                ? '行政区划版本已更新，请重新选择区域。'
                : '无法读取该区域的通道。'
          "
        >
          <template
            v-if="regionalError !== 403 && regionalError !== 409"
            #action
          >
            <Button size="small" @click="loadRegionalCameras(region)"
              >重试</Button
            >
          </template>
        </Alert>
        <small
          v-else-if="!regionalBusy && regionalOptions.length === 0"
          role="status"
        >
          该区域没有在线且已绑定行政编码的采集通道。
        </small>
      </div>
      <Alert
        v-if="!region && cameraError"
        type="warning"
        show-icon
        :message="$t('image.collections.camera.loadError')"
      />
      <ScheduleFields
        ref="scheduleRef"
        v-model="schedule"
        :constraints="constraints"
        :mode="mode"
      />
      <Alert
        v-if="validationError"
        type="error"
        show-icon
        :message="validationError"
      />
      <Alert
        v-if="submit.errorMeta.value"
        :type="submit.isUnknownResult.value ? 'warning' : 'error'"
        show-icon
        :message="
          submit.isUnknownResult.value
            ? $t('image.collections.error.unknown')
            : submit.errorMeta.value.message
        "
      />
    </div>
  </Drawer>
</template>

<style scoped>
.collection-create {
  display: grid;
  gap: 16px;
}
</style>
