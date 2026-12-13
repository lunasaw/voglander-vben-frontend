<script lang="ts" setup>
import type { CascadePlatformApi } from '#/api/cascade/platform';

import { computed, ref } from 'vue';

import { useVbenDrawer, useVbenForm } from '@vben/common-ui';

import { message } from 'ant-design-vue';

import {
  createCascadePlatform,
  updateCascadePlatform,
} from '#/api/cascade/platform';
import { $t } from '#/locales';

import { usePlatformDrawerSchema } from '../data';

interface Emits {
  (e: 'success'): void;
}

const emit = defineEmits<Emits>();

const localFormData = ref<CascadePlatformApi.CascadePlatformVO>(
  {} as CascadePlatformApi.CascadePlatformVO,
);
const submitting = ref(false);

const [Form, formApi] = useVbenForm({
  commonConfig: {
    colon: false,
    formItemClass: 'col-span-2 md:col-span-1',
  },
  layout: 'vertical',
  schema: usePlatformDrawerSchema(false),
  showDefaultActions: false,
  wrapperClass: 'grid-cols-2 gap-x-4 gap-y-3',
});

const [Drawer, drawerApi] = useVbenDrawer<CascadePlatformApi.CascadePlatformVO>(
  {
    closeIconPlacement: 'right',
    closeOnPressEscape: true,
    openAutoFocus: false,
    onConfirm: onSubmit,
    onOpenChange(isOpen: boolean) {
      if (isOpen) {
        const data = drawerApi.getData();
        if (data?.id) {
          localFormData.value = data;

          // 根据编辑模式设置schema
          formApi.setState({ schema: usePlatformDrawerSchema(true) });

          // 回填表单数据
          formApi.setValues(data);
        } else {
          // 创建模式设置schema
          formApi.setState({ schema: usePlatformDrawerSchema(false) });
          formApi.resetForm();
          localFormData.value = {} as CascadePlatformApi.CascadePlatformVO;
        }
      }
    },
  },
);

async function onSubmit() {
  if (submitting.value) return;
  submitting.value = true;
  drawerApi.lock();

  try {
    const { errors, valid } = await formApi.validate();
    if (!valid) {
      const firstInvalid = Object.keys(errors)[0];
      if (firstInvalid) {
        formApi
          .getFieldComponentRef<{ focus?: () => void }>(firstInvalid)
          ?.focus?.();
      }
      return;
    }

    const formValues = await formApi.getValues();
    const id = localFormData.value?.id;

    if (id) {
      await updateCascadePlatform(id, {
        id,
        ...formValues,
      } as CascadePlatformApi.PlatformUpdateReq);
      message.success($t('cascade.platform.form.saveSuccess'));
    } else {
      await createCascadePlatform(
        formValues as CascadePlatformApi.PlatformCreateReq,
      );
      message.success($t('cascade.platform.form.createSuccess'));
    }

    drawerApi.close();
    emit('success');
  } catch {
    // requestClient 已显示失败原因，保留草稿供用户手动重试。
  } finally {
    drawerApi.unlock();
    submitting.value = false;
  }
}

const getDrawerTitle = computed(() =>
  localFormData.value?.id
    ? $t('cascade.platform.edit')
    : $t('cascade.platform.add'),
);
</script>

<template>
  <Drawer
    class="w-full max-w-[640px]"
    :close-on-click-modal="!submitting"
    :cancel-text="$t('common.cancel')"
    :confirm-text="
      $t(
        localFormData.id
          ? 'cascade.platform.form.save'
          : 'cascade.platform.form.create',
      )
    "
    :description="$t('cascade.platform.form.description')"
    header-class="cascade-platform-drawer-header"
    :title="getDrawerTitle"
  >
    <Form autocomplete="off" class="platform-form mx-1 my-3 sm:mx-3" />
  </Drawer>
</template>

<style scoped>
:global(.cascade-platform-drawer-header[data-slot='sheet-header']) {
  column-gap: 0.75rem;
  align-items: flex-start;
}

:global(.cascade-platform-drawer-header > div:first-child) {
  flex: 1 1 0;
  flex-direction: column;
  gap: 0.375rem;
  align-items: flex-start;
  min-width: 0;
}

:global(.cascade-platform-drawer-header [data-slot='sheet-title']) {
  font-size: 1.125rem;
  line-height: 1.4;
}

:global(.cascade-platform-drawer-header [data-slot='sheet-description']) {
  margin: 0;
  line-height: 1.5;
}

.platform-form :deep(.form-group) {
  padding: 0.75rem 0.875rem;
  border: 1px solid hsl(var(--border));
  border-radius: var(--radius);
}

@media (prefers-reduced-motion: reduce) {
  .platform-form :deep(.form-group [data-state]),
  .platform-form :deep(.form-group-trigger svg) {
    transition: none;
    animation: none;
  }
}
</style>
