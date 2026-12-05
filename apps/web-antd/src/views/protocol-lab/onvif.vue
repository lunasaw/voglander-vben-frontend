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
import { requestClient } from '#/api/request';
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
const controlError = ref(false);
const controlResult = ref<Record<string, boolean>>();
const controlLabels: Record<string, string> = {
  ptzMovementAndStop: '云台移动与停止',
  presetLifecycle: '预置位保存、调用与删除',
  pullPointLifecycle: '事件订阅、接收、续订与退订',
};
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
  controlResult.value = undefined;
  controlError.value = false;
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
async function verifyControls() {
  if (!canOperate.value || !server.value.owned || action.value) return;
  action.value = 'controls';
  controlError.value = false;
  controlResult.value = undefined;
  try {
    controlResult.value = await requestClient.post<Record<string, boolean>>(
      '/api/v1/onvif/lab/client/verify-controls',
    );
  } catch {
    controlError.value = true;
  } finally {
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
        <Card title="设备控制验收" class="xl:col-span-2">
          <p class="text-muted-foreground mb-3">
            仅对你启动的模拟 Server 执行，读取真实云台位置与 PullPoint 通知，不会纳管设备。
          </p>
          <Button :disabled="!canOperate || !server.owned || !!action" :loading="action === 'controls'" @click="verifyControls">
            验证云台、预置位与事件
          </Button>
          <Alert v-if="controlError" class="mt-3" show-icon type="error" message="未能完成控制验收，请检查模拟 Server。" />
          <ul v-if="controlResult" aria-label="设备控制验收结果" class="mt-3 space-y-2">
            <li v-for="(label, key) in controlLabels" :key="key">{{ label }}：
              <Tag :color="controlResult[key] ? 'success' : 'error'">{{ controlResult[key] ? '通过' : '未通过' }}</Tag>
            </li>
          </ul>
        </Card>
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
