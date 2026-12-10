<script lang="ts" setup>
import type { DeviceApi } from '#/api/device';

import { useVbenDrawer, useVbenForm } from '@vben/common-ui';

import { message } from 'ant-design-vue';

import { updateDevice } from '#/api/device';
import { $t } from '#/locales';

import { useFormSchema } from '../data';
import { groupDeviceEditFields } from '../edit-form-schema';

/**
 * 设备编辑表单抽屉（§4.2 编辑支链）。
 *
 * connectedComponent 模式：从 drawerApi.getData() 取选中行回填，
 * 提交走 PUT /device/update。deviceId 唯一索引不可改（schema 中只读）。
 * 仅编辑既有设备——新增设备由设备 SIP 注册落库，不在本表单范畴。
 */
interface Emits {
  (e: 'success'): void;
}

const emit = defineEmits<Emits>();
let submitting = false;

const [Form, formApi] = useVbenForm({
  commonConfig: {
    colon: false,
    formItemClass: 'col-span-1',
  },
  layout: 'vertical',
  schema: groupDeviceEditFields(useFormSchema(), {
    basics: $t('device.editForm.basics'),
    identity: $t('device.editForm.identity'),
    network: $t('device.editForm.network'),
  }),
  showDefaultActions: false,
  wrapperClass: 'grid grid-cols-1 gap-x-4 sm:grid-cols-2',
});

const [Drawer, drawerApi] = useVbenDrawer<DeviceApi.DeviceVO>({
  onConfirm: onSubmit,
  onOpenChange(isOpen: boolean) {
    if (!isOpen) {
      return;
    }
    const data = drawerApi.getData();
    if (data?.id) {
      // 回填：仅取后端可更新字段，时间/通道等运行态不入表单。
      formApi.setValues({
        id: data.id,
        deviceId: data.deviceId,
        name: data.name,
        ip: data.ip,
        port: data.port,
        type: data.type,
        serverIp: data.serverIp,
        status: data.status,
      });
    }
  },
});

async function onSubmit() {
  if (submitting) return;
  submitting = true;
  try {
    const { valid } = await formApi.validate();
    if (!valid) return;
    const values = await formApi.getValues<DeviceApi.DeviceUpdateReq>();

    drawerApi.setState({ confirmLoading: true });
    await updateDevice(values);
    message.success($t('device.msg.updateSuccess'));
    drawerApi.close();
    emit('success');
  } finally {
    submitting = false;
    drawerApi.setState({ confirmLoading: false });
  }
}
</script>

<template>
  <Drawer
    :title="$t('device.editForm.deviceTitle')"
    :description="$t('device.editForm.description')"
    :confirm-text="$t('device.editForm.save')"
  >
    <div class="edit-settings-form">
      <Form />
    </div>
  </Drawer>
</template>

<style scoped>
@media (prefers-reduced-motion: reduce) {
  .edit-settings-form :deep(.form-group [data-state]) {
    animation: none;
    transition: none;
  }
}
</style>
