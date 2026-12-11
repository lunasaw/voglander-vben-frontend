<script lang="ts" setup>
import type { ImageApi } from '#/api/image';

import { computed, onBeforeUnmount, onMounted, ref } from 'vue';

import { Alert, Button, Card, Input, Modal, Space, Tag } from 'ant-design-vue';

import {
  getImageCollectionRegionAssignments,
  updateImageCollectionRegionAssignments,
} from '#/api/image';

import { collectionRegionErrorStatus } from '../data';
import CollectionRegionPicker from './CollectionRegionPicker.vue';

const saved = ref<ImageApi.CollectionRegionAssignments>();
const rows = ref<ImageApi.CollectionRegionBinding[]>([]);
const current = ref<ImageApi.CollectionRegionBinding>();
const editing = ref<number>();
const loading = ref(false);
const saving = ref(false);
const problem = ref('');
const success = ref('');
let request: AbortController | undefined;
let disposed = false;

const dirty = computed(() => !!saved.value && JSON.stringify(rows.value) !== JSON.stringify(saved.value.bindings));
function errorNotice(error: unknown, operation: string) {
  const status = collectionRegionErrorStatus(error);
  if (status === 403) return '只有站点管理员可以管理采集行政区划绑定。';
  if (status === 409) return '区划或绑定版本已变化。当前修改保留在页面中；请先核对最新配置，再重新编辑。';
  if (operation === '保存绑定') return '无法确认保存结果。请重新读取绑定，核对服务版本、设备和通道后再确认。';
  return operation + '失败，请检查连接或设备与通道编号是否正确。';
}

function apply(config: ImageApi.CollectionRegionAssignments) {
  saved.value = config;
  rows.value = config.bindings.map((entry) => ({ ...entry }));
  current.value = undefined;
  editing.value = undefined;
}

async function load() {
  if (saving.value) return;
  request?.abort();
  const active = new AbortController();
  request = active;
  loading.value = true;
  success.value = '';
  problem.value = '';
  try {
    const config = await getImageCollectionRegionAssignments(active.signal);
    if (request === active && !disposed) apply(config);
  } catch (error) {
    if (request === active && !active.signal.aborted) problem.value = errorNotice(error, '读取绑定');
  } finally {
    if (request === active) loading.value = false;
  }
}

function reload() {
  if (!dirty.value && !current.value) void load();
  else Modal.confirm({ title: '放弃尚未保存的绑定修改？', onOk: load });
}

function edit(index?: number) {
  editing.value = index;
  const row = index === undefined ? undefined : rows.value[index];
  current.value = row ? { ...row, regionCode: '' } : { channelId: '', deviceId: '', regionCode: '' };
  problem.value = '';
  success.value = '';
}

function choose(region?: ImageApi.CollectionRegionSelection) {
  const row = current.value;
  if (!row) return;
  if (region && (!region.catalogIdentity || region.catalogIdentity !== saved.value?.catalogIdentity || region.regionVersion !== saved.value?.regionVersion)) {
    current.value = { ...row, regionCode: '' };
    problem.value = '区划目录版本已更新，请重新读取绑定后再选区。';
    return;
  }
  current.value = { ...row, regionCode: region?.regionCode ?? '' };
}

function stage() {
  const row = current.value;
  if (!row) return;
  const next = { channelId: row.channelId.trim(), deviceId: row.deviceId.trim(), regionCode: row.regionCode };
  if (!next.deviceId || !next.channelId || !/^\d{6}$/.test(next.regionCode)) {
    problem.value = '请填写已有设备和通道编号，再选择行政区域。';
    return;
  }
  if (rows.value.some((item, index) => index !== editing.value && item.deviceId === next.deviceId && item.channelId === next.channelId)) {
    problem.value = '同一设备和通道只能绑定一个行政区域。';
    return;
  }
  const index = editing.value;
  rows.value = index === undefined ? [...rows.value, next] : rows.value.map((item, i) => i === index ? next : item);
  current.value = undefined;
  editing.value = undefined;
  problem.value = '';
}

function discard(index: number) {
  rows.value = rows.value.filter((_, i) => i !== index);
  editing.value = undefined;
  current.value = undefined;
  success.value = '';
}

async function save() {
  if (saving.value || loading.value || !saved.value || !dirty.value || current.value) return;
  const catalogIdentity = saved.value.catalogIdentity;
  if (rows.value.length && !catalogIdentity?.trim()) {
    problem.value = '当前服务未提供目录身份，请在服务升级后重新读取并确认绑定。';
    return;
  }
  saving.value = true;
  problem.value = '';
  success.value = '';
  try {
    const config = await updateImageCollectionRegionAssignments({
      bindings: rows.value,
      catalogIdentity,
      regionVersion: saved.value.regionVersion,
      revision: saved.value.revision,
    });
    if (!disposed) {
      apply(config);
      success.value = '行政区划绑定已保存';
    }
  } catch (error) {
    if (!disposed) problem.value = errorNotice(error, '保存绑定');
  } finally {
    if (!disposed) saving.value = false;
  }
}

function confirmSave() {
  if (rows.value.length) Modal.confirm({
    title: '确认将所列设备通道绑定到当前目录？',
    content: saved.value?.catalogIdentity ?? '请先刷新并核对目录身份。',
    onOk: save,
  });
  else Modal.confirm({
    title: '清除所有当前采集区划绑定？',
    content: '现有采集任务和历史区划快照不会被删除。未绑定通道将不再出现在按区域创建任务的候选里。',
    okType: 'danger',
    onOk: save,
  });
}

onMounted(load);
onBeforeUnmount(() => {
  disposed = true;
  request?.abort();
});
</script>

<template>
  <Card title="图像采集行政区划绑定" :loading="loading">
    <Space direction="vertical" class="w-full">
      <p class="text-sm">只为已存在的设备通道绑定行政编码。图像采集和天眼共用区划目录；已创建任务继续使用当时的区划。</p>
      <Alert v-if="problem" type="error" show-icon :message="problem" />
      <Alert v-if="success" type="success" show-icon :message="success" />
      <Space wrap>
        <Tag v-if="saved">目录版本：{{ saved.regionVersion }}</Tag>
        <Tag v-if="saved?.source === 'LEGACY'">当前来自部署配置</Tag>
        <Button size="small" :disabled="saving || loading" @click="reload">重新读取</Button>
        <Button v-if="saved" size="small" :disabled="saving || !!current" @click="edit()">添加绑定</Button>
      </Space>
      <div v-if="saved" class="overflow-x-auto">
        <table v-if="rows.length" class="w-full text-left text-sm">
          <thead><tr><th scope="col">设备编号</th><th scope="col">通道编号</th><th scope="col">行政编码</th><th scope="col">操作</th></tr></thead>
          <tbody>
            <tr v-for="(row, index) in rows" :key="JSON.stringify([row.deviceId, row.channelId])">
              <td class="py-2">{{ row.deviceId }}</td><td>{{ row.channelId }}</td><td>{{ row.regionCode }}</td>
              <td>
                <Button size="small" type="link" :disabled="saving || !!current" @click="edit(index)">编辑</Button>
                <Button size="small" type="link" danger :disabled="saving || !!current" @click="discard(index)">移除</Button>
              </td>
            </tr>
          </tbody>
        </table>
        <small v-else>还没有绑定。绑定后，在线通道才会出现在对应区域的采集候选中。</small>
      </div>
      <div v-if="current" class="grid gap-3 rounded border p-3">
        <label for="collection-binding-device">已有设备编号</label>
        <Input id="collection-binding-device" v-model:value="current.deviceId" :maxlength="160" />
        <label for="collection-binding-channel">已有通道编号</label>
        <Input id="collection-binding-channel" v-model:value="current.channelId" :maxlength="160" />
        <CollectionRegionPicker
          :binding-catalog="{ identity: saved?.catalogIdentity }"
          :model-value="current.regionCode && saved ? { regionCode: current.regionCode, regionVersion: saved.regionVersion } : undefined"
          @update:model-value="choose"
        />
        <Space wrap>
          <Button type="primary" @click="stage">暂存绑定</Button>
          <Button @click="current = undefined">取消编辑</Button>
        </Space>
      </div>
      <Button v-if="saved" type="primary" :disabled="!dirty || !!current" :loading="saving" @click="confirmSave">保存绑定</Button>
    </Space>
  </Card>
</template>
