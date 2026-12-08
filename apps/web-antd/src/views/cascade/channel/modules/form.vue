<script lang="ts" setup>
import type { CascadeChannelApi } from '#/api/cascade/channel';

import { computed, nextTick, ref } from 'vue';

import { useVbenDrawer } from '@vben/common-ui';

import { message } from 'ant-design-vue';

import { useVbenForm, z } from '#/adapter/form';
import {
  createCascadeChannel,
  updateCascadeChannel,
} from '#/api/cascade/channel';
import { $t } from '#/locales';

import {
  isPublishedChannelId,
  mappingPayload,
  useChannelFormSchema,
} from '../data';

interface Emits {
  (e: 'success'): void;
}

const emit = defineEmits<Emits>();
const recordId = ref<number>();
const title = computed(() =>
  $t(recordId.value ? 'cascade.channel.edit' : 'cascade.channel.add'),
);
const description = computed(() =>
  $t(
    recordId.value
      ? 'cascade.channel.form.editHelp'
      : 'cascade.channel.form.createHelp',
  ),
);
let saving = false;
const mappingIdRule = z
  .string({ error: () => $t('cascade.channel.msg.cascadeChannelIdRequired') })
  .refine(isPublishedChannelId, {
    error: () => $t('cascade.channel.msg.cascadeChannelIdFormat'),
  });

const [Form, formApi] = useVbenForm({
  commonConfig: { formItemClass: 'col-span-2 sm:col-span-1' },
  layout: 'vertical',
  schema: useChannelFormSchema(false, [], mappingIdRule),
  showDefaultActions: false,
  scrollToFirstError: true,
  wrapperClass: 'grid-cols-2 gap-x-4',
});

const [Drawer, drawerApi] = useVbenDrawer<
  CascadeChannelApi.CascadeChannelVO & {
    platformOptions?: Array<{ label: string; value: string }>;
  }
>({
  onConfirm: onSubmit,
  onOpened() {
    focusField(recordId.value ? 'cascadeChannelId' : 'platformId');
  },
  async onOpenChange(isOpen: boolean) {
    if (!isOpen) return;
    const data = drawerApi.getData();
    recordId.value = data?.id;
    const options = [...(data?.platformOptions ?? [])];
    if (
      data?.id &&
      data.platformId &&
      !options.some(({ value }) => value === data.platformId)
    ) {
      options.push({ label: data.platformId, value: data.platformId });
    }
    formApi.setState({
      schema: useChannelFormSchema(!!recordId.value, options, mappingIdRule),
    });
    await nextTick();
    await formApi.reset({
      values: data?.id
        ? {
            platformId: data.platformId,
            localDeviceId: data.localDeviceId,
            localChannelId: data.localChannelId,
            cascadeChannelId: data.cascadeChannelId,
            cascadeName: data.cascadeName,
          }
        : {},
    });
  },
});

function focusField(field: string) {
  formApi.getFieldComponentRef<{ focus?: () => void }>(field)?.focus?.();
}

async function onSubmit() {
  if (saving) return;
  saving = true;
  try {
    const { valid, errors } = await formApi.validate();
    if (!valid) {
      const first = Object.keys(errors)[0];
      if (first) focusField(first);
      return;
    }
    drawerApi.lock();
    const values = await formApi.getValues();
    const id = recordId.value;

    if (id !== undefined) {
      await updateCascadeChannel(id, mappingPayload(values, id));
    } else {
      await createCascadeChannel(mappingPayload(values));
    }

    message.success($t('cascade.channel.form.saved'));
    await drawerApi.close();
    emit('success');
  } catch {
    // 请求层展示失败原因。保留本次输入，让用户可以直接修正或重试。
  } finally {
    drawerApi.unlock();
    saving = false;
  }
}
</script>

<template>
  <Drawer
    class="w-full max-w-[640px]"
    :confirm-text="$t('cascade.channel.form.save')"
    :description="description"
    :title="title"
    :close-on-click-modal="false"
    :close-on-press-escape="true"
  >
    <Form class="mx-auto max-w-[540px] px-3 pb-3 sm:px-5" />
  </Drawer>
</template>
