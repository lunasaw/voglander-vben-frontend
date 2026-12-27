import { defineComponent, h } from 'vue';

import { useVbenDrawer } from '@vben/common-ui';

import { Button } from 'ant-design-vue';

import EventDetailDrawer from '#/views/device-event/modules/EventDetailDrawer.vue';

export default defineComponent({
  inheritAttrs: false,
  setup(_, { attrs }) {
    const [Drawer, api] = useVbenDrawer({
      connectedComponent: EventDetailDrawer,
      destroyOnClose: true,
    });
    return () => [
      h(Button, { onClick: () => api.open() }, () => '查看详情'),
      h(Drawer, {
        ...attrs,
        onRetry: () => window.commands.push('retry'),
      }),
    ];
  },
});
