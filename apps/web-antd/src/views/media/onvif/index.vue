<script lang="ts" setup>
import type { OnvifCamera, OnvifDiscovery } from '#/api/media/onvif';
import { computed, nextTick, onMounted, reactive, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useAccess } from '@vben/access';
import { Page } from '@vben/common-ui';
import {
  Alert,
  Button,
  Card,
  Empty,
  Form,
  Input,
  Modal,
  Popconfirm,
  Select,
  Space,
  Table,
  Tabs,
  Tag,
  message,
} from 'ant-design-vue';
import {
  deleteOnvif,
  discoverOnvif,
  loadOnvifDevices,
  loadOnvifNodes,
  loadOnvifState,
  saveOnvif,
} from '#/api/media/onvif';
import { $t } from '#/locales';
import OnvifDetail from './detail.vue';
import CredentialDiscovery from './credential-discovery.vue';
import { missingOnvifEditField, onvifFieldIsMissing } from './edit-form';

const tr = (key: string) => $t(`media.onvif.${key}`);
const { hasAccessByCodes } = useAccess();
const route = useRoute();
const router = useRouter();
const canOperate = computed(() => hasAccessByCodes(['Media:Onvif:Operate']));
const activeTab = ref('managed');
const pendingCount = ref(0);
const credentialPanel = ref<InstanceType<typeof CredentialDiscovery>>();
const rows = ref<OnvifCamera[]>([]);
const nodes = ref<{ id: string; name: string }[]>([]);
const state = ref({ credentialManagement: false, discovery: false, enabled: false, nativeUri: false });
const credentialAdmin = computed(() => canOperate.value && state.value.credentialManagement);
const loading = ref(false);
const loadError = ref(false);
const search = ref('');
const selected = ref<null | OnvifCamera>(null);
const detailsOpen = ref(false);
const editOpen = ref(false);
const discoverOpen = ref(false);
const editing = ref<string>();
const saving = ref(false);
const attempted = ref(false);
const saveError = ref(false);
const nameInput = ref<{ focus: () => void }>();
const addressInput = ref<{ focus: () => void }>();
const nodeInput = ref<{ focus: () => void }>();
const discoveryBusy = ref(false);
const discoveryNode = ref<string>();
const discoveries = ref<OnvifDiscovery[]>([]);
const discoveryDone = ref(false);
const discoveryError = ref(false);
const target = reactive({ address: '', name: '', node: '' });
const missingField = computed(() => missingOnvifEditField(target));
const fieldError = (field: keyof typeof target) =>
  attempted.value && onvifFieldIsMissing(target, field);
const nodeOptions = computed(() =>
  nodes.value.map(({ id, name }) => ({ label: name, value: id })),
);
const filtered = computed(() => {
  const q = search.value.trim().toLowerCase();
  return rows.value.filter((row) =>
    [row.name, row.node, row.address].some((item) =>
      item.toLowerCase().includes(q),
    ),
  );
});
const columns = computed(() => [
  { dataIndex: 'name', key: 'name', title: tr('name') },
  {
    dataIndex: 'address',
    ellipsis: true,
    key: 'address',
    title: tr('address'),
  },
  { dataIndex: 'node', key: 'node', title: tr('node') },
  { key: 'actions', title: tr('actions'), width: 240 },
]);

async function reload() {
  loading.value = true;
  loadError.value = false;
  try {
    [state.value, nodes.value, rows.value] = await Promise.all([
      loadOnvifState(),
      loadOnvifNodes(),
      loadOnvifDevices(),
    ]);
    discoveryNode.value ||= nodes.value[0]?.id;
  } catch {
    loadError.value = true;
  } finally {
    loading.value = false;
  }
}

function edit(row?: OnvifCamera, discovered?: OnvifDiscovery) {
  attempted.value = false;
  saveError.value = false;
  editing.value = row?.id;
  target.address = row?.address || discovered?.address || '';
  target.name = row?.name || discovered?.name || '';
  target.node = row?.node || discoveryNode.value || '';
  if (discovered) discoverOpen.value = false;
  editOpen.value = true;
}

async function save() {
  if (saving.value) return;
  attempted.value = true;
  saveError.value = false;
  if (missingField.value) {
    const field = { name: nameInput, address: addressInput, node: nodeInput }[missingField.value];
    await nextTick();
    field.value?.focus();
    return;
  }
  saving.value = true;
  try {
    await saveOnvif({ ...target }, editing.value);
    editOpen.value = false;
    message.success(tr('saved'));
    await reload();
  } catch {
    saveError.value = true;
  } finally {
    saving.value = false;
  }
}

async function remove(id: string) {
  if (selected.value?.id === id) detailsOpen.value = false;
  await deleteOnvif(id);
  await reload();
}

async function discover() {
  if (!discoveryNode.value || discoveryBusy.value) return;
  discoveryBusy.value = true;
  discoveryDone.value = false;
  discoveryError.value = false;
  discoveries.value = [];
  try {
    discoveries.value = await discoverOnvif(discoveryNode.value);
    discoveryDone.value = true;
  } catch {
    discoveryError.value = true;
  } finally {
    discoveryBusy.value = false;
  }
}

function open(row: OnvifCamera) {
  selected.value = row;
  detailsOpen.value = true;
}

onMounted(async () => {
  await reload();
  const device = route.query.device;
  const row = rows.value.find(({ id }) => id === device);
  if (row) open(row);
});
</script>

<template>
  <Page :title="tr('title')" :description="tr('subtitle')">
    <div v-if="credentialAdmin" class="flex flex-wrap items-center justify-between gap-2">
      <Tabs v-model:active-key="activeTab">
        <Tabs.TabPane key="managed" :tab="tr('credentials.managed')" />
        <Tabs.TabPane key="pending" :tab="tr('credentials.pending') + (pendingCount ? ' (' + pendingCount + ')' : '')" />
      </Tabs>
      <Button @click="credentialPanel?.openRules()">{{ tr('credentials.title') }}</Button>
    </div>
    <Card v-show="activeTab === 'managed'">
      <Alert
        v-if="loadError || (!state.enabled && !loading)"
        class="mb-4"
        show-icon
        :message="tr(loadError ? 'loadError' : 'disabled')"
        type="warning"
      />
      <div class="mb-4 flex flex-wrap items-center justify-between gap-3">
        <Input
          v-model:value="search"
          allow-clear
          class="max-w-xs"
          :placeholder="tr('filter')"
        />
        <Space wrap>
          <Button
            v-if="hasAccessByCodes(['Device:Device:Query'])"
            @click="router.push('/device/list')"
            >{{ tr('allDevices') }}</Button
          >
          <Button :loading="loading" @click="reload">{{
            tr('refresh')
          }}</Button>
          <Button
            v-if="canOperate"
            :disabled="!state.discovery"
            :title="tr('discoveryHint')"
            @click="credentialAdmin ? (activeTab = 'pending') : (discoverOpen = true)"
          >
            {{ tr('discover') }}
          </Button>
          <Button
            v-if="canOperate"
            type="primary"
            :disabled="!state.enabled"
            @click="edit()"
          >
            {{ tr('add') }}
          </Button>
        </Space>
      </div>
      <Table
        :columns="columns"
        :data-source="filtered"
        :loading="loading"
        row-key="id"
        :scroll="{ x: 680 }"
      >
        <template #bodyCell="{ column, record }">
          <template v-if="column.key === 'name'">
            {{ record.name }}
            <Tag v-if="record.startupExample === true && record.status === 'offline'" class="ml-2">
              {{ $t('device.status.offline') }}
            </Tag>
          </template>
          <template v-else-if="column.key === 'node'">{{
            nodes.find((n) => n.id === record.node)?.name || record.node
          }}</template>
          <Space v-if="column.key === 'actions'">
            <Button
              type="link"
              size="small"
              @click="open(record as OnvifCamera)"
              >{{ tr('details') }}</Button
            >
            <Button
              v-if="canOperate"
              type="link"
              size="small"
              :disabled="!state.enabled"
              @click="edit(record as OnvifCamera)"
              >{{ tr('edit') }}</Button
            >
            <Popconfirm
              v-if="canOperate"
              :title="tr('confirmDelete')"
              @confirm="remove(record.id)"
            >
              <Button type="link" size="small" danger>{{
                tr('delete')
              }}</Button>
            </Popconfirm>
          </Space>
        </template>
        <template #emptyText><Empty :description="tr('empty')" /></template>
      </Table>
    </Card>
    <CredentialDiscovery
      v-if="credentialAdmin"
      v-show="activeTab === 'pending'"
      ref="credentialPanel"
      :discovery-enabled="state.discovery"
      :nodes="nodeOptions"
      @enrolled="reload"
      @count="pendingCount = $event"
    />

    <Modal
      v-model:open="editOpen"
      :title="tr(editing ? 'form.editTitle' : 'add')"
      :ok-text="tr(editing ? 'form.save' : 'form.add')"
      :cancel-text="tr('form.cancel')"
      :confirm-loading="saving"
      :cancel-button-props="{ disabled: saving }"
      :closable="!saving"
      :keyboard="!saving"
      :mask-closable="false"
      @ok="save"
    >
      <Form :disabled="saving" layout="vertical" @finish="save">
        <fieldset class="min-w-0 border-0 p-0">
          <legend class="text-foreground mb-3 text-sm font-medium">
            {{ tr('form.device') }}
          </legend>
          <Form.Item
            required
            html-for="onvif-edit-name"
            :label="tr('name')"
            :help="fieldError('name') ? tr('form.nameRequired') : undefined"
            :validate-status="fieldError('name') ? 'error' : undefined"
          >
            <Input
              id="onvif-edit-name"
              ref="nameInput"
              v-model:value="target.name"
              :aria-invalid="fieldError('name')"
              :maxlength="80"
            />
          </Form.Item>
          <Form.Item
            required
            html-for="onvif-edit-address"
            :label="tr('address')"
            :help="fieldError('address') ? tr('form.addressRequired') : undefined"
            :validate-status="fieldError('address') ? 'error' : undefined"
          >
            <Input
              id="onvif-edit-address"
              ref="addressInput"
              v-model:value="target.address"
              :aria-invalid="fieldError('address')"
              :maxlength="512"
              placeholder="http://192.168.20.10/onvif/device_service"
            />
          </Form.Item>
        </fieldset>
        <fieldset class="border-border min-w-0 border-0 border-t border-solid pt-3">
          <legend class="text-foreground px-1 text-sm font-medium">
            {{ tr('form.connection') }}
          </legend>
          <Form.Item
            required
            html-for="onvif-edit-node"
            :label="tr('node')"
            :help="fieldError('node') ? tr('form.nodeRequired') : tr('form.nodeHint')"
            :validate-status="fieldError('node') ? 'error' : undefined"
          >
            <Select
              id="onvif-edit-node"
              ref="nodeInput"
              v-model:value="target.node"
              :options="nodeOptions"
              :aria-invalid="fieldError('node')"
            />
          </Form.Item>
        </fieldset>
        <Alert
          v-if="saveError"
          :message="tr('form.saveError')"
          show-icon
          type="error"
        />
        <button aria-hidden="true" class="hidden" tabindex="-1" type="submit">
          {{ tr('form.save') }}
        </button>
      </Form>
    </Modal>

    <Modal v-model:open="discoverOpen" :title="tr('discover')" :footer="null">
      <p class="text-muted-foreground mb-3">{{ tr('discoveryHint') }}</p>
      <Space class="mb-4" wrap>
        <Select
          v-model:value="discoveryNode"
          :options="nodeOptions"
          class="min-w-44"
        />
        <Button
          type="primary"
          :loading="discoveryBusy"
          :disabled="!discoveryNode"
          @click="discover"
          >{{ tr('scan') }}</Button
        >
      </Space>
      <Alert
        v-if="discoveryError"
        show-icon
        type="error"
        :message="tr('scanError')"
      />
      <Empty
        v-if="discoveryDone && !discoveries.length"
        :description="tr('noDiscoveries')"
      />
      <ul class="space-y-2">
        <li
          v-for="row in discoveries"
          :key="row.address"
          class="flex items-center justify-between gap-3 rounded-md border p-2"
        >
          <div class="min-w-0">
            <div class="font-medium">
              {{ row.name }} <Tag v-if="row.hardware">{{ row.hardware }}</Tag>
            </div>
            <div class="text-muted-foreground break-all text-xs">
              {{ row.address }}
            </div>
          </div>
          <Button type="link" @click="edit(undefined, row)">{{
            tr('add')
          }}</Button>
        </li>
      </ul>
    </Modal>

    <OnvifDetail
      v-if="detailsOpen"
      v-model:open="detailsOpen"
      :key="selected?.id"
      :camera="selected"
      :state="state"
      :node-options="nodes"
    />
  </Page>
</template>
