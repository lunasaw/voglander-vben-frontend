<script lang="ts" setup>
import type { ZlmProtocolStatus } from '#/api/media/zlm-query';

import { computed, onBeforeUnmount, ref, watch } from 'vue';

import { Alert, Button, Card, Descriptions, Spin, Tag } from 'ant-design-vue';

import { getZlmProtocolStatus } from '#/api/media/zlm-query';
import { $t } from '#/locales';

const props = withDefaults(
  defineProps<{ nodeKey: string; active?: boolean }>(),
  { active: true },
);
const diagnostics = ref<null | ZlmProtocolStatus>(null);
const loading = ref(false);
const failed = ref(false);
const counts = ['rtpReceivers', 'webrtcRooms', 'webrtcRoomKeepers'] as const;
const flags = ['rtpSenderQuery', 'onvifDiscovery', 'onvifStreamUri'] as const;
const buttonText = computed(() =>
  $t(
    diagnostics.value || failed.value
      ? 'media.protocolDiagnostics.refresh'
      : 'media.protocolDiagnostics.check',
  ),
);
let sequence = 0;
let controller: AbortController | undefined;
function cancel() {
  controller?.abort();
  sequence++;
  loading.value = false;
}

async function refresh() {
  if (!props.active || loading.value) return;
  const request = ++sequence;
  controller = new AbortController();
  loading.value = true;
  failed.value = false;
  diagnostics.value = null;
  try {
    const result = await getZlmProtocolStatus(props.nodeKey, controller.signal);
    if (request === sequence) diagnostics.value = result;
  } catch {
    if (request === sequence) failed.value = true;
  } finally {
    if (request === sequence) loading.value = false;
  }
}

watch(
  () => props.nodeKey,
  () => {
    cancel();
    diagnostics.value = null;
    loading.value = false;
    failed.value = false;
  },
);
watch(
  () => props.active,
  (active) => {
    if (!active) cancel();
  },
);
onBeforeUnmount(cancel);
</script>

<template>
  <Card :title="$t('media.protocolDiagnostics.title')">
    <template #extra>
      <Button
        size="small"
        :aria-label="buttonText"
        :loading="loading"
        @click="refresh"
      >
        {{ buttonText }}
      </Button>
    </template>
    <Spin :spinning="loading">
      <Alert
        v-if="failed"
        :message="$t('media.protocolDiagnostics.failed')"
        type="warning"
        show-icon
      />
      <template v-else-if="diagnostics">
        <Descriptions :column="{ xs: 1, sm: 2 }" size="small">
          <Descriptions.Item
            v-for="field in counts"
            :key="field"
            :label="$t(`media.protocolDiagnostics.${field}`)"
          >
            <Tag v-if="diagnostics[field].status === 'available'" color="blue">
              {{ diagnostics[field].count }}
            </Tag>
            <Tag
              v-else
              :color="
                diagnostics[field].status === 'unavailable'
                  ? 'warning'
                  : undefined
              "
            >
              {{ $t(`media.protocolDiagnostics.${diagnostics[field].status}`) }}
            </Tag>
          </Descriptions.Item>
          <Descriptions.Item
            v-for="field in flags"
            :key="field"
            :label="$t(`media.protocolDiagnostics.${field}`)"
          >
            <Tag :color="diagnostics[field] ? 'blue' : undefined">
              {{
                $t(
                  diagnostics[field]
                    ? 'media.protocolDiagnostics.registered'
                    : 'media.protocolDiagnostics.unsupported',
                )
              }}
            </Tag>
          </Descriptions.Item>
        </Descriptions>
      </template>
      <p class="text-muted-foreground text-sm">
        {{ $t('media.protocolDiagnostics.note') }}
      </p>
    </Spin>
  </Card>
</template>
