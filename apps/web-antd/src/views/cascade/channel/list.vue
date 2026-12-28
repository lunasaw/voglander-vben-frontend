<script lang="ts" setup>
import type {
  OnActionClickParams,
  VxeTableGridOptions,
} from '#/adapter/vxe-table';
import type { CascadeChannelApi } from '#/api/cascade/channel';

import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';

import { useAccess } from '@vben/access';
import { Page, useVbenDrawer } from '@vben/common-ui';
import { IconifyIcon, Link2, Plus } from '@vben/icons';

import {
  Alert,
  Button,
  Checkbox,
  Empty,
  Input,
  message,
  Modal,
  Pagination,
  Select,
  Spin,
  Tag,
} from 'ant-design-vue';

import { useVbenVxeGrid } from '#/adapter/vxe-table';
import {
  deleteCascadeChannel,
  getCascadeChannelPage,
} from '#/api/cascade/channel';
import { getCascadePlatformPage } from '#/api/cascade/platform';
import { $t } from '#/locales';

import PlatformForm from '../platform/modules/form.vue';
import { useChannelColumns, useChannelGridFormSchema } from './data';
import BatchBindForm from './modules/batch-bind-form.vue';
import Form from './modules/form.vue';
import { isPublishedChannelId } from './source-picker';
import { shareText as tr, useSharing } from './use-sharing';

const { hasAccessByCodes } = useAccess();

const route = useRoute();
const router = useRouter();
const w = useSharing();
const allowSharing = computed(() =>
  hasAccessByCodes(['Cascade:Channel:List', 'Cascade:Channel:Create']),
);
const targetState = computed(
  () =>
    ['offline', 'online', 'registering', 'failed'][
      w.target?.registerStatus ?? -1
    ],
);
const formText = (key: string) => $t(`cascade.channel.form.${key}`);
const deviceOptions = computed(() =>
  w.devices.items.map((item) => ({
    label: [item.name, item.deviceId].filter(Boolean).join(' · '),
    value: item.deviceId,
  })),
);
const mayDelete = computed(() => hasAccessByCodes(['Cascade:Channel:Delete']));
const mayEdit = computed(() => hasAccessByCodes(['Cascade:Channel:Edit']));
const mayConfigure = computed(
  () =>
    router.hasRoute('CascadePlatform') &&
    hasAccessByCodes(['Cascade:Platform:Edit']),
);
const shareRoot = ref<HTMLElement>();
watch(shareRoot, (el) => {
  w.panel = el;
});
watch(
  () => route.query.platformId,
  (id) => {
    if (
      route.name !== 'CascadeChannel' ||
      !allowSharing.value ||
      typeof id !== 'string' ||
      !id
    )
      return;
    if (!w.open) w.start(id);
    else if (w.requested !== id) void w.select(id);
  },
  { immediate: true },
);

function changeTarget(value: unknown) {
  if (w.saving || typeof value !== 'string') return;
  void w.select(value);
  void router.replace({
    name: 'CascadeChannel',
    query: { ...route.query, platformId: value, pageKey: route.path },
  });
}
function ledger() {
  w.leave();
  if (route.query.platformId) void router.replace({ name: 'CascadeChannel' });
  void loadPlatformOptions();
}
function showPlatforms() {
  void router.push({ name: 'CascadePlatform' });
}
const [TargetDrawer, targetDrawerApi] = useVbenDrawer({
  connectedComponent: PlatformForm,
  destroyOnClose: true,
});
function editTarget() {
  if (!mayConfigure.value || w.saving || w.target?.id === undefined) return;
  targetDrawerApi.setData({ row: w.target }).open();
}
function reloadTarget() {
  if (w.open && w.targetId) w.start(w.targetId);
}
function shareImport() {
  if (!w.canAdd || !w.targetId || !w.ready) return;
  batchBindDrawerApi
    .setData({
      platformOptions: [{ label: w.targetId, value: w.targetId }],
      platformId: w.targetId,
    })
    .open();
}

// 平台选项列表（用于筛选和表单）
const platformOptions = ref<Array<{ label: string; value: string }>>([]);

const [FormDrawer, formDrawerApi] = useVbenDrawer({
  connectedComponent: Form,
  destroyOnClose: true,
});

const [BatchBindDrawer, batchBindDrawerApi] = useVbenDrawer({
  connectedComponent: BatchBindForm,
  destroyOnClose: true,
});

const [Grid, gridApi] = useVbenVxeGrid({
  formOptions: {
    schema: useChannelGridFormSchema(platformOptions.value),
    submitOnChange: true,
  },
  gridOptions: {
    columns: useChannelColumns(onActionClick),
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
          return await getCascadeChannelPage(queryParams);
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
  } as VxeTableGridOptions<CascadeChannelApi.CascadeChannelVO>,
});

// 加载平台选项
async function loadPlatformOptions() {
  try {
    const result = await getCascadePlatformPage({
      page: 1,
      size: 1000,
      enabled: 1, // 只加载已启用的平台
    });
    platformOptions.value.splice(
      0,
      platformOptions.value.length,
      ...result.items.map((item) => ({
        label: item.platformId || '',
        value: item.platformId || '',
      })),
    );
  } catch (error) {
    console.error('加载平台选项失败:', error);
  }
}

onMounted(() => {
  if (!w.open) void loadPlatformOptions();
});

function onActionClick(
  e: OnActionClickParams<CascadeChannelApi.CascadeChannelVO>,
) {
  switch (e.code) {
    case 'delete': {
      onDelete(e.row);
      break;
    }
    case 'edit': {
      onEdit(e.row);
      break;
    }
  }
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
  if (!hasAccessByCodes(['Cascade:Channel:Create'])) {
    message.error($t('device.msg.noPermission'));
    return;
  }
  formDrawerApi.setData({}).open();
}

function onBatchBind() {
  if (!hasAccessByCodes(['Cascade:Channel:Create'])) {
    message.error($t('device.msg.noPermission'));
    return;
  }
  batchBindDrawerApi.setData({ platformOptions: platformOptions.value }).open();
}

function onEdit(row: CascadeChannelApi.CascadeChannelVO) {
  if (!hasAccessByCodes(['Cascade:Channel:Edit'])) {
    message.error($t('device.msg.noPermission'));
    return;
  }
  formDrawerApi.setData({ ...row }).open();
}

async function onDelete(row: CascadeChannelApi.CascadeChannelVO) {
  if (!hasAccessByCodes(['Cascade:Channel:Delete'])) {
    message.error($t('device.msg.noPermission'));
    return;
  }

  try {
    await confirm(
      $t('cascade.channel.msg.deleteConfirm', [
        row.cascadeName || row.cascadeChannelId,
      ]),
      $t('common.delete'),
    );

    message.loading({
      content: $t('ui.actionMessage.deleting', [
        row.cascadeName || row.cascadeChannelId,
      ]),
      duration: 0,
      key: 'action_process_msg',
    });

    if (
      !mayDelete.value ||
      row.id === undefined ||
      (w.open && w.targetId !== row.platformId)
    ) {
      message.destroy('action_process_msg');
      message.error($t('device.msg.noPermission'));
      return;
    }
    const removed = await deleteCascadeChannel(row.id);
    if (removed === false) {
      message.error({ content: tr('removeFailed'), key: 'action_process_msg' });
      return;
    }
    message.success({
      content: $t('ui.actionMessage.deleteSuccess', [
        row.cascadeName || row.cascadeChannelId,
      ]),
      key: 'action_process_msg',
    });
    onRefresh();
  } catch (error: any) {
    if (error.message !== '已取消') {
      console.error('删除失败:', error);
    }
  }
}

function onRefresh() {
  if (w.open) {
    w.notice = '';
    w.resultError = '';
    void w.refresh();
  } else gridApi.query();
}
</script>

<template>
  <Page :auto-content-height="!w.open" header-class="px-4 py-2">
    <template #title>
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h1 class="text-lg font-semibold">
          {{ w.open ? tr('title') : $t('cascade.channel.title') }}
        </h1>
        <div class="flex flex-wrap gap-2">
          <Button v-if="w.open" :disabled="w.saving" @click="ledger">
            {{ tr('ledger') }}
          </Button>
          <Button
            v-if="!w.open && allowSharing"
            type="primary"
            @click="w.start()"
          >
            <IconifyIcon icon="lucide:network" />{{ tr('title') }}
          </Button>
          <Button
            v-if="router.hasRoute('CascadePlatform')"
            :disabled="w.saving"
            @click="showPlatforms"
          >
            {{ $t('cascade.platform.name') }}
          </Button>
        </div>
      </div>
    </template>

    <TargetDrawer @success="reloadTarget" />
    <FormDrawer @success="onRefresh" />
    <BatchBindDrawer @success="onRefresh" />
    <div v-if="w.open" ref="shareRoot" class="share">
      <section class="box target">
        <IconifyIcon class="symbol" icon="lucide:server" aria-hidden="true" />
        <label for="share-platform">{{ tr('target') }}</label>
        <Select
          id="share-platform"
          show-search
          :filter-option="false"
          :value="w.targetId || undefined"
          :options="w.options"
          :disabled="w.saving"
          :loading="w.targets.loading || w.finding"
          :placeholder="formText('choosePlatform')"
          @search="w.targets.search"
          @change="changeTarget"
        />
        <Button v-if="w.targets.failed" type="link" @click="w.targets.retry">
          {{ formText('retryPlatforms') }}
        </Button>
        <Button
          v-else-if="w.targets.hasMore"
          type="link"
          @click="w.targets.more"
        >
          {{ formText('morePlatforms') }}
        </Button>
        <template v-if="w.target">
          <span class="text-muted-foreground">{{ w.target.platformIp }}:{{ w.target.platformPort }}</span>
          <Tag v-if="w.target.enabled === 0">
            {{ formText('platformDisabled') }}
          </Tag>
          <Tag
            v-if="targetState"
            :color="
              ['default', 'success', 'processing', 'error'][
                w.target.registerStatus!
              ]
            "
          >
            {{ $t(`cascade.platform.registerStatus.${targetState}`) }}
          </Tag>
          <Button
            v-if="mayConfigure && w.target.id !== undefined"
            type="link"
            :disabled="w.saving"
            @click="editTarget"
          >
            {{ tr('configure') }}
          </Button>
          <Button
            class="ml-auto"
            :disabled="w.busy || w.saving"
            @click="w.refresh()"
          >
            <IconifyIcon icon="lucide:refresh-cw" />{{ tr('refresh') }}
          </Button>
          <Button v-if="w.canAdd" :disabled="!w.ready" @click="shareImport">
            <Link2 class="size-4" />{{ tr('import') }}
          </Button>
        </template>
      </section>
      <Alert
        v-if="w.targetFailed"
        type="error"
        show-icon
        :message="tr('missing', w.requested)"
      >
        <template #action>
          <Button size="small" @click="w.select(w.requested)">
            {{ tr('retry') }}
          </Button>
        </template>
      </Alert>
      <section v-else-if="!w.target" class="box empty">
        <Spin v-if="w.finding || w.targets.loading" />
        <Empty
          v-else
          :description="
            w.options.length ? tr('choose') : formText('noPlatforms')
          "
        />
      </section>
      <template v-else>
        <Alert
          v-if="
            w.target.enabled === 0 || (targetState && targetState !== 'online')
          "
          type="info"
          show-icon
          :message="tr(w.target.enabled === 0 ? 'disabled' : 'offline')"
        />
        <Alert v-if="w.notice" type="info" show-icon :message="w.notice" />
        <Alert
          v-if="w.resultError && !w.mapFailed"
          type="warning"
          show-icon
          :message="w.resultError"
        />
        <Alert
          v-if="w.mapFailed"
          type="error"
          show-icon
          :message="w.resultError || tr('mapFailed')"
        >
          <template #action>
            <Button size="small" @click="w.refresh()">
              {{ tr('retry') }}
            </Button>
          </template>
        </Alert>
        <div v-if="w.canBrowse" class="switcher">
          <Button
            :type="w.side === 'source' ? 'primary' : 'default'"
            @click="w.side = 'source'"
          >
            {{ formText('channel') }}
          </Button>
          <Button
            :type="w.side === 'list' ? 'primary' : 'default'"
            @click="w.side = 'list'"
          >
            {{ tr('list') }} · {{ w.pending.size }}
          </Button>
        </div>
        <div class="panes" :class="{ single: !w.canBrowse }">
          <section
            v-if="w.canBrowse"
            class="box"
            data-pane="source"
            :class="{ away: w.side !== 'source' }"
          >
            <header>
              <h2>
                <IconifyIcon icon="lucide:cctv" />{{ formText('channel') }}
                <small>{{ tr('page', w.visible.length) }}</small>
              </h2>
              <Button
                v-if="w.canAdd"
                type="link"
                size="small"
                :disabled="!w.visible.some(w.eligible)"
                @click="w.selectPage"
              >
                {{ tr('selectPage') }}
              </Button>
            </header>
            <div class="filters">
              <Select
                :value="w.selectedDevice"
                :options="deviceOptions"
                show-search
                allow-clear
                :filter-option="false"
                :aria-label="formText('device')"
                :placeholder="tr('allDevices')"
                :loading="w.devices.loading"
                @change="w.device"
                @search="w.devices.search"
              />
              <Input
                :value="w.keyword"
                allow-clear
                :aria-label="tr('search')"
                :placeholder="tr('search')"
                @update:value="w.search"
              />
              <Button
                v-if="w.devices.failed"
                size="small"
                type="link"
                @click="w.devices.retry"
              >
                {{ formText('retryDevices') }}
              </Button>
              <Button
                v-else-if="w.devices.hasMore"
                size="small"
                type="link"
                @click="w.devices.more"
              >
                {{ formText('moreDevices') }}
              </Button>
              <Checkbox v-model:checked="w.onlyNew" :disabled="!w.ready">
                {{ tr('onlyNew') }}
              </Checkbox>
              <Button
                v-if="w.selectedDevice || w.keyword || w.onlyNew"
                type="link"
                size="small"
                @click="w.resetSearch"
              >
                {{ tr('reset') }}
              </Button>
            </div>
            <div v-if="w.sourceBusy" class="empty"><Spin /></div>
            <div v-else-if="w.sourceFailed" class="empty">
              <Button @click="w.loadSource(w.sourcePage)">
                {{ formText('retryChannels') }}
              </Button>
            </div>
            <div v-else-if="!w.visible.length" class="empty">
              {{ w.onlyNew ? tr('noneOnPage') : formText('noChannels') }}
            </div>
            <template v-else>
              <div
                v-for="row in w.visible"
                :key="row.id"
                class="entry"
                :data-code="row.channelId"
                :class="{
                  picked:
                    w.pending.get(row.channelId)?.deviceId === row.deviceId,
                  focused: w.focusId === row.channelId,
                }"
              >
                <Checkbox
                  v-if="w.canAdd"
                  :aria-label="tr('select', row.name || row.channelId)"
                  :checked="
                    w.lookup.local.has(row.channelId) ||
                    w.pending.get(row.channelId)?.deviceId === row.deviceId
                  "
                  :disabled="!w.eligible(row)"
                  @change="w.mark(row, $event.target.checked === true)"
                />
                <div class="source-name">
                  <b>{{ row.name || formText('channel') }}</b>
                  <code>{{ row.channelId }}</code>
                  <small>{{ row.deviceId }}</small>
                  <small
                    v-if="!isPublishedChannelId(row.channelId)"
                    class="text-destructive"
                    >{{ formText('invalidChannel') }}</small>
                </div>
                <small :class="{ online: row.status === 1 }">{{
                  row.statusName
                }}</small>
                <span v-if="w.busy || w.mapFailed" class="tag">—</span>
                <Button
                  v-else-if="
                    w.conflict(row.channelId) || w.pending.has(row.channelId)
                  "
                  size="small"
                  type="link"
                  @click="w.showMapping(row.channelId)"
                >
                  {{
                    tr(
                      w.lookup.local.has(row.channelId)
                        ? 'mapped'
                        : w.lookup.published.has(row.channelId)
                          ? 'taken'
                          : 'pending',
                    )
                  }}
                  →
                </Button>
                <span v-else class="tag">{{ tr('unmapped') }}</span>
              </div>
            </template>
            <div v-if="w.total > w.pageSize" class="pager">
              <Pagination
                simple
                :current="w.sourcePage"
                :total="w.total"
                :page-size="w.pageSize"
                :show-size-changer="false"
                @change="w.loadSource"
              />
            </div>
            <div v-if="w.canAdd" class="narrow-actions">
              <Button type="primary" @click="w.side = 'list'">
                {{ tr('inspect', w.pending.size) }}
              </Button>
            </div>
          </section>
          <section
            class="box"
            data-pane="list"
            :class="{ away: w.canBrowse && w.side !== 'list' }"
          >
            <header>
              <h2><IconifyIcon icon="lucide:list-checks" />{{ tr('list') }}</h2>
              <small>{{ tr('derive') }}</small>
            </header>
            <template v-if="w.canAdd && w.canBrowse">
              <div class="group pending" aria-live="polite">
                <b>{{ tr('pending') }} · {{ w.pending.size }}</b>
                <Button
                  type="link"
                  size="small"
                  :disabled="!w.pending.size || w.saving"
                  @click="w.pending.clear()"
                >
                  {{ tr('clear') }}
                </Button>
              </div>
              <div v-if="!w.pending.size" class="empty">{{ tr('hint') }}</div>
              <div v-else class="picked-list">
                <div
                  v-for="item in w.picks"
                  :key="item.channelId"
                  class="entry"
                  :data-code="item.channelId"
                  :class="{ focused: w.focusId === item.channelId }"
                >
                  <button
                    type="button"
                    class="locate"
                    @click="w.locate(item.channelId, item.deviceId)"
                  >
                    <b>{{ item.name || formText('channel') }}</b><code>{{ item.channelId }}</code>
                    <small
                      v-if="w.conflict(item.channelId)"
                      class="text-destructive"
                      >{{ formText('duplicate') }}</small>
                  </button>
                  <Button
                    type="text"
                    :disabled="w.saving"
                    :aria-label="tr('undo', item.name || item.channelId)"
                    @click="w.pending.delete(item.channelId)"
                  >
                    <IconifyIcon icon="lucide:x" />
                  </Button>
                </div>
              </div>
              <div class="submit">
                <span>{{ tr('mapped') }}
                  <b>{{
                    w.busy || w.mapFailed ? '—' : w.mappings.length
                  }}</b></span>
                <Button
                  type="primary"
                  :loading="w.saving"
                  :disabled="!w.canSubmit"
                  @click="w.submit"
                >
                  {{ tr('confirm', w.pending.size) }}
                </Button>
              </div>
            </template>
            <div class="group">
              <b>{{ tr('mapped') }} ·
                {{ w.busy || w.mapFailed ? '—' : w.mappings.length }}</b>
              <small>{{ tr('localOnly') }}</small>
            </div>
            <div v-if="w.busy" class="empty"><Spin /></div>
            <template v-else-if="!w.mapFailed">
              <div v-if="!w.mappings.length" class="empty">
                {{ tr('noMappings') }}
              </div>
              <div
                v-for="item in w.mappedSlice"
                :key="item.id"
                class="entry"
                :data-code="item.localChannelId"
                :class="{
                  focused:
                    w.focusId &&
                    (w.focusId === item.localChannelId ||
                      w.focusId === item.cascadeChannelId),
                }"
              >
                <button
                  type="button"
                  class="locate"
                  :disabled="!w.canBrowse"
                  @click="w.locate(item.localChannelId, item.localDeviceId)"
                >
                  <b>{{ item.cascadeName || formText('channel') }}</b>
                  <code>{{ item.localChannelId
                    }}<template
                      v-if="item.cascadeChannelId !== item.localChannelId"
                    >
                      → {{ item.cascadeChannelId }}</template></code>
                </button>
                <Button
                  v-if="mayEdit"
                  type="link"
                  size="small"
                  :disabled="!w.ready"
                  @click="onEdit(item)"
                >
                  {{ $t('common.edit') }}
                </Button>
                <Button
                  v-if="mayDelete"
                  type="link"
                  danger
                  size="small"
                  :disabled="!w.ready"
                  @click="onDelete(item)"
                >
                  {{ tr('remove') }}
                </Button>
              </div>
              <div v-if="w.mappings.length > w.pageSize" class="pager">
                <Pagination
                  v-model:current="w.mappedPage"
                  simple
                  :total="w.mappings.length"
                  :page-size="w.pageSize"
                  :show-size-changer="false"
                />
              </div>
            </template>
          </section>
        </div>
      </template>
    </div>
    <Grid v-else :table-title="tr('ledger')">
      <template #toolbar-tools>
        <Button type="primary" @click="onCreate">
          <Plus class="size-5" />
          {{ $t('ui.actionTitle.create', [$t('cascade.channel.name')]) }}
        </Button>
        <Button class="ml-2" @click="onBatchBind">
          <Link2 class="size-5" />
          {{ $t('cascade.channel.batchBind.title') }}
        </Button>
      </template>
    </Grid>
  </Page>
</template>

<style scoped>
.share {
  display: grid;
  gap: 14px;
  font-size: 14px;
  overflow-wrap: anywhere;
}

.box {
  min-width: 0;
  overflow: hidden;
  background: hsl(var(--card));
  border: 1px solid hsl(var(--border));
  border-radius: calc(var(--radius) + 3px);
}

.target,
.filters,
header,
h2,
.entry,
.group,
.pager,
.submit {
  display: flex;
  gap: 10px;
  align-items: center;
}

.target,
.filters,
header,
.group,
.submit {
  flex-wrap: wrap;
}

.target,
header,
.filters,
.submit {
  padding: 14px 18px;
}

.target .ant-select {
  width: min(100%, 345px);
}

.target .symbol,
h2 svg {
  flex: none;
  font-size: 19px;
  color: hsl(var(--primary));
}

.panes {
  display: grid;
  grid-template-columns: minmax(0, 1.18fr) minmax(0, 1fr);
  gap: 14px;
  align-items: start;
}

.panes.single {
  grid-template-columns: 1fr;
}

header,
.group,
.submit {
  justify-content: space-between;
}

header {
  min-height: 58px;
  border-bottom: 1px solid hsl(var(--border));
}

h2 {
  margin: 0;
  font-size: 16px;
  font-weight: 600;
}

small,
.tag,
.entry code,
.empty {
  font-size: 12px;
  font-weight: 400;
  color: hsl(var(--muted-foreground));
}

small.online {
  color: hsl(var(--success));
}

.filters .ant-select,
.filters :deep(.ant-input-affix-wrapper) {
  flex: 1 1 160px;
  min-width: 0;
}

.filters .ant-checkbox-wrapper {
  margin-inline-start: 0;
  font-size: 13px;
}

.entry,
.submit,
.pager {
  padding: 10px 18px;
  border-top: 1px solid hsl(var(--border));
}

.entry b,
.entry code,
.entry small {
  display: block;
}

.entry code {
  font-size: 12px;
}

.entry b {
  font-weight: 500;
}

.entry .ant-btn,
.tag {
  flex: none;
  font-size: 12px;
}

.entry small.online,
.entry > small {
  white-space: nowrap;
}

.entry.picked,
.group.pending,
.entry.focused {
  background: hsl(var(--primary) / 6%);
}

.entry.focused {
  box-shadow: inset 3px 0 hsl(var(--primary));
}

.source-name,
.locate {
  flex: 1;
  min-width: 0;
  text-align: left;
}

.locate:not(:disabled):hover,
.group.pending {
  color: hsl(var(--primary));
}

.locate:focus-visible {
  outline: 2px solid hsl(var(--primary));
  outline-offset: 2px;
}

.group {
  min-height: 42px;
  padding: 8px 18px;
  font-size: 13px;
  background: hsl(var(--muted) / 65%);
}

.empty {
  padding: 28px 16px;
  text-align: center;
}

.pager {
  justify-content: center;
}

.picked-list {
  max-height: 320px;
  overflow: auto;
}

.switcher,
.narrow-actions {
  display: none;
}

@media (max-width: 1100px) {
  .target,
  header,
  .filters,
  .submit,
  .entry,
  .group {
    padding-inline: 12px;
  }

  .entry {
    gap: 7px;
  }
}

@media (max-width: 900px) {
  .panes {
    grid-template-columns: minmax(0, 1fr);
  }

  .panes .away {
    display: none;
  }

  .target .ant-select {
    order: 2;
    width: 100%;
  }

  .target {
    gap: 8px;
  }

  .switcher,
  .narrow-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    justify-content: center;
  }

  .switcher button {
    flex: 1;
    min-width: 0;
  }

  .narrow-actions {
    padding: 12px;
  }

  .entry :deep(.ant-checkbox-wrapper) {
    padding: 10px 5px;
  }

  .entry :deep(.ant-btn) {
    min-height: 36px;
    padding-inline: 3px;
  }

  .entry code {
    font-size: 11px;
  }

  .share {
    gap: 10px;
  }
}
</style>
