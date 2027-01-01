<script setup lang="ts">
import type { FlowReference } from '#/api/vision/plugin-flows';
import type {
  PluginVersion,
  PluginVersionAction,
} from '#/api/vision/plugin-versions';

import { computed, onBeforeUnmount, onMounted, ref } from 'vue';

import { Alert, Button, Card, Popconfirm, Skeleton, Tag } from 'ant-design-vue';

import {
  getPluginManagementCapability,
  getPluginVersion,
  listPluginVersions,
  pluginVersionAction,
  pluginVersionErrorStatus,
  transitionPluginVersion,
} from '#/api/vision/plugin-versions';

const emit = defineEmits<{
  forbidden: [];
  showReferences: [value: FlowReference];
  writing: [value: boolean];
}>();
const wording = {
  UPLOADED: '已登记',
  VERIFIED: '已校验',
  BUILT: '已构建',
  SELF_TESTED: '已通过自检',
  APPROVED: '已审批',
  PUBLISHED: '已发布',
  REVOKED: '已撤销',
};
const actions = {
  approve: { label: '批准', confirm: '批准这个已通过自检的版本？' },
  publish: { label: '发布', confirm: '将此版本发布为可选的检测插件？' },
  revoke: { label: '撤销发布', confirm: '撤销此版本的发布？' },
};
const items = ref<PluginVersion[]>([]);
const selected = ref<PluginVersion>();
const openVersion = ref<string>();
const loading = ref(false);
const writing = ref(false);
const availability = ref<
  'available' | 'disabled' | 'forbidden' | 'unavailable'
>('unavailable');
const conflict = ref(false);
const error = ref('');
const feedback = ref('');
const busy = computed(() => loading.value || writing.value);
const action = computed(
  () => selected.value && pluginVersionAction(selected.value.state),
);
const keyOf = (item: PluginVersion) =>
  JSON.stringify([item.pluginId, item.version]);

function statusLabel(item: PluginVersion) {
  return wording[item.state] ?? '未知状态';
}

function replaceItem(item: PluginVersion) {
  const key = keyOf(item);
  items.value = items.value.map((old) => (keyOf(old) === key ? item : old));
}

const lifetime = new AbortController();
const { signal } = lifetime;

function deny(status?: number) {
  if (status !== 401 && status !== 403) return false;
  selected.value = undefined;
  openVersion.value = undefined;
  items.value = [];
  error.value = '';
  feedback.value = '';
  availability.value = 'forbidden';
  emit('forbidden');
  return true;
}
async function load() {
  if (busy.value) return;
  loading.value = true;
  selected.value = undefined;
  openVersion.value = undefined;
  error.value = '';
  feedback.value = '';
  conflict.value = false;
  availability.value = 'unavailable';
  try {
    const capability = await getPluginManagementCapability(signal);
    if (signal.aborted) return;
    if (!capability.enabled) {
      items.value = [];
      availability.value = 'disabled';
      return;
    }
    const versions = await listPluginVersions(signal);
    if (signal.aborted) return;
    if (!Array.isArray(versions))
      throw new Error('Invalid plugin-management inventory');
    items.value = versions;
    availability.value = 'available';
  } catch (error_) {
    if (signal.aborted || deny(pluginVersionErrorStatus(error_))) return;
    availability.value = 'unavailable';
    items.value = [];
  } finally {
    loading.value = false;
  }
}

async function inspect(item: PluginVersion) {
  if (busy.value || availability.value !== 'available') return;
  selected.value = undefined;
  error.value = '';
  feedback.value = '';
  conflict.value = false;
  const key = keyOf(item);
  if (openVersion.value === key) {
    openVersion.value = undefined;
    return;
  }
  openVersion.value = key;
  loading.value = true;
  try {
    const fresh = await getPluginVersion(item.pluginId, item.version, signal);
    if (signal.aborted) return;
    replaceItem(fresh);
    selected.value = fresh;
  } catch (error_) {
    if (signal.aborted || deny(pluginVersionErrorStatus(error_))) return;
    error.value = '无法读取该版本。请刷新列表后重试。';
  } finally {
    loading.value = false;
  }
}

async function apply(transition: PluginVersionAction) {
  if (
    busy.value ||
    conflict.value ||
    !selected.value ||
    action.value !== transition
  )
    return;
  const target = selected.value;
  writing.value = true;
  emit('writing', true);
  error.value = '';
  feedback.value = '';
  try {
    const fresh = await transitionPluginVersion(target, transition, signal);
    if (signal.aborted) return;
    replaceItem(fresh);
    selected.value = fresh;
    feedback.value = `服务端状态：${statusLabel(fresh)}。`;
  } catch (error_) {
    if (signal.aborted) return;
    const status = pluginVersionErrorStatus(error_);
    // A denied version change need not revoke inventory access.
    if (status === 401) {
      deny(status);
      return;
    }
    conflict.value = true;
    if (status === 409) error.value = '版本状态已变化，请刷新列表再操作。';
    else
      error.value =
        status === 403
          ? '当前账号没有此操作权限，操作未完成。'
          : '未能确认操作结果，请刷新列表核对服务端状态。';
  } finally {
    writing.value = false;
    if (!signal.aborted) emit('writing', false);
  }
}

// The parent mounts a fresh registry on each entry, including KeepAlive returns.
onBeforeUnmount(() => lifetime.abort());
onMounted(load);
</script>

<template>
  <Card title="Python 插件" data-testid="python-plugin-registry">
    <template #extra>
      <Button :loading="loading" :disabled="writing" @click="load">
        刷新插件
      </Button>
    </template>
    <p class="text-sm text-muted-foreground">
      管理插件版本及检测类型。发布后仍需安装受信任的运行实例，才能在任务中使用。
    </p>
    <Skeleton v-if="loading && availability !== 'available'" active />
    <Alert
      v-else-if="availability !== 'available'"
      :message="
        availability === 'disabled'
          ? 'Python 插件管理未开启'
          : availability === 'forbidden'
            ? '仅站点管理员可管理 Python 插件'
            : '暂时无法读取 Python 插件'
      "
      type="info"
      show-icon
    />
    <template v-else>
      <div class="my-3 flex flex-wrap items-center gap-2">
        <Button disabled>导入 ZIP</Button>
        <span class="text-xs text-muted-foreground">
          受审制品上传尚未接入，暂不支持导入；不接受 URL 或直接执行脚本。
        </span>
      </div>
      <Alert v-if="error" :message="error" type="warning" show-icon />
      <p v-if="feedback" class="mt-2 text-sm" role="status">{{ feedback }}</p>
      <p v-if="!items.length" class="mt-3 text-sm text-muted-foreground">
        尚无已登记版本。
      </p>
      <ul v-else class="plugin-list" aria-label="Python 插件版本">
        <li v-for="item in items" :key="keyOf(item)">
          <div class="version-row">
            <div class="min-w-0">
              <span class="font-medium">{{ item.pluginId }}</span>
              <span class="ml-2 text-xs text-muted-foreground">{{
                item.version
              }}</span>
            </div>
            <Tag :color="item.state === 'PUBLISHED' ? 'success' : 'default'">
              {{ statusLabel(item) }}
            </Tag>
            <button
              type="button"
              class="version-toggle"
              :aria-expanded="openVersion === keyOf(item)"
              :disabled="busy"
              @click="inspect(item)"
            >
              {{ openVersion === keyOf(item) ? '收起' : '查看版本' }}
            </button>
          </div>
          <section
            v-if="selected && keyOf(selected) === keyOf(item)"
            class="version-detail"
          >
            <dl>
              <dt>检测类型</dt>
              <dd>{{ selected.profiles.join('、') || '—' }}</dd>
              <dt>制品 SHA-256</dt>
              <dd>
                <code>{{ selected.zipSha256 }}</code>
              </dd>
              <dt>清单 SHA-256</dt>
              <dd>
                <code>{{ selected.manifestSha256 }}</code>
              </dd>
              <dt>校验与自检</dt>
              <dd>
                {{ statusLabel(selected) }} ·
                目前只提供服务器状态，未提供报告明细。
              </dd>
            </dl>
            <Button
              class="mr-2"
              :disabled="busy"
              @click="
                emit('showReferences', {
                  pluginId: selected.pluginId,
                  version: selected.version,
                })
              "
            >
              查看关联任务
            </Button>
            <Popconfirm
              v-if="action"
              :title="actions[action].confirm"
              ok-text="确认"
              cancel-text="取消"
              :disabled="busy || conflict"
              @confirm="action && apply(action)"
            >
              <Button
                :danger="action === 'revoke'"
                :disabled="busy || conflict"
                :loading="writing"
              >
                {{ actions[action].label }}
              </Button>
            </Popconfirm>
          </section>
          <p
            v-else-if="openVersion === keyOf(item) && loading"
            class="text-sm text-muted-foreground"
          >
            正在读取版本…
          </p>
        </li>
      </ul>
    </template>
  </Card>
</template>

<style scoped>
.plugin-list {
  padding: 0;
  margin-top: 12px;
  list-style: none;
}

.plugin-list > li {
  border-top: 1px solid hsl(var(--border));
}

.version-row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 10px;
  align-items: center;
  padding-block: 10px;
  overflow-wrap: anywhere;
}

.version-toggle {
  padding: 3px 6px;
  margin-inline-start: auto;
  color: hsl(var(--primary));
  border-radius: 6px;
}

.version-toggle:focus-visible {
  outline: 2px solid hsl(var(--ring));
}

.version-detail {
  padding: 5px 0 12px;
  font-size: 13px;
  overflow-wrap: anywhere;
}

.version-detail dl {
  display: grid;
  grid-template-columns: max-content minmax(0, 1fr);
  gap: 5px 12px;
  margin-bottom: 10px;
}

.version-detail dt {
  color: hsl(var(--muted-foreground));
}

.version-detail dd {
  margin: 0;
}
</style>
