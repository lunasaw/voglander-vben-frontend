<script lang="ts" setup>
import type {
  OnActionClickParams,
  VxeTableGridOptions,
} from '#/adapter/vxe-table';
import type { CascadePlatformApi } from '#/api/cascade/platform';

import { computed, onActivated, onBeforeUnmount, ref } from 'vue';
import { useRouter } from 'vue-router';

import { useAccess } from '@vben/access';
import { Page, useVbenDrawer } from '@vben/common-ui';
import { IconifyIcon, Plus, RotateCw } from '@vben/icons';

import {
  Button,
  Dropdown,
  Menu,
  MenuItem,
  message,
  Modal,
} from 'ant-design-vue';

import { useVbenVxeGrid } from '#/adapter/vxe-table';
import { getCascadeChannelPage } from '#/api/cascade/channel';
import {
  deleteCascadePlatform,
  disableCascadePlatform,
  enableCascadePlatform,
  getCascadePlatformPage,
  refreshCascadeScheduler,
} from '#/api/cascade/platform';
import { useCascadeStatusRefresh } from '#/composables/useCascadeStatusRefresh';
import { $t } from '#/locales';

import {
  usePlatformActions,
  usePlatformColumns,
  usePlatformGridFormSchema,
} from './data';
import Form from './modules/form.vue';
import SubscribeDrawer from './modules/subscribe-drawer.vue';

const { hasAccessByCodes } = useAccess();

type Platform = CascadePlatformApi.CascadePlatformVO;
const router = useRouter();
const canShare = computed(
  () =>
    router.hasRoute('CascadeChannel') &&
    hasAccessByCodes(['Cascade:Channel:List', 'Cascade:Channel:Create']),
);
const actions = computed(() => usePlatformActions());
const commonActions = computed(() =>
  actions.value.filter((a) => ['edit', 'heartbeat'].includes(a.code)),
);
const moreActions = computed(() =>
  actions.value.filter((a) => !['edit', 'heartbeat'].includes(a.code)),
);
const overview = (key: string) => $t(`cascade.platform.overview.${key}`);
const summaries = [
  { key: 'all', icon: 'lucide:server', value: undefined },
  { key: 'online', icon: 'lucide:circle-check', value: 1 },
  { key: 'registering', icon: 'lucide:loader-circle', value: 2 },
  { key: 'failed', icon: 'lucide:circle-alert', value: 3 },
];
const statusFilter = ref<number>();
const pageRows = ref<Platform[]>([]);
const counts = ref<Record<string, number>>({});
let request = 0;
let countRevision = 0;
let countsAt = 0;
let currentKeys = '';
function loadCounts(rows: Platform[], force = false) {
  if (!canShare.value) return;
  const ids = rows
    .map((row) => row.platformId)
    .filter((id): id is string => !!id);
  const keys = ids.join(',');
  if (!force && currentKeys === keys && Date.now() - countsAt < 60_000) return;
  countsAt = Date.now();
  currentKeys = keys;
  const token = ++countRevision;
  counts.value = {};
  // The existing page API exposes one total per target. Bound concurrency
  // and reuse it across the registration poll, never fetch channel bodies in bulk here.
  async function worker() {
    for (;;) {
      const platformId = ids.shift();
      if (!platformId || token !== countRevision || !canShare.value) return;
      try {
        const result = await getCascadeChannelPage({
          platformId,
          page: 1,
          size: 1,
        });
        if (token === countRevision) counts.value[platformId] = result.total;
      } catch {
        // Leave a navigation link rather than claiming there are no mappings.
      }
    }
  }
  for (let i = 0; i < 3; i++) void worker();
}
onBeforeUnmount(() => {
  ++countRevision;
  ++request;
});
onActivated(() => {
  if (pageRows.value.length > 0) loadCounts(pageRows.value, true);
});
function openSharing(platformId?: string) {
  if (!platformId || !canShare.value) return;
  const name = 'CascadeChannel';
  // Vben uses the full URL as its tab key by default. Keep the same channel
  // tab when opening different upstreams so each target's draft survives.
  void router.push({
    name,
    query: { platformId, pageKey: router.resolve({ name }).path },
  });
}
function saved(shareId?: string) {
  onRefresh();
  if (shareId) openSharing(shareId);
}
function filterStatus(value?: number) {
  void gridApi.formApi.setFieldValue('registerStatus', value);
}

// 跟踪正在等待注册结果的平台（启用后等 SSE 回调）
const awaitingRegister = new Set<string>();

const [FormDrawer, formDrawerApi] = useVbenDrawer({
  connectedComponent: Form,
  destroyOnClose: true,
});

const [SubscribeDrawerComp, subscribeDrawerApi] = useVbenDrawer({
  connectedComponent: SubscribeDrawer,
  destroyOnClose: true,
});

const [Grid, gridApi] = useVbenVxeGrid({
  formOptions: {
    schema: usePlatformGridFormSchema(),
    submitOnChange: true,
  },
  gridOptions: {
    columns: usePlatformColumns(onStatusChange, canShare.value),
    cellConfig: { height: 60 },
    height: 'auto',
    keepSource: true,
    proxyConfig: {
      ajax: {
        query: async ({ page }, formValues) => {
          const queryParams: any = {
            page: page.currentPage,
            size: page.pageSize,
            ...formValues,
          };
          const token = ++request;
          const response = await getCascadePlatformPage(queryParams);
          if (token === request) {
            pageRows.value = response.items;
            statusFilter.value = queryParams.registerStatus;
            loadCounts(response.items);
          }
          return response;
        },
      },
      autoLoad: true,
    },
    rowConfig: {
      keyField: 'id',
    },
    scrollX: {
      enabled: true,
    },
    scrollY: {
      enabled: true,
    },
    toolbarConfig: {
      custom: true,
      export: false,
      refresh: { code: 'query' },
      search: true,
      zoom: true,
    },
  } as VxeTableGridOptions<CascadePlatformApi.CascadePlatformVO>,
});

function onActionClick(
  e: OnActionClickParams<CascadePlatformApi.CascadePlatformVO>,
) {
  switch (e.code) {
    case 'delete': {
      onDelete(e.row);
      break;
    }
    case 'heartbeat': {
      onEdit(e.row, true);
      break;
    }
    case 'edit': {
      onEdit(e.row);
      break;
    }
    case 'subscribe': {
      onViewSubscribe(e.row);
      break;
    }
  }
}

/** CellSwitch beforeChange 回调：启用→发注册请求+等待SSE；停用→直接调 API */
async function onStatusChange(
  newStatus: number,
  row: CascadePlatformApi.CascadePlatformVO,
): Promise<boolean> {
  if (!hasAccessByCodes(['Cascade:Platform:Status'])) {
    message.error($t('device.msg.noPermission'));
    return false;
  }
  try {
    if (newStatus === 1) {
      await enableCascadePlatform(row.id as number);
      row.registerStatus = 2;
      awaitingRegister.add(row.platformId as string);
      message.loading({
        content: $t('cascade.platform.msg.registering', [row.platformId]),
        duration: 0,
        key: `reg_${row.platformId}`,
      });
    } else {
      await disableCascadePlatform(row.id as number);
      row.registerStatus = 0;
      if (row.platformId) awaitingRegister.delete(row.platformId);
      message.destroy(`reg_${row.platformId}`);
      message.success($t('cascade.platform.msg.disableSuccess'));
    }
    return true;
  } catch {
    return false;
  }
}

function onViewSubscribe(row: CascadePlatformApi.CascadePlatformVO) {
  subscribeDrawerApi.setData({ platformId: row.platformId }).open();
}

function confirm(content: string, title: string) {
  return new Promise((resolve, reject) => {
    Modal.confirm({
      content,
      onCancel() {
        reject(new Error('已取消'));
      },
      onOk() {
        resolve(true);
      },
      title,
    });
  });
}

function onCreate() {
  if (!hasAccessByCodes(['Cascade:Platform:Create'])) {
    message.error($t('device.msg.noPermission'));
    return;
  }
  formDrawerApi.setData({}).open();
}

function onEdit(row: CascadePlatformApi.CascadePlatformVO, heartbeat = false) {
  if (!hasAccessByCodes(['Cascade:Platform:Edit'])) {
    message.error($t('device.msg.noPermission'));
    return;
  }
  formDrawerApi
    .setData({ row: { ...row, password: undefined }, heartbeat })
    .open();
}

async function onDelete(row: CascadePlatformApi.CascadePlatformVO) {
  if (!hasAccessByCodes(['Cascade:Platform:Delete'])) {
    message.error($t('device.msg.noPermission'));
    return;
  }

  try {
    await confirm(
      $t('cascade.platform.msg.deleteConfirm', [row.platformId]),
      $t('common.delete'),
    );

    message.loading({
      content: $t('ui.actionMessage.deleting', [row.platformId]),
      duration: 0,
      key: 'action_process_msg',
    });

    await deleteCascadePlatform(row.id as number);
    message.success({
      content: $t('ui.actionMessage.deleteSuccess', [row.platformId]),
      key: 'action_process_msg',
    });
    onRefresh();
  } catch (error: any) {
    if (error.message !== '已取消') {
      console.error('删除失败:', error);
    }
  }
}

async function onRefreshScheduler() {
  try {
    await confirm(
      $t('cascade.platform.msg.refreshConfirm'),
      $t('cascade.platform.refreshScheduler'),
    );

    message.loading({
      content: $t('cascade.platform.refreshScheduler'),
      duration: 0,
      key: 'refresh_scheduler_msg',
    });

    await refreshCascadeScheduler();
    message.success({
      content: $t('cascade.platform.msg.refreshSuccess'),
      key: 'refresh_scheduler_msg',
    });
    onRefresh();
  } catch (error: any) {
    if (error.message !== '已取消') {
      console.error('刷新调度失败:', error);
    }
  }
}

function onRefresh() {
  gridApi.query();
}

// 注册状态实时刷新：SSE(cascade.register) 更新对应行 + 可见时 15s 轮询兜底
useCascadeStatusRefresh((platformId, registerStatus) => {
  const rows =
    gridApi.grid?.getData?.() as CascadePlatformApi.CascadePlatformVO[];
  const row = rows?.find((r) => r.platformId === platformId);
  if (row) row.registerStatus = registerStatus;
  const visible = pageRows.value.find((item) => item.platformId === platformId);
  if (visible) visible.registerStatus = registerStatus;

  // 用户主动启用后等待注册结果，SSE 到达时给出提示
  if (awaitingRegister.has(platformId)) {
    if (registerStatus === 1) {
      awaitingRegister.delete(platformId);
      message.success({
        content: $t('cascade.platform.msg.registerSuccess', [platformId]),
        key: `reg_${platformId}`,
      });
    } else if (registerStatus === 3) {
      awaitingRegister.delete(platformId);
      message.error({
        content: $t('cascade.platform.msg.registerFailed', [platformId]),
        key: `reg_${platformId}`,
      });
    }
    // registerStatus === 2 仍在注册中，保持 loading 继续等待
  }
}, onRefresh);
</script>

<template>
  <Page auto-content-height header-class="px-4 py-2">
    <template #title>
      <div class="overview">
        <h1 class="hidden text-lg font-semibold md:block">
          {{ $t('cascade.platform.title') }}
        </h1>
        <div class="metrics">
          <span class="scope">{{ overview('scope') }}</span>
          <button
            v-for="item in summaries"
            :key="item.key"
            type="button"
            :aria-pressed="statusFilter === item.value"
            :class="item.key"
            @click="filterStatus(item.value)"
          >
            <IconifyIcon :icon="item.icon" aria-hidden="true" />
            <span>{{ overview(item.key) }}</span>
            <b>{{
              item.value === undefined
                ? pageRows.length
                : pageRows.filter((r) => r.registerStatus === item.value).length
            }}</b>
          </button>
        </div>
      </div>
    </template>

    <FormDrawer @success="saved" />
    <SubscribeDrawerComp />
    <Grid :table-title="overview('list')">
      <template #address="{ row }">
        <div class="identity">
          <IconifyIcon icon="lucide:server" aria-hidden="true" />
          <div>
            <b><span>{{ row.platformIp }}</span>:{{ row.platformPort }}</b><code>{{ row.platformId }}</code>
          </div>
        </div>
      </template>
      <template #mapped="{ row }">
        <Button
          v-if="canShare && row.platformId"
          size="small"
          type="link"
          @click="openSharing(row.platformId)"
        >
          {{
            counts[row.platformId] === undefined
              ? overview('share')
              : $t('cascade.platform.overview.count', [counts[row.platformId]])
          }}
          <IconifyIcon icon="lucide:chevron-right" aria-hidden="true" />
        </Button>
      </template>
      <template #actions="{ row }">
        <Button
          v-for="a in commonActions"
          :key="a.code"
          type="link"
          size="small"
          @click="onActionClick({ code: a.code, row })"
        >
          {{ a.text }}
        </Button>
        <Dropdown v-if="moreActions.length" :trigger="['click']">
          <Button type="text" size="small" :aria-label="overview('more')">
            <IconifyIcon icon="lucide:ellipsis" />
          </Button>
          <template #overlay>
            <Menu>
              <MenuItem
                v-for="action in moreActions"
                :key="action.code"
                :danger="action.code === 'delete'"
                @click="onActionClick({ code: action.code, row })"
              >
                {{ action.text }}
              </MenuItem>
            </Menu>
          </template>
        </Dropdown>
      </template>
      <template #toolbar-tools>
        <Button type="primary" @click="onCreate">
          <Plus class="size-5" />
          {{ $t('ui.actionTitle.create', [$t('cascade.platform.name')]) }}
        </Button>
        <Button @click="onRefreshScheduler">
          <RotateCw class="size-5" />
          {{ $t('cascade.platform.refreshScheduler') }}
        </Button>
      </template>
    </Grid>
  </Page>
</template>

<style scoped>
.overview,
.metrics,
.metrics button,
.identity {
  display: flex;
  align-items: center;
}

.overview {
  flex-wrap: wrap;
  gap: 10px;
  justify-content: space-between;
}

.metrics {
  flex-wrap: wrap;
  gap: 8px;
}

.scope {
  font-size: 12px;
  color: hsl(var(--muted-foreground));
}

.metrics button {
  gap: 7px;
  padding: 8px 12px;
  font-size: 13px;
  border: 1px solid hsl(var(--border));
  border-radius: var(--radius);
}

.metrics button[aria-pressed='true'],
.metrics button:hover {
  background: hsl(var(--primary) / 6%);
  border-color: hsl(var(--primary) / 35%);
}

.metrics button:focus-visible {
  outline: 2px solid hsl(var(--primary));
}

.metrics b {
  font-size: 19px;
  font-variant-numeric: tabular-nums;
}

.identity > svg,
.metrics svg {
  flex: none;
  width: 18px;
  height: 18px;
  color: hsl(var(--primary));
}

.online svg {
  color: hsl(var(--success));
}

.failed svg {
  color: hsl(var(--destructive));
}

.identity {
  gap: 9px;
  line-height: 1.5;
  text-align: left;
}

.identity code {
  display: block;
  font-size: 12px;
  color: hsl(var(--muted-foreground));
}

@media (max-width: 720px) {
  .metrics {
    display: grid;
    grid-template-columns: auto repeat(4, minmax(0, 1fr));
    gap: 4px;
    width: 100%;
  }

  .metrics button {
    flex-direction: column;
    gap: 0;
    padding: 3px 1px;
    font-size: 12px;
    line-height: 18px;
  }

  .metrics svg {
    display: none;
  }

  .metrics b {
    font-size: 16px;
    line-height: 22px;
  }
}
</style>
