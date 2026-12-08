<script setup lang="ts">
import type { TopologyDraft } from './policy';
import type { RegionTags, RegisteredNode } from './region-tags';

import { computed, ref, watch } from 'vue';

import { Alert, Button, Card, Checkbox, Empty, Input, InputNumber, Pagination, Popconfirm, Switch, Tag } from 'ant-design-vue';

import ManagedDeviceSelect from './ManagedDeviceSelect.vue';
import { operations } from './policy';
import { activeRegionOptions, registeredNodeOptions } from './region-tags';

const props = defineProps<{
  busy: boolean;
  conflict: boolean;
  dirty: boolean;
  draft: TopologyDraft;
  live: boolean;
  nodeChoices: RegisteredNode[];
  nodeChoicesError: string;
  nodeChoicesLoading: boolean;
  regionTags: RegionTags;
  validationError?: string;
}>();
const emit = defineEmits<{ discard: []; refreshNodes: []; save: []; sync: [] }>();
const nodePage = ref(1);
const devicePage = ref(1);
const filter = ref('');
const nodeSize = 8;
const deviceSize = 20;
const nodeItems = computed(() => props.draft.nodes.map((row, i) => ({ row, i }))
  .slice((nodePage.value - 1) * nodeSize, nodePage.value * nodeSize));
const filtered = computed(() => {
  const q = filter.value.toLocaleLowerCase().trim();
  return props.draft.devices.map((row, i) => ({ row, i })).filter(({ row }) =>
    !q || row.device.toLocaleLowerCase().includes(q) || row.region.toLocaleLowerCase().includes(q)
    || props.regionTags[row.region]?.name.toLocaleLowerCase().includes(q));
});
const deviceItems = computed(() => filtered.value.slice((devicePage.value - 1) * deviceSize, devicePage.value * deviceSize));
const regions = computed(() => activeRegionOptions(props.regionTags));
const assignedNodes = computed(() => props.draft.nodes.map(row => row.node));
const assignedDevices = computed(() => new Set(props.draft.devices.map(row => row.device)));
function selectDevice(row: TopologyDraft['devices'][number], deviceId: string) {
  if (row.device === deviceId) return;
  row.device = deviceId;
  row.region = '';
}
const nodeOptions = (id: string) => registeredNodeOptions(props.nodeChoices, assignedNodes.value, id);
const availableNodes = computed(() => nodeOptions('').length);
const selectClass = 'h-8 w-full min-w-0 rounded-md border border-input bg-background px-2 text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60';
const backups = (value: string) => value.split(/[,，]/).map(it => it.trim()).filter(Boolean);
function writeBackups(row: TopologyDraft['fallbacks'][number], entries: string[]) {
  row.backups = entries.join(', ');
}
function chooseBackup(row: TopologyDraft['fallbacks'][number], event: Event) {
  const select = event.target as HTMLSelectElement;
  if (select.value) writeBackups(row, [...backups(row.backups), select.value]);
  select.value = '';
}
function moveBackup(row: TopologyDraft['fallbacks'][number], index: number, direction: number) {
  const entries = backups(row.backups);
  const target = index + direction;
  if (entries[index] && entries[target]) {
    const current = entries[index];
    entries[index] = entries[target];
    entries[target] = current;
    writeBackups(row, entries);
  }
}
const operationOptions = Object.entries(operations).map(([value, label]) => ({ label, value }));
const maxPage = (n: number, size: number) => Math.max(1, Math.ceil(n / size));

watch(filter, () => { devicePage.value = 1; });
watch(() => props.draft.nodes.length, n => { nodePage.value = Math.min(nodePage.value, maxPage(n, nodeSize)); });
watch(() => filtered.value.length, n => { devicePage.value = Math.min(devicePage.value, maxPage(n, deviceSize)); });
watch(() => props.draft.revision, () => { nodePage.value = 1; devicePage.value = 1; });

function addNode() {
  props.draft.nodes.push({ node: '', region: '', capacity: 100, operations: ['GB_RECEIVE'], draining: false });
  nodePage.value = maxPage(props.draft.nodes.length, nodeSize);
}

function addDevice() {
  filter.value = '';
  props.draft.devices.push({ device: '', region: '' });
  devicePage.value = maxPage(props.draft.devices.length, deviceSize);
}
</script>

<template>
  <div class="grid gap-4">
    <Card title="调度策略">
      <template #extra><Tag>草稿基于修订 {{ draft.revision }}</Tag></template>
      <div class="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p class="font-medium">对已分配区域的设备启用新会话调度</p>
          <p class="mt-1 text-sm text-muted-foreground">
            保存后生效。既有会话不迁移，未分配区域的设备沿用原选路。
          </p>
        </div>
        <Switch v-model:checked="draft.dispatchEnabled" :disabled="busy" aria-label="启用区域调度" />
      </div>
      <Alert
        v-if="draft.dispatchEnabled && !live"
        class="mt-3"
        type="warning"
        show-icon
        message="启动调度后，已分配区域的设备如无可用本地或备用节点，新会话将被拒绝。"
      />
    </Card>

    <Card title="区域媒体节点">
      <template #extra>
        <Button :loading="nodeChoicesLoading" :disabled="busy" @click="emit('refreshNodes')">刷新已登记节点</Button>
      </template>
      <p class="mb-3 text-sm text-muted-foreground">
        先选择已登记的 ZLM 节点，再选择区域标签。排空仅拒绝新的区域会话，不会主动中断既有会话。
      </p>
      <Alert v-if="nodeChoicesError" class="mb-3" type="warning" show-icon :message="nodeChoicesError" />
      <p v-else-if="!nodeChoices.length && !nodeChoicesLoading" class="mb-3 text-sm text-muted-foreground">
        暂无已登记节点。请先在流媒体节点管理中登记节点，再刷新。
      </p>
      <Empty v-if="!draft.nodes.length" description="暂无节点策略" />
      <div v-else class="grid gap-3 lg:grid-cols-2">
        <article v-for="{ row, i } in nodeItems" :key="i" class="min-w-0 rounded-md border p-3">
          <div class="grid gap-3 sm:grid-cols-2">
            <label class="grid min-w-0 gap-1"><span>已登记 ZLM 节点</span>
              <select v-model="row.node" :class="selectClass" :disabled="busy || nodeChoicesLoading || Boolean(nodeChoicesError)" @change="row.region = ''">
                <option disabled value="">请选择节点</option>
                <option v-if="row.node && !nodeOptions(row.node).some(option => option.value === row.node)"
                  :value="row.node" disabled>{{ row.node }}（历史节点）</option>
                <option v-for="option in nodeOptions(row.node)" :key="option.value" :value="option.value">{{ option.label }}</option>
              </select>
            </label>
            <label class="grid min-w-0 gap-1"><span>区域标签</span>
              <select v-model="row.region" :class="selectClass" :disabled="busy || !row.node">
                <option disabled value="">请选择区域标签</option>
                <option v-for="option in regions" :key="option.value" :value="option.value">{{ option.label }}</option>
              </select>
            </label>
            <label class="grid min-w-0 gap-1"><span>新会话容量上限</span>
              <InputNumber :value="row.capacity ?? undefined" class="w-full" :min="1" :max="10000" :precision="0" :disabled="busy"
                @update:value="row.capacity = typeof $event === 'number' ? $event : null" />
            </label>
            <label class="flex items-center gap-2"><span>排空</span><Switch v-model:checked="row.draining" :disabled="busy" /></label>
          </div>
          <div class="mt-3 flex flex-wrap items-end justify-between gap-3">
            <div class="grid gap-2">
              <span>支持的媒体能力</span>
              <Checkbox.Group v-model:value="row.operations" class="flex flex-wrap" :options="operationOptions" :disabled="busy" />
            </div>
            <Button danger type="text" :disabled="busy" @click="draft.nodes.splice(i, 1)">移除节点</Button>
          </div>
        </article>
      </div>
      <div class="mt-3 flex flex-wrap justify-between gap-2">
        <Button :disabled="busy || nodeChoicesLoading || Boolean(nodeChoicesError) || !availableNodes || !regions.length || draft.nodes.length >= 128" @click="addNode">添加节点</Button>
        <Pagination
          v-if="draft.nodes.length > nodeSize" v-model:current="nodePage" size="small"
          :page-size="nodeSize" :total="draft.nodes.length" :show-size-changer="false"
        />
      </div>
    </Card>

    <Card title="设备归属">
      <p class="mb-3 text-sm text-muted-foreground">先搜索并选择已纳管设备，再选择归属区域。</p>
      <div class="mb-3 flex flex-wrap items-center justify-between gap-2">
        <Input v-model:value="filter" class="sm:max-w-72" aria-label="筛选设备归属" allow-clear placeholder="按设备 ID 或区域查找" />
        <Button :disabled="busy || !regions.length || draft.devices.length >= 10000" @click="addDevice">添加设备归属</Button>
      </div>
      <Empty v-if="!deviceItems.length" :description="filter ? '未找到匹配的设备' : '暂无设备单独分配区域'" />
      <div v-else class="grid gap-2">
        <div v-for="{ row, i } in deviceItems" :key="i" class="grid items-start gap-2 rounded-md border p-2 sm:grid-cols-[1fr_1fr_auto]">
          <div class="grid min-w-0 gap-1"><span>已纳管设备</span>
            <ManagedDeviceSelect :value="row.device" :assigned="assignedDevices" :disabled="busy"
              @select="selectDevice(row, $event)" />
          </div>
          <label class="grid min-w-0 gap-1"><span>归属区域</span>
            <select v-model="row.region" :class="selectClass" :disabled="busy || !row.device">
              <option disabled value="">请选择区域标签</option>
              <option v-for="option in regions" :key="option.value" :value="option.value">{{ option.label }}</option>
            </select>
          </label>
          <Button danger type="text" class="sm:mt-6" :disabled="busy" @click="draft.devices.splice(i, 1)">移除归属</Button>
        </div>
      </div>
      <Pagination
        v-if="filtered.length > deviceSize" v-model:current="devicePage" class="mt-3" size="small"
        :page-size="deviceSize" :total="filtered.length" :show-size-changer="false"
      />
    </Card>

    <Card title="备用区域">
      <p class="mb-3 text-sm text-muted-foreground">
        本地节点不可选时，按从左到右尝试备用区域；未配置时不跨区域。
      </p>
      <Empty v-if="!draft.fallbacks.length" description="暂无跨区域备用策略" />
      <div v-else class="grid gap-2">
        <div v-for="(row, i) in draft.fallbacks" :key="i" class="grid items-end gap-2 rounded-md border p-2 sm:grid-cols-[1fr_2fr_auto]">
          <label class="grid min-w-0 gap-1"><span>归属区域</span>
            <select v-model="row.region" :class="selectClass" :disabled="busy">
              <option disabled value="">请选择区域标签</option>
              <option v-for="option in regions" :key="option.value" :value="option.value">{{ option.label }}</option>
            </select>
          </label>
          <div class="grid min-w-0 gap-1">
            <span>备用区域优先级</span>
            <ol v-if="backups(row.backups).length" class="grid gap-1">
              <li v-for="(id, index) in backups(row.backups)" :key="id" class="flex flex-wrap items-center gap-1">
                <span class="mr-auto">{{ index + 1 }}. {{ regionTags[id]?.name || id }}</span>
                <Button size="small" :disabled="busy || index === 0" :aria-label="`上移 ${regionTags[id]?.name || id}`"
                  @click="moveBackup(row, index, -1)">上移</Button>
                <Button size="small" :disabled="busy || index + 1 === backups(row.backups).length"
                  :aria-label="`下移 ${regionTags[id]?.name || id}`" @click="moveBackup(row, index, 1)">下移</Button>
                <Button size="small" danger :disabled="busy" :aria-label="`移除 ${regionTags[id]?.name || id}`"
                  @click="writeBackups(row, backups(row.backups).filter(value => value !== id))">移除</Button>
              </li>
            </ol>
            <select :class="selectClass" value="" aria-label="添加备用区域标签"
              :disabled="busy || !row.region || backups(row.backups).length >= 16" @change="chooseBackup(row, $event)">
              <option disabled value="">选择并添加备用区域标签</option>
              <option v-for="option in regions.filter(option => option.value !== row.region && !backups(row.backups).includes(option.value))"
                :key="option.value" :value="option.value">{{ option.label }}</option>
            </select>
          </div>
          <Button danger type="text" :disabled="busy" @click="draft.fallbacks.splice(i, 1)">移除策略</Button>
        </div>
      </div>
      <Button class="mt-3" :disabled="busy || regions.length < 2" @click="draft.fallbacks.push({ region: '', backups: '' })">添加备用策略</Button>
    </Card>

    <Card>
      <Alert v-if="conflict" class="mb-3" type="warning" show-icon
        message="已有其他管理员保存了更新版本。此处草稿仍保留；请先记录所需修改，再载入最新策略。"
      />
      <Alert v-else-if="validationError" class="mb-3" type="warning" show-icon :message="validationError" />
      <div class="flex flex-wrap items-center gap-2">
        <Popconfirm
          placement="topLeft"
          :title="draft.dispatchEnabled ? '保存后，新会话将按此策略调度。确认保存？' : '保存后，已分配设备的新会话沿用原选路。确认保存？'"
          ok-text="确认保存" cancel-text="继续编辑" @confirm="emit('save')"
        >
          <Button type="primary" :loading="busy" :disabled="!dirty || conflict || Boolean(validationError)">保存策略</Button>
        </Popconfirm>
        <Popconfirm
          v-if="dirty && !conflict" title="放弃未保存的草稿？" ok-text="放弃" cancel-text="继续编辑" @confirm="emit('discard')"
        ><Button :disabled="busy">放弃草稿</Button></Popconfirm>
        <Popconfirm
          v-if="conflict" title="载入最新策略将替换本地草稿，是否继续？"
          ok-text="载入最新" cancel-text="保留草稿" @confirm="emit('sync')"
        ><Button :disabled="busy">载入最新策略</Button></Popconfirm>
        <span class="text-sm text-muted-foreground">{{ dirty ? '尚未保存' : '没有待保存的修改' }}</span>
      </div>
    </Card>
  </div>
</template>
