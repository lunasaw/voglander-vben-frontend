import { mount } from '@vue/test-utils';
import { nextTick } from 'vue';

import { expect, it, vi } from 'vitest';

import DeviceDetail from '../modules/device-detail.vue';

const drawer = vi.hoisted(() => ({
  open: (_value: boolean) => {},
  row: {
    id: 1,
    deviceId: 'camera',
    subscription: { alarm: false, catalog: true, position: true },
  },
}));

vi.mock('@vben/common-ui', () => ({
  useVbenDrawer: (options: { onOpenChange: (open: boolean) => void }) => {
    drawer.open = options.onOpenChange;
    return [{ template: '<div><slot/></div>' }, { getData: () => drawer.row }];
  },
}));
vi.mock('#/locales', () => ({ $t: (key: string) => key }));
vi.mock('#/composables/useSseEvents', () => ({
  useSseEvents: () => ({ events: { value: [] } }),
}));
vi.mock('../modules/device-operations.vue', () => ({
  default: {
    name: 'DeviceOperations',
    emits: ['subscriptionChange'],
    template: '<div/>',
  },
}));

it('每次成功变更按设备编码同步订阅，不依赖打开抽屉时捕获的列表行', async () => {
  const wrapper = mount(DeviceDetail);
  drawer.open(true);
  await nextTick();
  drawer.open(false);
  expect(wrapper.emitted('subscriptionChange')).toBeUndefined();
  drawer.open(true);
  await nextTick();
  const panel = wrapper.getComponent({ name: 'DeviceOperations' });
  panel.vm.$emit('subscriptionChange', { kind: 'alarm', enabled: true });
  panel.vm.$emit('subscriptionChange', { kind: 'position', enabled: false });
  expect(drawer.row.subscription).toEqual({
    alarm: true,
    catalog: true,
    position: false,
  });
  expect(wrapper.emitted('subscriptionChange')).toEqual([
    ['camera', { alarm: true, catalog: true, position: true }],
    ['camera', { alarm: true, catalog: true, position: false }],
  ]);
  drawer.open(false);
  expect(wrapper.emitted('subscriptionChange')).toHaveLength(2);
  wrapper.unmount();
});
