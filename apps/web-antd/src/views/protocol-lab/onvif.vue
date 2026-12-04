<script lang="ts" setup>
import type { OnvifLabServer } from '#/api/media/onvif';

import { computed, onMounted, reactive, ref } from 'vue';
import { useAccess } from '@vben/access';
import { Page } from '@vben/common-ui';
import {
  Alert,
  Button,
  Card,
  Descriptions,
  Empty,
  Form,
  Input,
  Space,
  Tag,
  Timeline,
} from 'ant-design-vue';
import {
  loadOnvifLabServer,
  runOnvifLabClient,
  startOnvifLabServer,
  stopOnvifLabServer,
} from '#/api/media/onvif';
import { useSseEvents } from '#/composables/useSseEvents';
import { $t } from '#/locales';

const tr = (key: string) => $t(`media.onvif.${key}`);
const { hasAccessByCodes } = useAccess();
const canOperate = computed(() => hasAccessByCodes(['Media:Onvif:Operate']));
const server = ref<OnvifLabServer>({
  configured: false,
  owned: false,
  running: false,
});
const { events, status } = useSseEvents(() => ['onviflab.trace']);
const form = reactive({ address: '', password: '', username: '' });
const result = ref<Awaited<ReturnType<typeof runOnvifLabClient>>>();
const serverError = ref(false);
const clientError = ref(false);
const action = ref('');
const cutoff = ref(-1);
const rows = computed(() =>
  events.value
    .filter((e) => e.seq > cutoff.value)
    .slice(-60)
    .toReversed(),
);
const date = new Intl.DateTimeFormat(undefined, {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

async function refresh() {
  try {
    server.value = await loadOnvifLabServer();
  } catch {
    serverError.value = true;
  }
}
async function useServer(start: boolean) {
  action.value = 'server';
  serverError.value = false;
  try {
    if (start) server.value = await startOnvifLabServer();
    else {
      await stopOnvifLabServer();
      await refresh();
    }
  } catch {
    serverError.value = true;
  } finally {
    action.value = '';
  }
}
async function run() {
  if (!form.address.trim() || action.value) return;
  action.value = 'client';
  clientError.value = false;
  result.value = undefined;
  try {
    result.value = await runOnvifLabClient(form.address, {
      username: form.username,
      password: form.password,
    });
  } catch {
    clientError.value = true;
  } finally {
    form.password = '';
    action.value = '';
  }
}
function clear() {
  cutoff.value = events.value.at(-1)?.seq ?? -1;
}
onMounted(refresh);
</script>

<template>
  <Page :title="tr('labTitle')" :description="tr('labLead')">
    <div class="space-y-4">
      <Alert
        v-if="!canOperate"
        type="info"
        show-icon
        :message="tr('readOnly')"
      />
      <div class="grid gap-4 xl:grid-cols-2">
        <Card :title="tr('labServer')">
          <template #extra
            ><Tag :color="server.running ? 'green' : undefined">{{
              tr(server.running ? 'labRunning' : 'labIdle')
            }}</Tag></template
          >
          <p class="text-muted-foreground mb-3">{{ tr('labServerHint') }}</p>
          <Alert
            v-if="serverError || !server.configured"
            type="warning"
            show-icon
            :message="tr(serverError ? 'labFailed' : 'labNotConfigured')"
            class="mb-3"
          />
          <Descriptions
            v-if="server.endpoint"
            :column="1"
            bordered
            size="small"
            class="mb-3"
          >
            <Descriptions.Item :label="tr('labEndpoint')"
              ><code class="break-all">{{
                server.endpoint
              }}</code></Descriptions.Item
            >
          </Descriptions>
          <Space v-if="canOperate" wrap>
            <Button
              v-if="!server.running"
              type="primary"
              :disabled="!server.configured || !!action"
              @click="useServer(true)"
              >{{ tr('labStart') }}</Button
            >
            <Button
              v-if="server.owned"
              danger
              :disabled="!!action"
              @click="useServer(false)"
              >{{ tr('labStop') }}</Button
            >
            <Button
              v-if="server.endpoint"
              @click="form.address = server.endpoint"
              >{{ tr('labUseServer') }}</Button
            >
          </Space>
        </Card>
        <Card :title="tr('labClient')">
          <p class="text-muted-foreground mb-3">{{ tr('labClientHint') }}</p>
          <Form layout="vertical">
            <Form.Item :label="tr('address')"
              ><Input
                v-model:value="form.address"
                :disabled="!canOperate || !!action"
                placeholder="http://192.168.20.10/onvif/device_service"
            /></Form.Item>
            <div class="grid gap-3 sm:grid-cols-2">
              <Form.Item :label="tr('username')"
                ><Input
                  v-model:value="form.username"
                  :disabled="!canOperate || !!action"
                  autocomplete="off"
              /></Form.Item>
              <Form.Item :label="tr('password')"
                ><Input.Password
                  v-model:value="form.password"
                  :disabled="!canOperate || !!action"
                  autocomplete="new-password"
              /></Form.Item>
            </div>
          </Form>
          <Button
            type="primary"
            :loading="action === 'client'"
            :disabled="!canOperate || !!action || !form.address.trim()"
            @click="run"
            >{{ tr('labRun') }}</Button
          >
          <Alert
            v-if="clientError"
            class="mt-3"
            type="warning"
            show-icon
            :message="tr('labClientError')"
          />
          <Alert
            v-if="result"
            class="mt-3"
            :type="result.streamResolved ? 'success' : 'warning'"
            show-icon
            :message="
              [
                tr('labResult'),
                result.model,
                result.selected,
                String(result.profiles),
              ]
                .filter(Boolean)
                .join(' · ')
            "
          />
        </Card>
      </div>
      <Card :title="tr('labEvents')">
        <template #extra>
          <Space>
            <Tag :color="status === 'open' ? 'green' : undefined">{{
              tr(status === 'open' ? 'labConnected' : 'labDisconnected')
            }}</Tag>
            <Button size="small" @click="clear">{{ tr('labClear') }}</Button>
          </Space>
        </template>
        <Empty v-if="!rows.length" :description="tr('labEmpty')" />
        <Timeline v-else class="max-h-96 overflow-y-auto pt-2">
          <Timeline.Item
            v-for="event in rows"
            :key="event.seq"
            :color="event.data.success ? 'green' : 'red'"
          >
            <span class="text-muted-foreground mr-2 font-mono text-xs">{{
              date.format(event.ts)
            }}</span>
            <Tag>{{ event.data.role === 'server' ? 'Server' : 'Client' }}</Tag>
            <code>{{ event.data.step }}</code>
          </Timeline.Item>
        </Timeline>
      </Card>
    </div>
  </Page>
</template>
