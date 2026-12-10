<script lang="ts" setup>
import type CollectionScheduleFields from './CollectionScheduleFields.vue';
import type { CollectionScheduleValue } from './CollectionScheduleFields.vue';

import type { VbenFormSchema } from '#/adapter/form';
import type { ImageApi, ImageCollectionMode } from '#/api/image';

import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';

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
const validationStatus = ref<HTMLElement>();
const regionalCameraField = ref<{ focus: () => void }>();
const submitting = ref(false);
const submit = useIdempotentSubmit();
let completed = false;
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
      children: [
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
      ],
      collapsible: false,
      name: 'collection-task',
      title: $t('image.collections.create.taskSection'),
      type: 'group',
    },
    ...(!region.value
      ? ([
          {
            children: [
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
                  placeholder: $t(
                    'image.collections.camera.channelPlaceholder',
                  ),
                  showSearch: true,
                }),
                dependencies: {
                  disabled: (values) => !values.deviceId,
                  triggerFields: ['deviceId'],
                },
                fieldName: 'channelId',
                label: $t('image.collections.field.channelId'),
              },
            ],
            collapsible: false,
            name: 'collection-device',
            title: $t('image.collections.create.deviceSection'),
            type: 'group',
          },
        ] satisfies VbenFormSchema[])
      : []),
    ...(constraints.value?.retentionPolicies?.length
      ? ([
          {
            children: [
              {
                component: 'Select',
                componentProps: {
                  options: constraints.value.retentionPolicies.map((value) => ({
                    label: value,
                    value,
                  })),
                },
                fieldName: 'retentionPolicy',
                label: $t('image.collections.field.retentionPolicy'),
              },
            ],
            collapsible: false,
            name: 'collection-retention',
            title: $t('image.collections.create.retentionSection'),
            type: 'group',
          },
        ] satisfies VbenFormSchema[])
      : []),
  ];
}

const [Form, formApi] = useVbenForm({
  commonConfig: {
    colon: false,
    formItemClass: 'col-span-2 min-w-0 md:col-span-1',
  },
  layout: 'vertical',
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
  wrapperClass: 'grid-cols-2 gap-x-4 gap-y-3',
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
  closeIconPlacement: 'right',
  closeOnPressEscape: true,
  confirmText: $t('image.collections.action.create'),
  openAutoFocus: false,
  async onBeforeClose() {
    if (submitting.value && !completed) return false;
    return submit.isUnknownResult.value ? confirmUnknownClose() : true;
  },
  onConfirm: submitCollection,
  onOpened() {
    focusField('taskName');
  },
  onOpenChange(isOpen) {
    if (!isOpen) {
      reset();
      return;
    }
    void initialize(drawerApi.getData() ?? {});
  },
});

function focusField(name: keyof CreateFormValues) {
  const field = formApi.getFieldComponentRef<{ focus?: () => void }>(name);
  if (!field?.focus) return false;
  field.focus();
  return true;
}

function focusInvalidRequest(request: ImageApi.CollectionCreateReq) {
  if (!request.taskName && focusField('taskName')) return;
  if (!request.deviceId || !request.channelId) {
    if (
      !region.value &&
      focusField(request.deviceId ? 'channelId' : 'deviceId')
    )
      return;
    if (
      !regionalBusy.value &&
      !regionalError.value &&
      regionalCameraField.value
    ) {
      regionalCameraField.value.focus();
      return;
    }
  }
  validationStatus.value?.focus();
}

async function submitCollection() {
  if (!hasAccessByCodes(['Image:Collection:Create'])) {
    message.error($t('image.common.permissionDenied'));
    return;
  }
  if (submitting.value) return;
  submitting.value = true;
  completed = false;
  drawerApi.lock();
  let invalidRequest: ImageApi.CollectionCreateReq | undefined;
  try {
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
      invalidRequest = request;
      return;
    }
    validationError.value = undefined;
    const fingerprint = stableFingerprint(
      normalizedCollectionFingerprint(request),
    );
    const idempotencyKey = submit.begin(fingerprint);
    try {
      await createImageCollection(request, idempotencyKey);
      submit.succeed();
      completed = true;
      message.success($t('image.collections.create.success'));
      await drawerApi.close();
      emit('success');
    } catch (error) {
      submit.fail(error);
    }
  } finally {
    completed = false;
    submitting.value = false;
    drawerApi.unlock();
    if (invalidRequest) {
      await nextTick();
      focusInvalidRequest(invalidRequest);
    }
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
    :cancel-text="$t('common.cancel')"
    :close-on-click-modal="!submitting"
    :close-on-press-escape="!submitting"
    :description="$t('image.collections.create.description')"
    :title="$t('image.collections.action.create')"
    header-class="collection-create-drawer-header"
  >
    <div class="collection-create mx-1 my-3 sm:mx-3" :inert="submitting">
      <Alert
        v-if="constraintsError"
        type="error"
        show-icon
        :message="$t('image.collections.create.constraintsError')"
      >
        <template #action>
          <Button size="small" @click="initialize(drawerApi.getData() ?? {})">
            {{ $t('common.retry') }}
          </Button>
        </template>
      </Alert>
      <section
        v-if="constraints"
        class="collection-create-section"
        aria-labelledby="collection-create-region"
      >
        <h3 id="collection-create-region">
          {{ $t('image.collections.create.rangeSection') }}
        </h3>
        <p class="collection-create-hint">
          {{ $t('image.collections.create.rangeHint') }}
        </p>
        <CollectionRegionPicker
          :key="pickerGeneration"
          :model-value="region"
          @update:model-value="updateRegion"
        />
        <div v-if="region" class="grid gap-2">
          <label for="region-camera">{{
            $t('image.collections.create.regionCameraLabel')
          }}</label>
          <Select
            id="region-camera"
            ref="regionalCameraField"
            v-model:value="selectedCameraKey"
            data-testid="image-collection-region-camera"
            :options="regionalOptions"
            :loading="regionalBusy"
            :disabled="!!regionalError"
            option-filter-prop="label"
            :placeholder="
              $t('image.collections.create.regionCameraPlaceholder')
            "
            show-search
          />
          <Alert
            v-if="regionalError"
            show-icon
            type="warning"
            :message="
              $t(
                regionalError === 403
                  ? 'image.collections.create.regionForbidden'
                  : regionalError === 409
                    ? 'image.collections.create.regionChanged'
                    : 'image.collections.create.regionLoadError',
              )
            "
          >
            <template
              v-if="regionalError !== 403 && regionalError !== 409"
              #action
            >
              <Button size="small" @click="loadRegionalCameras(region)">
                {{ $t('common.retry') }}
              </Button>
            </template>
          </Alert>
          <small
            v-else-if="!regionalBusy && regionalOptions.length === 0"
            class="collection-create-hint"
            role="status"
          >
            {{ $t('image.collections.create.regionNoCameras') }}
          </small>
        </div>
      </section>
      <Form autocomplete="off" />
      <Alert
        v-if="!region && cameraError"
        type="warning"
        show-icon
        :message="$t('image.collections.camera.loadError')"
      />
      <section
        v-show="mode === 'SCHEDULED'"
        class="collection-create-section"
        aria-labelledby="collection-create-schedule"
      >
        <h3 v-if="mode === 'SCHEDULED'" id="collection-create-schedule">
          {{ $t('image.collections.create.scheduleSection') }}
        </h3>
        <ScheduleFields
          ref="scheduleRef"
          v-model="schedule"
          :constraints="constraints"
          :mode="mode"
        />
      </section>
      <div v-if="validationError" ref="validationStatus" tabindex="-1">
        <Alert type="error" show-icon :message="validationError" />
      </div>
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
:global(.collection-create-drawer-header[data-slot='sheet-header']) {
  align-items: flex-start;
  column-gap: 0.75rem;
}

:global(.collection-create-drawer-header > div:first-child) {
  align-items: flex-start;
  flex: 1 1 0;
  flex-direction: column;
  gap: 0.375rem;
  min-width: 0;
}

:global(.collection-create-drawer-header [data-slot='sheet-title']) {
  font-size: 1.125rem;
  line-height: 1.4;
}

:global(.collection-create-drawer-header [data-slot='sheet-description']) {
  margin: 0;
  line-height: 1.5;
}

.collection-create {
  display: grid;
  gap: 0.75rem;
}

.collection-create-section,
.collection-create :deep(.form-group) {
  min-width: 0;
  padding: 0.75rem 0.875rem;
  border: 1px solid hsl(var(--border));
  border-radius: var(--radius);
}

.collection-create-section {
  display: grid;
  gap: 0.5rem;
}

.collection-create-section h3 {
  margin: 0;
  font-size: 0.875rem;
  font-weight: 600;
}

.collection-create-hint {
  margin: 0;
  color: hsl(var(--muted-foreground));
  font-size: 0.75rem;
}

@media (prefers-reduced-motion: reduce) {
  .collection-create :deep(.form-group [data-state]),
  .collection-create :deep(.form-group-trigger svg) {
    animation: none;
    transition: none;
  }
}
</style>
