<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { Page } from '@vben/common-ui';
import { Alert, Button, Card, Empty, Input, Spin, Tag } from 'ant-design-vue';
import { requestClient } from '#/api/request';

type Health = 'READY' | 'DRAINING' | 'UNAVAILABLE' | 'UNKNOWN';
type Rejected = 'AT_CAPACITY' | 'NOT_READY' | 'OPERATION_NOT_SUPPORTED' | 'OUTSIDE_POLICY';
type RoutingReason = 'LOCAL' | 'NO_DEVICE_REGION' | 'NO_ELIGIBLE_NODE' | 'POLICY_FALLBACK';
interface NodeInfo { id: string; region: string; health: Health; active: number; capacity: number; operations: string[] }
interface Plan {
  deviceId: string; homeRegion?: string; platformId?: string; registrationStatus?: number;
  required: string[]; candidates: NodeInfo[]; readOnly: boolean;
  decision: { nodeId?: string; region?: string; reason: RoutingReason; exclusions: Array<{ nodeId: string; reason: Rejected }> };
}

const enabled = ref(false);
const starting = ref(true);
const busy = ref(false);
const error = ref('');
const device = ref('');
const platform = ref('');
const channel = ref('');
const result = ref<Plan>();
const ready = computed(() => device.value.trim() && (!platform.value.trim() || channel.value.trim()));
const reasons: Record<RoutingReason, string> = {
  LOCAL: '命中设备归属区域', NO_DEVICE_REGION: '设备未分配区域',
  NO_ELIGIBLE_NODE: '无符合策略的节点', POLICY_FALLBACK: '按策略切换至备用区域',
};
const excluded: Record<Rejected, string> = {
  AT_CAPACITY: '会话数已达配置上限', NOT_READY: '节点当前不可接入',
  OPERATION_NOT_SUPPORTED: '不同时支持本次收发流', OUTSIDE_POLICY: '不在允许区域内',
};
const health: Record<Health, string> = { READY: '就绪', DRAINING: '排空中', UNAVAILABLE: '不可用', UNKNOWN: '未知' };
const operations: Record<string, string> = { GB_RECEIVE: '接收国标 RTP', GB_SEND: '上行国标 RTP', ONVIF_PULL: 'ONVIF 拉流' };
const eligibility = computed(() => new Map(result.value?.decision.exclusions.map(it => [it.nodeId, excluded[it.reason]]) ?? []));
const errorText = (e: unknown) => (e instanceof Error && e.message ? e.message : '暂时无法获取区域路由结果');
onMounted(async () => {
  try {
    enabled.value = (await requestClient.get<{ enabled: boolean }>('/api/v1/media-orchestration/status')).enabled;
  } catch (e) { error.value = errorText(e); }
  finally { starting.value = false; }
});

async function run() {
  if (!ready.value || !enabled.value || busy.value) return;
  result.value = undefined;
  error.value = '';
  busy.value = true;
  const platformId = platform.value.trim();
  try {
    result.value = await requestClient.get<Plan>('/api/v1/media-orchestration/plan', {
      params: { deviceId: device.value.trim(), ...(platformId && { platformId, channelId: channel.value.trim() }) },
    });
  } catch (e) { error.value = errorText(e); }
  finally { busy.value = false; }
}
</script>

<template>
  <Page title="集群编排" description="查看设备归属、级联注册状态和区域媒体节点的选路原因。">
    <Spin :spinning="starting">
      <div class="grid gap-4">
        <Alert
          v-if="!starting && !enabled && !error" type="info" show-icon
          message="路由预演未启用" description="配置区域、设备归属和媒体节点策略后即可查看；现有点播与级联不受影响。"
        />
        <Alert v-if="error" type="error" show-icon :message="error" />
        <Card title="选路预演">
          <template #extra><Tag color="processing">只读，不发流</Tag></template>
          <form class="grid items-end gap-4 md:grid-cols-4" @submit.prevent="run">
            <label class="grid gap-2"><span>已纳管设备 ID</span><Input v-model:value="device" :maxlength="80" allow-clear placeholder="国标或 ONVIF 设备 ID" /></label>
            <label class="grid gap-2"><span>上级平台 ID（可选）</span><Input v-model:value="platform" :maxlength="80" allow-clear placeholder="留空则仅预演收流" /></label>
            <label class="grid gap-2"><span>本机通道 ID</span><Input v-model:value="channel" :maxlength="80" :disabled="!platform.trim()" placeholder="指定上级平台后填写" /></label>
            <Button type="primary" html-type="submit" :loading="busy" :disabled="!ready || !enabled">计算路由</Button>
          </form>
        </Card>
        <Card v-if="result" title="决策路径">
          <div class="grid gap-3 md:grid-cols-3">
            <div class="rounded-md border bg-muted p-3">
              <p class="text-xs text-muted-foreground">设备归属</p>
              <p class="font-semibold">{{ result.homeRegion || '未分配' }}</p><p class="break-all text-xs text-muted-foreground">{{ result.deviceId }}</p>
            </div>
            <div class="rounded-md border bg-muted p-3">
              <p class="text-xs text-muted-foreground">媒体节点</p>
              <p class="font-semibold">{{ result.decision.nodeId || '未分配' }}</p>
              <p class="text-xs text-muted-foreground">{{ reasons[result.decision.reason] }}</p>
            </div>
            <div class="rounded-md border bg-muted p-3">
              <p class="text-xs text-muted-foreground">级联出口</p>
              <p class="break-all font-semibold">{{ result.platformId || '无级联出口' }}</p>
              <p v-if="result.platformId" class="text-xs text-muted-foreground">{{ result.registrationStatus === 1 ? '上级已注册' : '上级未确认在线' }}</p>
            </div>
          </div>
          <div class="mt-3"><Tag v-for="op in result.required" :key="op">{{ operations[op] || op }}</Tag></div>
        </Card>
        <Card v-if="result" title="候选节点">
          <Empty v-if="!result.candidates.length" description="尚未配置媒体节点" />
          <div v-else class="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
            <article v-for="node in result.candidates" :key="node.id" class="rounded-md border p-3">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <strong>{{ node.id }}</strong>
                <Tag :color="node.id === result.decision.nodeId ? 'success' : 'default'">{{ node.id === result.decision.nodeId ? '已选中' : health[node.health] }}</Tag>
              </div>
              <p class="mt-2 text-xs text-muted-foreground">{{ node.region }} · 平台活动会话 {{ node.active }}/{{ node.capacity }}</p>
              <p class="mt-1 text-sm">{{ eligibility.get(node.id) || '满足本次功能要求' }}</p>
            </article>
          </div>
        </Card>
      </div>
    </Spin>
  </Page>
</template>
