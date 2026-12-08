<script setup lang="ts">
import type { DispatchStatus, PolicyAudit, RouteAllocation } from './client';
import type { Topology, TopologyDraft } from './policy';
import type { RegionTags, RegisteredNode } from './region-tags';

import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { Page } from '@vben/common-ui';
import { Alert, Button, Card, Empty, Input, Spin, Tag } from 'ant-design-vue';
import { requestClient } from '#/api/request';

import { fetchAllocations, fetchAudit, fetchNodeOptions, fetchStatus, fetchTopology, updateRegionTags, updateTopology } from './client';
import PolicyEditor from './PolicyEditor.vue';
import RegionTagEditor from './RegionTagEditor.vue';
import { errorCode, operations, serializeDraft, toDraft } from './policy';
import { inferRegionTags, normalizeRegionTags, regionReferences, validateRegionTags } from './region-tags';

type Health = 'READY' | 'DRAINING' | 'UNAVAILABLE' | 'UNKNOWN';
type Rejected = 'AT_CAPACITY' | 'NOT_READY' | 'OPERATION_NOT_SUPPORTED' | 'OUTSIDE_POLICY';
type RoutingReason = 'LOCAL' | 'NO_DEVICE_REGION' | 'NO_ELIGIBLE_NODE' | 'POLICY_FALLBACK';
interface NodeInfo { id: string; region: string; health: Health; active: number; capacity: number; operations: string[] }
interface Plan {
  deviceId: string; homeRegion?: string; platformId?: string; registrationStatus?: number;
  required: string[]; candidates: NodeInfo[]; readOnly: boolean;
  decision: { nodeId?: string; region?: string; reason: RoutingReason; exclusions: Array<{ nodeId: string; reason: Rejected }> };
}

const status = ref<DispatchStatus>();
const enabled = computed(() => status.value?.enabled === true);
const canEdit = computed(() => status.value?.readOnly === false && Boolean(policy.value && draft.value));
type View = 'policy' | 'preview' | 'runtime' | 'tags';
const display = ref<View>('preview');
const policy = ref<Topology>();
const draft = ref<TopologyDraft>();
const tagDraft = ref<RegionTags>({});
const tagError = ref('');
const workspaceError = ref('');
const publishedTags = computed(() => policy.value ? inferRegionTags(policy.value) : {});
const referencedTags = computed(() => policy.value ? regionReferences(policy.value) : new Set<string>());
const tagsDirty = computed(() => JSON.stringify(normalizeRegionTags(tagDraft.value))
  !== JSON.stringify(normalizeRegionTags(publishedTags.value)));
const tagsValidation = computed(() => validateRegionTags(tagDraft.value, referencedTags.value));
const availableTags = computed(() => Object.values(publishedTags.value).filter(tag => tag.active).length);
const registeredNodes = ref<RegisteredNode[]>([]);
const nodeChoicesError = ref('');
const nodeChoicesLoading = ref(false);
const regionName = (id?: string) => id && Object.hasOwn(publishedTags.value, id) ? publishedTags.value[id]?.name ?? id : id;
const active = computed(() => policy.value?.dispatchEnabled ?? status.value?.dispatchEnabled === true);
const validation = computed(() => draft.value ? serializeDraft(draft.value) : undefined);
const validationError = computed(() => validation.value && 'error' in validation.value ? validation.value.error : undefined);
const publishedSnapshot = computed(() => {
  const normalized = policy.value ? serializeDraft(toDraft(policy.value)) : undefined;
  return normalized && 'value' in normalized ? JSON.stringify(normalized.value) : undefined;
});
const dirty = computed(() => validation.value && (
  'error' in validation.value || JSON.stringify(validation.value.value) !== publishedSnapshot.value
) || false);
const overview = computed(() => {
  const regions = new Map<string, { devices: number; nodes: string[] }>();
  function region(id: string) {
    const entry = regions.get(id) ?? { devices: 0, nodes: [] };
    regions.set(id, entry);
    return entry;
  }
  for (const home of Object.values(policy.value?.deviceRegions ?? {})) region(home).devices++;
  for (const [id, node] of Object.entries(policy.value?.nodes ?? {})) region(node.region).nodes.push(id);
  return [...regions.entries()].sort(([a], [b]) => a.localeCompare(b));
});
const saving = ref(false);
const conflict = ref(false);
const saved = ref('');
const policyError = ref('');
const runtimeError = ref('');
const runtimeLoading = ref(false);
const allocations = ref<RouteAllocation[]>();
const audit = ref<PolicyAudit[]>();
const life = new AbortController();
let runPlan: AbortController | undefined;
onBeforeUnmount(() => { life.abort(); runPlan?.abort(); });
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
const operationLabel = (op: string) => Object.hasOwn(operations, op) ? operations[op as keyof typeof operations] : op;
const eligibility = computed(() => new Map(result.value?.decision.exclusions.map(it => [it.nodeId, excluded[it.reason]]) ?? []));
const errorText = (e: unknown, fallback = '暂时无法获取区域路由结果') => {
  const code = errorCode(e);
  if (code === 401 || code === 403) return '仅启用的站点管理员可以操作集群编排。';
  if (code === 404) return '未找到设备、级联通道或当前部署不提供此功能。';
  return fallback;
};

function adopt(value: Topology) {
  runPlan?.abort();
  policy.value = value;
  draft.value = toDraft(value);
  tagDraft.value = inferRegionTags(value);
  tagError.value = '';
  workspaceError.value = '';
  conflict.value = false;
  result.value = undefined;
}

onMounted(async () => {
  try {
    status.value = await fetchStatus(life.signal);
    if (status.value.enabled && status.value.readOnly === false) {
      try { adopt(await fetchTopology(life.signal)); }
      catch (e) {
        policyError.value = errorText(e, '无法读取区域策略；当前仅可进行选路预演。');
      }
    }
  } catch (e) { if (!life.signal.aborted) error.value = errorText(e, '无法读取编排服务状态。'); }
  finally { starting.value = false; }
});

async function refreshPolicy() {
  if (saving.value || !canEdit.value) return;
  saving.value = true;
  policyError.value = '';
  try { adopt(await fetchTopology(life.signal)); saved.value = ''; }
  catch (e) { if (!life.signal.aborted) policyError.value = errorText(e, '加载最新策略失败，草稿仍保留。'); }
  finally { saving.value = false; }
}

async function save() {
  if (!draft.value || !dirty.value || !canEdit.value || saving.value || conflict.value) return;
  const payload = validation.value;
  if (!payload || 'error' in payload) return;
  saving.value = true;
  policyError.value = '';
  saved.value = '';
  try {
    const value = await updateTopology(payload.value, life.signal);
    adopt(value);
    saved.value = `策略已保存，修订 ${value.revision}。`;
  } catch (e) {
    if (!life.signal.aborted) {
      if (errorCode(e) === 409) conflict.value = true;
      else policyError.value = errorText(e, '保存未确认，原草稿仍保留。请刷新已登记节点与区域标签，并检查容量后重试。');
    }
  } finally { saving.value = false; }
}

function discard() {
  if (!policy.value || saving.value) return;
  draft.value = toDraft(policy.value);
  policyError.value = '';
  workspaceError.value = '';
}

async function loadRuntime() {
  if (runtimeLoading.value || !canEdit.value) return;
  runtimeError.value = '';
  runtimeLoading.value = true;
  try {
    const values = await Promise.allSettled([fetchAllocations(life.signal), fetchAudit(life.signal)]);
    if (life.signal.aborted) return;
    if (values[0].status === 'fulfilled') allocations.value = values[0].value;
    if (values[1].status === 'fulfilled') audit.value = values[1].value;
    if (values.some(v => v.status === 'rejected')) runtimeError.value = '部分数据刷新失败；已显示的结果为上次加载的快照。';
  } finally { runtimeLoading.value = false; }
}

async function refreshNodes() {
  if (nodeChoicesLoading.value) return;
  nodeChoicesLoading.value = true;
  nodeChoicesError.value = '';
  try { registeredNodes.value = await fetchNodeOptions(life.signal); }
  catch (e) {
    if (!life.signal.aborted) nodeChoicesError.value = errorText(e, '暂时无法读取已登记节点，请刷新后重试。');
  } finally { nodeChoicesLoading.value = false; }
}

function show(view: View) {
  if (display.value === view || saving.value) return;
  if (dirty.value || tagsDirty.value) {
    workspaceError.value = '请先保存或放弃当前草稿，再切换工作区。';
    return;
  }
  workspaceError.value = '';
  saved.value = '';
  display.value = view;
  if (view === 'policy') void refreshNodes();
  if (view === 'runtime') void loadRuntime();
}

function discardTags() {
  if (!policy.value || saving.value) return;
  tagDraft.value = inferRegionTags(policy.value);
  tagError.value = '';
  workspaceError.value = '';
}

async function saveTags() {
  if (!policy.value || !tagsDirty.value || !canEdit.value || saving.value || conflict.value || tagsValidation.value) return;
  saving.value = true;
  tagError.value = '';
  saved.value = '';
  try {
    const value = await updateRegionTags(policy.value.revision, normalizeRegionTags(tagDraft.value), life.signal);
    adopt(value);
    saved.value = `区域标签已保存，修订 ${value.revision}。调度开关未变更。`;
  } catch (e) {
    if (!life.signal.aborted) {
      if (errorCode(e) === 409) conflict.value = true;
      else tagError.value = errorText(e, '保存区域标签未确认，草稿仍保留。请检查仍被引用的标签。');
    }
  } finally { saving.value = false; }
}

function time(value: number | string) {
  const when = new Date(value);
  return Number.isNaN(when.getTime()) ? '未知' : when.toLocaleString();
}

async function run() {
  if (!ready.value || !enabled.value || busy.value) return;
  result.value = undefined;
  error.value = '';
  busy.value = true;
  const platformId = platform.value.trim();
  runPlan?.abort();
  const controller = new AbortController();
  runPlan = controller;
  try {
    result.value = await requestClient.get<Plan>('/api/v1/media-orchestration/plan', {
      params: { deviceId: device.value.trim(), ...(platformId && { platformId, channelId: channel.value.trim() }) },
      signal: controller.signal,
      suppressGlobalError: true,
    });
  } catch (e) { if (!controller.signal.aborted) error.value = errorText(e); }
  finally { busy.value = false; }
}
</script>

<template>
  <Page title="集群编排" description="管理区域媒体策略，核对选路、运行会话与变更记录。">
    <Spin :spinning="starting">
      <div class="grid gap-4">
        <Alert
          v-if="!starting && !enabled && !error" type="info" show-icon
          message="路由预演未启用" description="配置区域、设备归属和媒体节点策略后即可查看；现有点播与级联不受影响。"
        />
        <Alert v-if="error" type="error" show-icon :message="error" />
        <Card v-if="enabled" title="区域调度状态">
          <template #extra>
            <Tag v-if="active" color="success">调度运行中</Tag>
            <Tag v-else color="default">实际调度未启用</Tag>
          </template>
          <p v-if="!canEdit" class="text-sm text-muted-foreground">
            当前部署仅支持只读预演，不改变现有媒体路径。
          </p>
          <template v-else>
            <div class="grid gap-3 sm:grid-cols-3">
              <div class="rounded-md border bg-muted p-3"><p class="text-xs text-muted-foreground">已发布修订</p><strong>{{ policy?.revision }}</strong></div>
              <div class="rounded-md border bg-muted p-3"><p class="text-xs text-muted-foreground">已配置区域</p><strong>{{ availableTags }}</strong></div>
              <div class="rounded-md border bg-muted p-3"><p class="text-xs text-muted-foreground">已分配设备</p><strong>{{ Object.keys(policy?.deviceRegions || {}).length }}</strong></div>
            </div>
            <div class="mt-3 flex flex-wrap gap-2" aria-label="集群编排工作区">
              <Button :type="display === 'preview' ? 'primary' : 'default'" @click="show('preview')">选路预演</Button>
              <Button :type="display === 'policy' ? 'primary' : 'default'" @click="show('policy')">策略与拓扑</Button>
              <Button :type="display === 'tags' ? 'primary' : 'default'" @click="show('tags')">区域标签</Button>
              <Button :type="display === 'runtime' ? 'primary' : 'default'" @click="show('runtime')">会话与审计</Button>
            </div>
          </template>
        </Card>
        <Alert v-if="policyError" type="error" show-icon :message="policyError" />
        <Alert v-if="workspaceError" type="warning" show-icon :message="workspaceError" />
        <template v-if="display === 'tags' && policy && canEdit">
          <Alert v-if="saved" type="success" show-icon :message="saved" />
          <RegionTagEditor
            :draft="tagDraft" :published="publishedTags" :referenced="referencedTags" :revision="policy.revision"
            :busy="saving" :dirty="tagsDirty" :conflict="conflict" :error="tagError" :validation-error="tagsValidation"
            @save="saveTags" @discard="discardTags" @sync="refreshPolicy"
          />
        </template>
        <template v-if="display === 'policy' && draft && canEdit">
          <Alert v-if="saved" type="success" show-icon :message="saved" />
          <Card v-if="overview.length" title="已发布区域拓扑">
            <div class="grid max-h-80 gap-2 overflow-auto sm:grid-cols-2 lg:grid-cols-3" aria-label="区域拓扑">
              <article v-for="[region, item] in overview" :key="region" class="min-w-0 rounded-md border p-2">
                <strong class="break-all">{{ regionName(region) }}</strong>
                <p class="text-xs text-muted-foreground">{{ item.nodes.length }} 个节点 · {{ item.devices }} 台已分配设备</p>
                <p class="mt-1 break-all text-sm">{{ item.nodes.join(' · ') || '未配置媒体节点' }}</p>
                <p class="mt-1 break-all text-xs text-muted-foreground">备用优先级：{{ Array.isArray(policy?.fallbacks[region]) ? policy?.fallbacks[region]?.map(regionName).join(' → ') : '不跨区域' }}</p>
              </article>
            </div>
          </Card>
          <PolicyEditor
            :draft="draft" :busy="saving" :dirty="dirty" :live="active" :conflict="conflict" :validation-error="validationError"
            :region-tags="publishedTags" :node-choices="registeredNodes" :node-choices-error="nodeChoicesError"
            :node-choices-loading="nodeChoicesLoading"
            @save="save" @discard="discard" @sync="refreshPolicy" @refresh-nodes="refreshNodes"
          />
        </template>
        <template v-if="display === 'runtime' && canEdit">
          <Alert v-if="runtimeError" type="warning" show-icon :message="runtimeError" />
          <Card title="当前已绑定的区域会话">
            <template #extra><Button :loading="runtimeLoading" @click="loadRuntime">刷新快照</Button></template>
            <p class="mb-2 text-sm text-muted-foreground">最多显示 50 个当前绑定，不含仍走原选路的会话，也不作为全站会话总数。</p>
            <Empty v-if="allocations && !allocations.length" description="当前没有区域会话" />
            <div v-else-if="allocations" class="grid gap-2 lg:grid-cols-2" aria-label="区域会话列表">
              <article v-for="lease in allocations" :key="lease.leaseId" class="min-w-0 rounded-md border p-3">
                <div class="mb-1 flex flex-wrap items-start justify-between gap-2">
                  <strong class="break-all">{{ lease.deviceId }}</strong>
                  <div class="flex max-w-full flex-wrap gap-1"><Tag v-for="op in lease.operation.split('+')" :key="op">{{ operationLabel(op) }}</Tag></div>
                </div>
                <p class="break-all text-sm">{{ regionName(lease.region) }} / {{ lease.nodeId }} · {{ reasons[lease.reason as RoutingReason] || lease.reason }}</p>
                <p class="break-all text-xs">会话绑定 ID：{{ lease.leaseId }}</p>
                <p v-if="lease.sessionId" class="break-all text-xs">媒体会话 ID：{{ lease.sessionId }}</p>
                <p class="text-xs text-muted-foreground">{{ time(lease.createdAt) }}</p>
              </article>
            </div>
            <p v-else class="text-sm text-muted-foreground">{{ runtimeLoading ? '正在加载会话…' : '未取得会话快照' }}</p>
          </Card>
          <Card title="策略变更审计">
            <p class="mb-2 text-sm text-muted-foreground">最近 50 次成功保存。预演不写入策略变更记录。</p>
            <Empty v-if="audit && !audit.length" description="还没有策略变更记录" />
            <ol v-else-if="audit" class="grid gap-2" aria-label="策略变更列表">
              <li v-for="record in audit" :key="record.revision" class="min-w-0 rounded-md border p-3">
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <strong>修订 {{ record.revision }}</strong><span class="text-xs text-muted-foreground">{{ time(record.changedAt) }}</span>
                </div>
                <p class="break-words text-sm">{{ record.summary }}</p>
                <p class="break-all text-xs text-muted-foreground">操作者：{{ record.operator }}</p>
              </li>
            </ol>
            <p v-else class="text-sm text-muted-foreground">{{ runtimeLoading ? '正在加载审计…' : '未取得审计结果' }}</p>
          </Card>
        </template>
        <template v-if="display === 'preview'">
        <Card title="选路预演">
          <template #extra><Tag color="processing">只读，不发流</Tag></template>
          <p v-if="dirty" class="mb-3 text-sm text-muted-foreground">预演使用服务端已保存的策略，不读取未保存的草稿。</p>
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
              <p class="font-semibold">{{ regionName(result.homeRegion) || '未分配' }}</p><p class="break-all text-xs text-muted-foreground">{{ result.deviceId }}</p>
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
          <div class="mt-3"><Tag v-for="op in result.required" :key="op">{{ operationLabel(op) }}</Tag></div>
        </Card>
        <Card v-if="result" title="候选节点">
          <Empty v-if="!result.candidates.length" description="尚未配置媒体节点" />
          <div v-else class="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
            <article v-for="node in result.candidates" :key="node.id" class="rounded-md border p-3">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <strong>{{ node.id }}</strong>
                <Tag :color="node.id === result.decision.nodeId ? 'success' : 'default'">{{ node.id === result.decision.nodeId ? '已选中' : health[node.health] }}</Tag>
              </div>
              <p class="mt-2 text-xs text-muted-foreground">{{ regionName(node.region) }} · 平台活动会话 {{ node.active }}/{{ node.capacity }}</p>
              <p class="mt-1 text-sm">{{ eligibility.get(node.id) || '满足本次功能要求' }}</p>
            </article>
          </div>
        </Card>
        </template>
      </div>
    </Spin>
  </Page>
</template>
