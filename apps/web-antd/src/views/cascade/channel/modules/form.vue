<script lang="ts" setup>
import type { CascadeChannelApi } from '#/api/cascade/channel';
import type { CascadePlatformApi } from '#/api/cascade/platform';
import type { DeviceApi } from '#/api/device';

import { computed, ref } from 'vue';

import { useVbenDrawer } from '@vben/common-ui';

import { Alert, Button, Input, message, Select } from 'ant-design-vue';

import {
  createCascadeChannel,
  getCascadeChannelPage,
  updateCascadeChannel,
} from '#/api/cascade/channel';
import { getCascadePlatformPage } from '#/api/cascade/platform';
import { getDeviceChannelPage, getDevicePage } from '#/api/device';
import { $t } from '#/locales';

import {
  channelMapping,
  isPublishedChannelId,
  mappingExists,
  matchingChannels,
} from '../source-picker';
import { useMappingPicker } from '../use-mapping-picker';

const emit = defineEmits<{ success: [] }>();

type MappingField = 'channel' | 'device' | 'platform';
type PlatformRow = CascadePlatformApi.CascadePlatformVO & {
  name?: string;
  startupExample?: boolean;
};
type Focusable = { focus: () => void };

const limit = 40;
const record = ref<CascadeChannelApi.CascadeChannelVO>();
const chosenDevice = ref<DeviceApi.DeviceVO>();
const chosenChannel = ref<DeviceApi.DeviceChannelVO>();
const chosenPlatform = ref<PlatformRow>();
const editName = ref('');
const invalid = ref<MappingField>();
const submitError = ref('');
const deviceControl = ref<Focusable>();
const channelControl = ref<Focusable>();
const platformControl = ref<Focusable>();
const nameControl = ref<Focusable>();
const saving = ref(false);

const editing = computed(() => record.value?.id !== undefined);
const mapText = (key: string) => $t(`cascade.channel.form.${key}`);
const idOf = (item: PlatformRow) => item.platformId ?? '';

const devices = useMappingPicker(
  async (page, term, signal) => {
    const query = isPublishedChannelId(term)
      ? { deviceId: term }
      : term
        ? { name: term }
        : {};
    const results = await Promise.all(
      [1, 2].map((type) =>
        getDevicePage({ page, size: limit }, { type, ...query }, signal),
      ),
    );
    return {
      items: results.flatMap((result) => result.items ?? []),
      hasMore: results.some((result) => result.total > page * limit),
    };
  },
  (item) => item.deviceId,
);

const channels = useMappingPicker(
  async (page, term, signal) => {
    const deviceId = chosenDevice.value?.deviceId;
    if (!deviceId) return { items: [], hasMore: false };
    const query = isPublishedChannelId(term)
      ? { channelId: term }
      : term
        ? { name: term }
        : {};
    const result = await getDeviceChannelPage(
      { page, size: limit },
      { deviceId, ...query },
      signal,
    );
    return {
      items: matchingChannels(result.items ?? [], deviceId),
      hasMore: result.total > page * limit,
    };
  },
  (item) => item.channelId,
);

const platforms = useMappingPicker<PlatformRow>(async (page) => {
  const result = await getCascadePlatformPage({ page, size: limit });
  return {
    items: (result.items ?? []).filter((item) => item.platformId),
    hasMore: result.total > page * limit,
  };
}, idOf);

function options<T>(
  items: T[],
  selected: T | undefined,
  key: (item: T) => string,
  label: (item: T) => string,
) {
  const rows =
    selected && !items.some((entry) => key(entry) === key(selected))
      ? [selected, ...items]
      : items;
  return rows.map((item) => ({ value: key(item), label: label(item) }));
}

function withName(name: string | undefined, id: string) {
  return name?.trim() ? `${name.trim()} · ${id}` : id;
}

const deviceOptions = computed(() =>
  options(
    devices.items.value,
    chosenDevice.value,
    (x) => x.deviceId,
    (x) =>
      [withName(x.name, x.deviceId), x.statusName].filter(Boolean).join(' · '),
  ),
);
const channelOptions = computed(() =>
  options(
    channels.items.value,
    chosenChannel.value,
    (x) => x.channelId,
    (x) =>
      isPublishedChannelId(x.channelId)
        ? [withName(x.name, x.channelId), x.statusName]
            .filter(Boolean)
            .join(' · ')
        : `${withName(x.name, x.channelId)} · ${mapText('invalidChannel')}`,
  ),
);
const platformOptions = computed(() =>
  options(platforms.items.value, chosenPlatform.value, idOf, (item) =>
    [
      withName(item.name, idOf(item)),
      item.enabled === 0 ? mapText('platformDisabled') : '',
    ]
      .filter(Boolean)
      .join(' · '),
  ),
);

function changeDevice(value: unknown) {
  clearIssue();
  if (chosenDevice.value?.deviceId === value) return;
  chosenDevice.value = devices.items.value.find(
    (item) => item.deviceId === value,
  );
  chosenChannel.value = undefined;
  channels.clear();
  if (chosenDevice.value) channels.restart();
}
function changeChannel(value: unknown) {
  clearIssue();
  if (chosenChannel.value?.channelId === value) return;
  chosenChannel.value = channels.items.value.find(
    (item) => item.channelId === value,
  );
}
function changePlatform(value: unknown) {
  clearIssue();
  if (chosenPlatform.value?.platformId === value) return;
  chosenPlatform.value = platforms.items.value.find(
    (item) => idOf(item) === value,
  );
}
function clearIssue() {
  invalid.value = undefined;
  submitError.value = '';
}

const [Drawer, drawerApi] = useVbenDrawer<CascadeChannelApi.CascadeChannelVO>({
  onConfirm: onSubmit,
  onOpened() {
    if (editing.value) nameControl.value?.focus();
    else deviceControl.value?.focus();
  },
  onOpenChange(open: boolean) {
    devices.clear();
    channels.clear();
    platforms.clear();
    if (!open) return;
    record.value = drawerApi.getData();
    chosenDevice.value = undefined;
    chosenChannel.value = undefined;
    chosenPlatform.value = undefined;
    editName.value = record.value?.cascadeName ?? '';
    clearIssue();
    if (!editing.value) {
      devices.restart();
      platforms.restart();
    }
  },
});

function failAt(field: MappingField, reason: string) {
  invalid.value = field;
  submitError.value = reason;
  ({
    device: deviceControl,
    channel: channelControl,
    platform: platformControl,
  })[field].value?.focus();
}

async function onSubmit() {
  if (saving.value) return;
  clearIssue();
  const deviceId = chosenDevice.value?.deviceId;
  const channel = chosenChannel.value;
  const platformId = chosenPlatform.value?.platformId;
  const existing = record.value;
  if (existing?.id === undefined) {
    if (!deviceId) return failAt('device', mapText('chooseDevice'));
    if (!channel || channel.deviceId !== deviceId)
      return failAt('channel', mapText('chooseChannel'));
    if (!isPublishedChannelId(channel.channelId))
      return failAt('channel', mapText('invalidChannel'));
    if (!platformId) return failAt('platform', mapText('choosePlatform'));
  }

  saving.value = true;
  drawerApi.lock();
  try {
    if (existing?.id !== undefined) {
      if (editName.value !== (existing.cascadeName ?? '')) {
        // Existing persisted identities and export code are immutable in this form.
        const saved = await updateCascadeChannel(existing.id, {
          id: existing.id,
          cascadeName: editName.value,
        });
        if (Object.is(saved, false))
          throw new Error('Mapping update not applied');
      }
    } else if (deviceId && channel && platformId) {
      const key = channel.channelId;
      const [local, published] = await Promise.all([
        getCascadeChannelPage({
          page: 1,
          size: 1,
          platformId,
          localChannelId: key,
        }),
        getCascadeChannelPage({
          page: 1,
          size: 1,
          platformId,
          cascadeChannelId: key,
        }),
      ]);
      if (
        mappingExists(
          [...(local.items ?? []), ...(published.items ?? [])],
          platformId,
          key,
        )
      ) {
        failAt('channel', mapText('duplicate'));
        return;
      }
      await createCascadeChannel(channelMapping(platformId, deviceId, channel));
    }
    message.success(mapText('saved'));
    await drawerApi.close();
    emit('success');
  } catch {
    submitError.value = mapText('saveFailed');
  } finally {
    saving.value = false;
    drawerApi.unlock();
  }
}
</script>

<template>
  <Drawer
    class="w-full max-w-[820px]"
    header-class="[&>div:first-child]:min-w-0 [&>div:first-child]:flex-col [&>div:first-child]:items-start [&>div:first-child]:gap-1.5"
    :confirm-text="mapText('save')"
    :description="mapText(editing ? 'editHelp' : 'createHelp')"
    :title="$t(editing ? 'cascade.channel.edit' : 'cascade.channel.add')"
    :close-on-click-modal="!saving"
    :close-on-press-escape="true"
  >
    <div class="space-y-4 px-1.5 py-3 sm:px-4">
      <Alert v-if="submitError" type="error" show-icon :message="submitError" />
      <div class="grid gap-6 sm:grid-cols-2">
        <section
          class="min-w-0 space-y-4"
          aria-labelledby="cascade-mapping-source-heading"
        >
          <h3
            id="cascade-mapping-source-heading"
            class="text-base font-semibold"
          >
            {{ mapText('source') }}
          </h3>
          <template v-if="editing">
            <dl class="space-y-3 text-sm">
              <div>
                <dt class="text-muted-foreground">{{ mapText('device') }}</dt>
                <dd class="break-all">{{ record?.localDeviceId }}</dd>
              </div>
              <div>
                <dt class="text-muted-foreground">{{ mapText('channel') }}</dt>
                <dd class="break-all">{{ record?.localChannelId }}</dd>
              </div>
            </dl>
          </template>
          <template v-else>
            <div class="space-y-1.5">
              <label
                id="mapping-device-label"
                for="mapping-device"
                class="block text-sm font-medium"
                >{{ mapText('device') }}</label
              >
              <Select
                id="mapping-device"
                ref="deviceControl"
                aria-labelledby="mapping-device-label"
                class="w-full"
                show-search
                allow-clear
                :value="chosenDevice?.deviceId"
                :options="deviceOptions"
                :placeholder="mapText('chooseDevice')"
                :loading="devices.loading.value"
                :status="invalid === 'device' ? 'error' : undefined"
                :filter-option="false"
                :not-found-content="
                  mapText(devices.loading.value ? 'loading' : 'noDevices')
                "
                @search="devices.search"
                @change="changeDevice"
              />
              <Button
                v-if="devices.failed.value"
                type="link"
                size="small"
                @click="devices.retry"
                >{{ mapText('retryDevices') }}</Button
              >
              <Button
                v-else-if="devices.hasMore.value"
                type="link"
                size="small"
                @click="devices.more"
                >{{ mapText('moreDevices') }}</Button
              >
            </div>
            <div class="space-y-1.5">
              <label
                id="mapping-channel-label"
                for="mapping-channel"
                class="block text-sm font-medium"
                >{{ mapText('channel') }}</label
              >
              <Select
                id="mapping-channel"
                ref="channelControl"
                aria-labelledby="mapping-channel-label"
                class="w-full"
                show-search
                allow-clear
                :value="chosenChannel?.channelId"
                :options="channelOptions"
                :placeholder="
                  mapText(chosenDevice ? 'chooseChannel' : 'chooseDeviceFirst')
                "
                :loading="channels.loading.value"
                :disabled="!chosenDevice"
                :status="invalid === 'channel' ? 'error' : undefined"
                :filter-option="false"
                :not-found-content="
                  mapText(channels.loading.value ? 'loading' : 'noChannels')
                "
                @search="channels.search"
                @change="changeChannel"
              />
              <Button
                v-if="channels.failed.value"
                type="link"
                size="small"
                @click="channels.retry"
                >{{ mapText('retryChannels') }}</Button
              >
              <Button
                v-else-if="channels.hasMore.value"
                type="link"
                size="small"
                @click="channels.more"
                >{{ mapText('moreChannels') }}</Button
              >
            </div>
          </template>
        </section>
        <section
          class="min-w-0 space-y-4 border-t pt-5 sm:border-t-0 sm:border-l sm:pt-0 sm:pl-6"
          aria-labelledby="cascade-mapping-target-heading"
        >
          <h3
            id="cascade-mapping-target-heading"
            class="text-base font-semibold"
          >
            {{ mapText('destination') }}
          </h3>
          <template v-if="editing">
            <dl class="space-y-3 text-sm">
              <div>
                <dt class="text-muted-foreground">
                  {{ $t('cascade.channel.field.platformId') }}
                </dt>
                <dd class="break-all">{{ record?.platformId }}</dd>
              </div>
              <div>
                <dt class="text-muted-foreground">{{ mapText('mapping') }}</dt>
                <dd class="break-all">{{ record?.cascadeChannelId }}</dd>
              </div>
            </dl>
            <div class="space-y-1.5">
              <label
                for="mapping-display-name"
                class="block text-sm font-medium"
                >{{ $t('cascade.channel.field.cascadeName') }}</label
              >
              <Input
                id="mapping-display-name"
                ref="nameControl"
                v-model:value="editName"
              />
            </div>
          </template>
          <template v-else>
            <div class="space-y-1.5">
              <label
                id="mapping-platform-label"
                for="mapping-platform"
                class="block text-sm font-medium"
                >{{ $t('cascade.channel.field.platformId') }}</label
              >
              <Select
                id="mapping-platform"
                ref="platformControl"
                aria-labelledby="mapping-platform-label"
                class="w-full"
                show-search
                allow-clear
                option-filter-prop="label"
                :value="chosenPlatform?.platformId"
                :options="platformOptions"
                :placeholder="mapText('choosePlatform')"
                :loading="platforms.loading.value"
                :status="invalid === 'platform' ? 'error' : undefined"
                :not-found-content="
                  mapText(platforms.loading.value ? 'loading' : 'noPlatforms')
                "
                @change="changePlatform"
              />
              <Button
                v-if="platforms.failed.value"
                type="link"
                size="small"
                @click="platforms.retry"
                >{{ mapText('retryPlatforms') }}</Button
              >
              <Button
                v-else-if="platforms.hasMore.value"
                type="link"
                size="small"
                @click="platforms.more"
                >{{ mapText('morePlatforms') }}</Button
              >
            </div>
            <p class="text-muted-foreground text-sm leading-relaxed">
              {{ mapText('deriveHelp') }}
            </p>
          </template>
        </section>
      </div>
    </div>
  </Drawer>
</template>
