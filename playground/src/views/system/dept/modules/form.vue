<script lang="ts" setup>
import type { SystemDeptApi } from '#/api/system/dept';

import { computed, ref } from 'vue';

import { useVbenModal } from '@vben/common-ui';

import { Button } from 'antdv-next';

import { useVbenForm } from '#/adapter/form';
import { createDept, updateDept } from '#/api/system/dept';
import { $t } from '#/locales';

import { useSchema } from '../data';

const emit = defineEmits(['success']);
const formData = ref<SystemDeptApi.SystemDept>();
type DeptModalData =
  | null
  | SystemDeptApi.SystemDept
  | { pid: SystemDeptApi.SystemDept['pid'] };

const getTitle = computed(() => {
  return formData.value?.id
    ? $t('ui.actionTitle.edit', [$t('system.dept.name')])
    : $t('ui.actionTitle.create', [$t('system.dept.name')]);
});

const [Form, formApi] = useVbenForm({
  layout: 'vertical',
  schema: useSchema(),
  showDefaultActions: false,
});

function resetForm() {
  formApi.reset();
  const resetData: Partial<SystemDeptApi.SystemDept> = formData.value || {};
  // 过滤permissions数组中的null值
  if (resetData.permissions && Array.isArray(resetData.permissions)) {
    resetData.permissions = resetData.permissions.filter(
      (item: any) => item !== null,
    );
  }
  formApi.setValues(resetData);
}

const [Modal, modalApi] = useVbenModal<DeptModalData>({
  async onConfirm() {
    const { valid } = await formApi.validate();
    if (valid) {
      modalApi.lock();
      const data = await formApi.getValues();

      // 过滤permissions数组中的null值
      if (data.permissions && Array.isArray(data.permissions)) {
        data.permissions = data.permissions.filter(
          (item: any) => item !== null,
        );
      }

      try {
        await (formData.value?.id
          ? updateDept(formData.value.id, data)
          : createDept(data));
        modalApi.close();
        emit('success');
      } finally {
        modalApi.lock(false);
      }
    }
  },
  onOpenChange(isOpen) {
    if (isOpen) {
      const data = modalApi.getData();
      if (data) {
        formData.value = 'id' in data ? data : undefined;
        const formValues = {
          ...data,
          ...('permissions' in data && Array.isArray(data.permissions)
            ? { permissions: data.permissions.filter((item) => item !== null) }
            : {}),
          ...(data.pid === 0 ? { pid: undefined } : {}),
        };
        formApi.setValues(formValues);
      } else {
        formData.value = undefined;
        formApi.reset();
      }
    }
  },
});

defineExpose({ modalApi });
</script>

<template>
  <Modal :title="getTitle">
    <Form class="mx-4" />
    <template #prepend-footer>
      <div class="flex-auto">
        <Button type="primary" danger @click="resetForm">
          {{ $t('common.reset') }}
        </Button>
      </div>
    </template>
  </Modal>
</template>
