<script lang="ts" setup>
import type { OnvifCredentialCandidate, OnvifCredentialRule } from '#/api/media/onvif';
import { computed, reactive, ref } from 'vue';
import { Alert, Button, Card, Empty, Form, Input, Modal, Popconfirm, Select, Space, Table, Tag } from 'ant-design-vue';
import { confirmOnvifCandidate, getOnvifCredentialRules, removeOnvifCredentialRule, saveOnvifCredentialRule, scanOnvifWithRules } from '#/api/media/onvif';
import { $t } from '#/locales';

const props = defineProps<{ nodes: { label: string; value: string }[]; discoveryEnabled: boolean }>();
const emit = defineEmits<{ enrolled: []; count: [count: number] }>();
const t = (key: string) => $t('media.onvif.credentials.' + key);
const node = ref('');
const scanning = ref(false);
const issue = ref('');
const results = ref<OnvifCredentialCandidate[]>([]);
const rules = ref<OnvifCredentialRule[]>([]);
const available = ref(false);
const rulesOpen = ref(false);
const editing = ref<string>();
const ruleOpen = ref(false);
const approvalOpen = ref(false);
const saving = ref(false);
const target = reactive({ label: '', node: '', cidr: '', manufacturer: '', username: '', password: '' });
const approve = reactive({ node: '', name: '', address: '', manufacturer: '', ruleId: '' });
const candidates = computed(() => rules.value.filter((r) => r.node === approve.node).map((r) => ({
  value: r.id, label: [r.label, r.cidr, r.manufacturer].filter(Boolean).join(' · '),
})));
const fields = computed(() => [
  { key: 'name', dataIndex: 'name', title: t('name') },
  { key: 'address', dataIndex: 'address', title: t('address') },
  { key: 'hardware', dataIndex: 'hardware', title: t('hardware') },
  { key: 'state', title: t('state') },
  { key: 'actions', title: t('actions') },
]);

async function loadRules() {
  const state = await getOnvifCredentialRules();
  available.value = state.available;
  rules.value = state.items;
}
async function openRules() {
  rulesOpen.value = true;
  try { await loadRules(); } catch { issue.value = t('failure'); }
}
function edit(rule?: OnvifCredentialRule) {
  editing.value = rule?.id;
  Object.assign(target, { label: rule?.label ?? '', node: rule?.node ?? (node.value || props.nodes[0]?.value || ''),
    cidr: rule?.cidr ?? '', manufacturer: rule?.manufacturer ?? '', username: '', password: '' });
  ruleOpen.value = true;
}
async function save() {
  if (saving.value || !target.label.trim() || !target.node || (!target.cidr.trim() && !target.manufacturer.trim())) return;
  saving.value = true;
  try {
    await saveOnvifCredentialRule({ ...target }, editing.value);
    ruleOpen.value = false;
    await loadRules();
  } catch { issue.value = t('failure'); }
  finally { target.password = ''; target.username = ''; saving.value = false; }
}
async function drop(id: string) {
  try { await removeOnvifCredentialRule(id); await loadRules(); }
  catch { issue.value = t('failure'); }
}
async function scan() {
  const selected = node.value || props.nodes[0]?.value;
  if (!selected || scanning.value) return;
  node.value = selected;
  scanning.value = true;
  issue.value = '';
  try {
    await loadRules();
    results.value = await scanOnvifWithRules(selected);
    emit('count', results.value.filter((r) => r.state !== 'verified').length);
  } catch { results.value = []; emit('count', 0); issue.value = t('scanError'); }
  finally { scanning.value = false; }
}
defineExpose({ openRules });
function confirm(row: OnvifCredentialCandidate) {
  Object.assign(approve, { node: node.value, name: row.name, address: row.address, manufacturer: '', ruleId: '' });
  approvalOpen.value = true;
}
async function enroll() {
  if (saving.value || !approve.ruleId || !approve.name.trim()) return;
  saving.value = true;
  try {
    const confirmed = await confirmOnvifCandidate({ ...approve });
    results.value = results.value.map((row) => row.address === approve.address ?
      { ...row, state: 'verified', info: confirmed.info } : row);
    emit('count', results.value.filter((r) => r.state !== 'verified').length);
    emit('enrolled');
    approvalOpen.value = false;
  } catch { issue.value = t('confirmError'); }
  finally { saving.value = false; }
}
</script>

<template>
  <Card>
    <Alert v-if="issue" :message="issue" closable show-icon type="error" @close="issue = ''" class="mb-3" />
    <Alert :message="t('trustHint')" show-icon type="info" class="mb-3" />
    <div class="mb-4 flex flex-wrap justify-between gap-3">
      <Space wrap>
        <Select v-model:value="node" :options="nodes" :placeholder="t('node')" class="min-w-52" :disabled="scanning" />
        <Button type="primary" :loading="scanning" :disabled="!discoveryEnabled || !nodes.length" @click="scan">{{ t('scan') }}</Button>
      </Space>
    </div>
    <Table :columns="fields" :data-source="results" row-key="address" :scroll="{ x: 740 }" :loading="scanning">
      <template #bodyCell="{ column, record }">
        <template v-if="column.key === 'state'">
          <Tag :color="record.state === 'verified' ? 'green' : 'gold'">{{ t('state_' + record.state) }}</Tag>
          <span v-if="record.info">{{ record.info.manufacturer }} · {{ record.info.model }} · {{ record.info.profiles.length }} {{ t('profiles') }}</span>
        </template>
        <Button v-if="column.key === 'actions' && record.state !== 'verified'" size="small" :disabled="!available" @click="confirm(record as OnvifCredentialCandidate)">{{ t('confirm') }}</Button>
      </template>
      <template #emptyText><Empty :description="t('scanEmpty')" /></template>
    </Table>

    <Modal v-model:open="rulesOpen" :title="t('title')" :footer="null" :width="740">
      <Alert v-if="!available" :message="t('missingKey')" type="warning" show-icon class="mb-3"/>
      <Button type="primary" :disabled="!available" class="mb-3" @click="edit()">{{ t('new') }}</Button>
      <Empty v-if="rules.length === 0" :description="t('empty')" />
      <div v-for="rule in rules" :key="rule.id" class="flex items-center justify-between gap-2 border-b py-3">
        <div>
          <div class="font-medium">{{ rule.label }}</div>
          <div class="text-muted-foreground">{{ nodes.find((n) => n.value === rule.node)?.label || rule.node }} · {{ rule.cidr || t('anySubnet') }} · {{ rule.manufacturer || t('anyVendor') }}</div>
        </div>
        <Space>
          <Button size="small" :disabled="!available" @click="edit(rule)">{{ t('edit') }}</Button>
          <Popconfirm :title="t('deleteConfirm')" @confirm="drop(rule.id)"><Button size="small" danger>{{ t('delete') }}</Button></Popconfirm>
        </Space>
      </div>
    </Modal>
    <Modal v-model:open="ruleOpen" :title="t(editing ? 'edit' : 'new')" :confirm-loading="saving"
      :ok-button-props="{ disabled: !target.label || !target.node || (!target.cidr && !target.manufacturer) || (!editing && (!target.username || !target.password)) }"
      @cancel="target.password = ''; target.username = ''" @ok="save">
      <Form layout="vertical">
        <Form.Item :label="t('ruleName')" required><Input v-model:value="target.label" :maxlength="80" /></Form.Item>
        <Form.Item :label="t('node')" required><Select v-model:value="target.node" :options="nodes" /></Form.Item>
        <Form.Item :label="t('cidr')"><Input v-model:value="target.cidr" placeholder="192.168.1.0/24" /></Form.Item>
        <Form.Item :label="t('vendor')"><Input v-model:value="target.manufacturer" :maxlength="128" /></Form.Item>
        <Form.Item :label="t('username')"><Input v-model:value="target.username" autocomplete="off" /></Form.Item>
        <Form.Item :label="t('password')"><Input.Password v-model:value="target.password" autocomplete="new-password" /></Form.Item>
      </Form>
      <Alert :message="t(editing ? 'editSecret' : 'newSecret')" type="info" show-icon />
    </Modal>
    <Modal v-model:open="approvalOpen" :title="t('confirm')" :confirm-loading="saving"
      :ok-button-props="{ disabled: !approve.ruleId || !approve.name }" @ok="enroll">
      <Alert :message="t('confirmHint')" show-icon type="warning" class="mb-3"/>
      <Form layout="vertical">
        <Form.Item :label="t('address')"><code class="break-all">{{ approve.address }}</code></Form.Item>
        <Form.Item :label="t('name')" required><Input v-model:value="approve.name" :maxlength="80" /></Form.Item>
        <Form.Item :label="t('vendor')"><Input v-model:value="approve.manufacturer" :maxlength="128" /></Form.Item>
        <Form.Item :label="t('title')" required><Select v-model:value="approve.ruleId" :options="candidates" /></Form.Item>
      </Form>
    </Modal>
  </Card>
</template>
