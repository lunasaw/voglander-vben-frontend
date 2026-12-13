<script lang="ts" setup>
import type { Recordable } from '@vben/types';

import type { SystemMenuApi } from '#/api/system/menu';
import type { SystemRoleApi } from '#/api/system/role';

import { computed, ref } from 'vue';

import { Tree, useVbenDrawer } from '@vben/common-ui';
import { IconifyIcon } from '@vben/icons';

import { Spin } from 'ant-design-vue';

import { useVbenForm } from '#/adapter/form';
import { getMenuList } from '#/api/system/menu';
import { createRole, updateRole } from '#/api/system/role';
import { $t } from '#/locales';

import { useFormSchema } from '../data';

const emits = defineEmits(['success']);

const formData = ref<SystemRoleApi.SystemRole>();

const [Form, formApi] = useVbenForm({
  schema: useFormSchema(),
  showDefaultActions: false,
});

const permissions = ref<SystemMenuApi.SystemMenu[]>([]);
const loadingPermissions = ref(false);
let menuRequest = 0;

const [Drawer, drawerApi] = useVbenDrawer<SystemRoleApi.SystemRole>({
  closeOnPressEscape: true,
  async onConfirm() {
    if (loadingPermissions.value || drawerApi.store.state.submitting) return;
    drawerApi.lock();
    try {
      const { valid } = await formApi.validate();
      if (!valid) return;
      const values = await formApi.getValues();
      const id = formData.value?.id;
      await (id ? updateRole(id, values) : createRole(values));
      emits('success');
      await drawerApi.close();
    } catch {
      // The request client reports the error. Keep the draft for retry.
    } finally {
      drawerApi.unlock();
    }
  },
  onOpenChange(isOpen) {
    if (!isOpen) {
      menuRequest++;
      return;
    }
    const data = drawerApi.getData();
    formData.value = data;
    formApi.resetForm();
    if (data) {
      if (data.id) {
        formApi.setValues({
          name: data.name,
          status: data.status,
          remark: data.remark,
        });
      }
      formApi.setFieldValue('permissions', data.permissions ?? []);
      if (permissions.value.length === 0) void loadPermissions();
    }
    if (permissions.value.length === 0) void loadPermissions();
  },
});

async function loadPermissions() {
  const request = ++menuRequest;
  loadingPermissions.value = true;
  try {
    const menus = await getMenuList();
    if (request === menuRequest) permissions.value = menus;
  } catch {
    // Keep the role's original grants when the menu service is unavailable.
    if (request === menuRequest) permissions.value = [];
  } finally {
    if (request === menuRequest) loadingPermissions.value = false;
  }
}

const getDrawerTitle = computed(() => {
  return formData.value?.id
    ? $t('common.edit', $t('system.role.name'))
    : $t('common.create', $t('system.role.name'));
});

function getNodeClass(node: Recordable<any>) {
  const classes: string[] = [];
  if (node.value?.type === 'button') {
    classes.push('inline-flex');
    if (node.index % 3 >= 1) {
      classes.push('!pl-0');
    }
  }

  return classes.join(' ');
}

// The tree compares IDs strictly. Use the menu's ID type for display and
// retain grants outside this operator's visible menu when editing the role.
const menuIds = computed(() => {
  const ids = new Map<string, number | string>();
  function visit(menus: SystemMenuApi.SystemMenu[]) {
    for (const menu of menus) {
      ids.set(String(menu.id), menu.id);
      if (menu.children) visit(menu.children);
    }
  }
  visit(permissions.value);
  return ids;
});

function visibleGrants(ids: Array<number | string> = []) {
  return ids.flatMap((id) => menuIds.value.get(String(id)) ?? []);
}

function handlePermissionsChange(value: unknown) {
  if (!Array.isArray(value)) return;
  const hidden =
    formData.value?.permissions?.filter(
      (id) => id !== null && id !== undefined && !menuIds.value.has(String(id)),
    ) ?? [];
  formApi.setFieldValue('permissions', [...hidden, ...value]);
}
</script>
<template>
  <Drawer :title="getDrawerTitle">
    <Form>
      <template #permissions="{ modelValue }">
        <Spin :spinning="loadingPermissions" wrapper-class-name="w-full">
          <Tree
            :tree-data="permissions"
            multiple
            bordered
            :default-expanded-level="2"
            :get-node-class="getNodeClass"
            :model-value="visibleGrants(modelValue)"
            value-field="id"
            label-field="meta.title"
            icon-field="meta.icon"
            @update:model-value="handlePermissionsChange"
          >
            <template #node="{ value }">
              <IconifyIcon v-if="value.meta.icon" :icon="value.meta.icon" />
              {{ $t(value.meta.title) }}
            </template>
          </Tree>
        </Spin>
      </template>
    </Form>
  </Drawer>
</template>
<style lang="css" scoped>
:deep(.ant-tree-title) {
  .tree-actions {
    display: none;
    margin-left: 20px;
  }
}

:deep(.ant-tree-title:hover) {
  .tree-actions {
    display: flex;
    flex: auto;
    justify-content: flex-end;
    margin-left: 20px;
  }
}
</style>
