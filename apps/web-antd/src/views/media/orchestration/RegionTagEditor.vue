<script setup lang="ts">
import type { RegionTags } from './region-tags';

import { computed, nextTick, ref, watch } from 'vue';
import { Alert, Button, Card, Empty, Input, Pagination, Popconfirm, Switch, Tag } from 'ant-design-vue';

import { newRegionId } from './region-tags';

const props = defineProps<{
  busy: boolean;
  conflict: boolean;
  dirty: boolean;
  draft: RegionTags;
  error?: string;
  published: RegionTags;
  referenced: ReadonlySet<string>;
  revision: number;
  validationError?: string;
}>();
const emit = defineEmits<{ discard: []; save: []; sync: [] }>();
const search = ref('');
const page = ref(1);
const pageSize = 20;
const added = ref<string[]>([]);
const rows = computed(() => {
  const query = search.value.trim().toLocaleLowerCase();
  const pending = new Map(added.value.map((id, index) => [id, index]));
  return Object.entries(props.draft)
    .filter(([id, tag]) => !query || id.toLocaleLowerCase().includes(query) || tag.name.toLocaleLowerCase().includes(query))
    .sort(([a, first], [b, second]) => {
      if (pending.has(a) || pending.has(b)) return (pending.get(b) ?? -1) - (pending.get(a) ?? -1);
      return first.name.localeCompare(second.name, 'zh-CN') || a.localeCompare(b);
    });
});
const pageRows = computed(() => rows.value.slice((page.value - 1) * pageSize, page.value * pageSize));
watch(search, () => { page.value = 1; });
watch(() => props.revision, () => { added.value = []; page.value = 1; });
watch(() => rows.value.length, n => { page.value = Math.min(page.value, Math.max(1, Math.ceil(n / pageSize))); });

async function add() {
  if (props.busy || props.conflict) return;
  let id = newRegionId();
  while (Object.hasOwn(props.draft, id)) id = newRegionId();
  props.draft[id] = { name: '', active: true };
  added.value.push(id);
  search.value = '';
  page.value = 1;
  await nextTick();
  document.getElementById(`tag-name-${id}`)?.focus();
}
</script>

<template>
  <Card title="区域标签">
    <template #extra><Tag>草稿基于修订 {{ revision }}</Tag></template>
    <p class="mb-3 text-sm text-muted-foreground">
      此处单独维护标签，节点和设备在策略内选择。名称可以修改，已有归属不变；移除引用后才可停用标签。
    </p>
    <div class="mb-3 flex flex-wrap gap-2">
      <Input v-model:value="search" aria-label="查找区域标签" class="sm:max-w-72" allow-clear placeholder="按名称或 ID 查找" />
      <Button :disabled="busy || conflict" @click="add">新建标签</Button>
    </div>
    <Empty v-if="!pageRows.length" :description="search ? '未找到匹配的标签' : '暂无区域标签'" />
    <div v-else class="grid gap-2">
      <div v-for="[id, tag] in pageRows" :key="id"
        class="grid items-center gap-2 rounded-md border p-2 sm:grid-cols-[minmax(14rem,1fr)_minmax(9rem,auto)_auto]">
        <label class="grid min-w-0 gap-1">
          <span class="text-sm font-medium">标签名称</span>
          <Input :id="`tag-name-${id}`" v-model:value="tag.name" :disabled="busy || conflict" placeholder="例如：华北" />
          <code class="break-all text-xs text-muted-foreground">{{ id }}</code>
        </label>
        <div class="flex flex-wrap items-center gap-2">
          <Switch v-model:checked="tag.active" :disabled="busy || conflict || (referenced.has(id) && tag.active)"
            :aria-label="`启用区域标签 ${tag.name || id}`" />
          <span class="text-sm">{{ tag.active ? '已启用' : '已停用' }}</span>
          <Tag v-if="referenced.has(id)" color="processing">使用中</Tag>
        </div>
        <Button v-if="!Object.hasOwn(published, id)" danger type="text" :disabled="busy || conflict"
          @click="delete draft[id]">移除新标签</Button>
      </div>
    </div>
    <Pagination v-if="rows.length > pageSize" v-model:current="page" class="mt-3" size="small"
      :page-size="pageSize" :total="rows.length" :show-size-changer="false" />
    <Alert v-if="conflict" class="mt-3" type="warning" show-icon
      message="已有其他管理员更新了区域策略。标签草稿仍保留；请先记录修改，再载入最新版本。" />
    <Alert v-else-if="error || (dirty && validationError)" class="mt-3" type="warning" show-icon
      :message="error || validationError" />
    <div class="mt-3 flex flex-wrap items-center gap-2" aria-live="polite">
      <Button type="primary" :loading="busy" :disabled="!dirty || conflict || Boolean(validationError)" @click="emit('save')">
        保存区域标签
      </Button>
      <Popconfirm v-if="dirty && !conflict" title="放弃未保存的区域标签？" ok-text="放弃" cancel-text="继续编辑"
        @confirm="emit('discard')"><Button :disabled="busy">放弃标签草稿</Button></Popconfirm>
      <Popconfirm v-if="conflict" title="载入最新版本将替换标签草稿，是否继续？" ok-text="载入最新" cancel-text="保留草稿"
        @confirm="emit('sync')"><Button :disabled="busy">载入最新版本</Button></Popconfirm>
      <span class="text-sm text-muted-foreground">{{ dirty ? '尚未保存' : '没有待保存的修改' }}</span>
    </div>
  </Card>
</template>
