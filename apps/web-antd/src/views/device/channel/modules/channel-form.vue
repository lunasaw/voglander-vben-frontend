<script lang="ts" setup>
import type { DeviceApi } from '#/api/device';

import { useVbenDrawer, useVbenForm } from '@vben/common-ui';

import { message } from 'ant-design-vue';

import { updateDeviceChannel } from '#/api/device';
import { $t } from '#/locales';

import { useFormSchema } from '../data';
import { groupDeviceEditFields } from '../../edit-form-schema';

/**
 * 通道编辑表单抽屉（通道更新支链）。
 *
 * connectedComponent 模式：从 drawerApi.getData() 取选中行回填，
 * 提交走 PUT /deviceChannel/update。channelId / deviceId 是身份字段
 * （后端按主键 id 更新），schema 中只读，仅 name / status 可改。
 * 仅编辑既有通道——通道由设备目录回包落库，不在本表单新增范畴。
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

const [Drawer, drawerApi] = useVbenDrawer<DeviceApi.DeviceChannelVO>({
  onConfirm: onSubmit,
  onOpenChange(isOpen: boolean) {
    if (!isOpen) {
      return;
    }
    const data = drawerApi.getData();
    if (data?.id) {
      // 回填：身份字段只读展示 + 可编辑 name/status。
      formApi.setValues({
        id: data.id,
        deviceId: data.deviceId,
        channelId: data.channelId,
        name: data.name,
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
    const values = await formApi.getValues<DeviceApi.DeviceChannelUpdateReq>();

    drawerApi.setState({ confirmLoading: true });
    await updateDeviceChannel(values);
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
    :title="$t('device.editForm.channelTitle')"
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
