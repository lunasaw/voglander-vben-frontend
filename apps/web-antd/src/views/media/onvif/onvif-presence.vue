<script lang="ts" setup>
import type { OnvifCredentials } from '#/api/media/onvif';

import { computed, ref, watch } from 'vue';
import { Alert, Button, Space, Tag } from 'ant-design-vue';

import { requestClient } from '#/api/request';
import { $t } from '#/locales';

interface Presence {
  state: string;
  checkedAt: number;
  lastSeenAt?: number;
  failedProbes: number;
  monitoring: boolean;
}
const props = defineProps<{ cameraId: string; credentials: OnvifCredentials; canOperate: boolean }>();
const state = ref<Presence>();
const error = ref(false);
const busy = ref(false);
const path = computed(() => `/api/v1/onvif/devices/${encodeURIComponent(props.cameraId)}/presence`);
const t = (key: string) => $t(`media.onvif.presence.${key}`);
let revision = 0;

function date(time?: number) {
  return time ? new Date(time).toLocaleString() : '–';
}

async function read(active: boolean) {
  const current = ++revision;
  busy.value = true;
  error.value = false;
  try {
    const result = active
      ? await requestClient.post<Presence>(path.value + '/probe', { ...props.credentials })
      : await requestClient.get<Presence>(path.value);
    if (revision === current) state.value = result;
  } catch {
    if (revision === current) error.value = true;
  } finally {
    if (revision === current) busy.value = false;
  }
}
watch(() => props.cameraId, () => { state.value = undefined; void read(false); }, { immediate: true });
</script>

<template>
  <section class="space-y-2 rounded-md border p-3">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <Space wrap>
        <span class="font-medium">{{ t('title') }}</span>
        <Tag :color="state?.state === 'online' ? 'green' : state?.state === 'offline' ? 'red' : 'default'">
          {{ t('state_' + (state?.state || 'unknown')) }}
        </Tag>
      </Space>
      <Button v-if="canOperate" size="small" :loading="busy" @click="read(true)">{{ t('probe') }}</Button>
    </div>
    <div v-if="state?.checkedAt" class="text-muted-foreground text-xs">
      {{ t('checked') }} {{ date(state.checkedAt) }} · {{ t('lastSeen') }} {{ date(state.lastSeenAt) }}
    </div>
    <Alert v-if="error" :message="t('error')" show-icon type="warning" />
  </section>
</template>
