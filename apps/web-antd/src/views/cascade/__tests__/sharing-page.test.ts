import type { FunctionalComponent } from 'vue';

import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { h, ref } from 'vue';

import { Select } from 'ant-design-vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import channels from '../../../../tests/e2e/pages/device/CascadeChannel/contract.json';
import sources from '../../../../tests/e2e/pages/device/DeviceChannelList/contract.json';
import devices from '../../../../tests/e2e/pages/device/DeviceList/contract.json';
import List from '../channel/list.vue';

const [first, second] = channels.responses.options.body.data.items;
if (!first || !second) throw new Error('Expected two frozen upstreams');
const upstream = first.platformId;
const other = second.platformId;
const { bind, initial, list, options } = channels.responses;
const { batch, read, platform, local, device, setData, open } = vi.hoisted(
  () => ({
    setData: vi.fn(),
    open: vi.fn(),
    batch: vi.fn(),
    read: vi.fn(),
    platform: vi.fn(),
    local: vi.fn(),
    device: vi.fn(),
  }),
);
const denied = ref<string[]>([]);
const replace = vi.fn();
vi.mock('vue-router', () => ({
  useRoute: () => ({
    name: 'CascadeChannel',
    path: '/device/cascade/channel',
    query: { platformId: upstream },
  }),
  useRouter: () => ({ hasRoute: () => true, replace }),
}));
vi.mock('@vben/access', () => ({
  useAccess: () => ({
    hasAccessByCodes: (codes: string[]) =>
      codes.some((code) => !denied.value.includes(code)),
  }),
}));
vi.mock('@vben/common-ui', () => {
  const Page: FunctionalComponent = (_, { slots }) =>
    h('main', [slots.title?.(), slots.default?.()]);
  return { Page, useVbenDrawer: () => [() => null, { setData }] };
});
vi.mock('@vben/icons', () => ({
  IconifyIcon: () => null,
  Link2: () => null,
  Plus: () => null,
}));
vi.mock('#/adapter/vxe-table', () => ({
  useVbenVxeGrid: () => [() => null, {}],
}));
vi.mock('#/api/cascade/channel', () => ({
  batchBindCascadeChannels: batch,
  getCascadeChannelPage: read,
}));
vi.mock('#/api/cascade/platform', () => ({ getCascadePlatformPage: platform }));
vi.mock('#/api/device', () => ({
  getDeviceChannelPage: local,
  getDevicePage: device,
}));
vi.mock('#/locales', async () => {
  const { default: dict } = await import('#/locales/langs/zh-CN/cascade.json');
  return {
    $t: (key: string, args: string[] = []) => {
      let entry: any = dict;
      for (const part of key.split('.').slice(1)) entry = entry?.[part];
      return typeof entry === 'string'
        ? entry.replaceAll(/\{(\d+)\}/g, (_, i) => args[i] ?? '')
        : key;
    },
  };
});

enableAutoUnmount(afterEach);
beforeEach(() => {
  vi.resetAllMocks();
  denied.value = [];
  setData.mockReturnValue({ open });
  platform.mockResolvedValue(options.body.data);
  device.mockResolvedValue(devices.responses.list.body.data);
  local.mockResolvedValue(sources.responses.list.body.data);
  read.mockResolvedValue(initial.body.data);
  batch.mockResolvedValue(bind.body.data);
});
async function render() {
  const page = mount(List);
  await flushPromises();
  return page;
}
describe('channel sharing workspace', () => {
  it('opens a scoped target, previews and undoes, sends the frozen request once and checks records again', async () => {
    const page = await render();
    expect(page.get('h1').text()).toBe('通道共享');
    expect(read).toHaveBeenCalledWith({
      platformId: upstream,
      page: 1,
      size: 500,
    });
    const boxes = page.findAll(
      '[data-pane="source"] .entry input[type="checkbox"]',
    );
    expect(boxes).toHaveLength(2);
    await page.get('[data-pane="source"] .entry input').setValue(true);
    expect(page.get('.picked-list').text()).toContain('东门');
    await page.get('.picked-list .ant-btn').trigger('click');
    expect(page.find('.picked-list').exists()).toBe(false);
    await page.get('[data-pane="source"] header button').trigger('click');
    expect(page.findAll('.picked-list .entry')).toHaveLength(2);
    expect(batch).not.toHaveBeenCalled();
    read.mockResolvedValueOnce(list.body.data);
    await page.get('.submit button').trigger('click');
    await flushPromises();
    expect(batch).toHaveBeenCalledTimes(1);
    expect(batch.mock.calls[0]?.[0]).toEqual(bind.exactRequest);
    expect(read).toHaveBeenCalledTimes(2);
    expect(page.find('.picked-list').exists()).toBe(false);
    expect(page.text()).toContain('实际新增 2 路');
    expect(
      page.get('[data-pane="source"] .entry input').attributes('disabled'),
    ).toBeDefined();
    await page.get('[data-pane="source"] .entry .ant-btn').trigger('click');
    expect(page.get('[data-pane="list"] .focused').text()).toContain('东门');
    await page.get('[data-pane="list"] .entry .locate').trigger('click');
    expect(page.get('[data-pane="source"] .focused').text()).toContain('东门');
  });
  it('opens the configuration for the selected upstream without changing the draft', async () => {
    const page = await render();
    await page.get('[data-pane="source"] .entry input').setValue(true);
    const edit = page
      .findAll('.target button')
      .find((b) => b.text() === '编辑配置');
    expect(edit).toBeDefined();
    await edit?.trigger('click');
    expect(setData).toHaveBeenCalledWith({ row: first });
    expect(open).toHaveBeenCalledOnce();
    expect(page.get('.picked-list').text()).toContain('东门');
    expect(batch).not.toHaveBeenCalled();
    denied.value = ['Cascade:Platform:Edit'];
    await flushPromises();
    expect(page.get('.target').text()).not.toContain('编辑配置');
  });
  it('isolates drafts, ignores late reads and disables writes when permission is withdrawn', async () => {
    const page = await render();
    const select = page.getComponent(Select);
    await page.get('[data-pane="source"] .entry input').setValue(true);
    let finish!: (data: unknown) => void;
    read.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    select.vm.$emit('change', other);
    await flushPromises();
    expect(page.find('.picked-list').exists()).toBe(false);
    expect(replace).toHaveBeenCalledWith({
      name: 'CascadeChannel',
      query: { platformId: other, pageKey: '/device/cascade/channel' },
    });
    select.vm.$emit('change', upstream);
    await flushPromises();
    finish(list.body.data);
    await flushPromises();
    expect(page.get('.picked-list').text()).toContain('东门');
    denied.value = ['Cascade:Channel:Create'];
    await flushPromises();
    expect(page.find('.submit').exists()).toBe(false);
    expect(batch).not.toHaveBeenCalled();
  });
  it('retains the selection on rejection and after a readback failure, then refreshes without an extra write', async () => {
    const page = await render();
    await page.get('[data-pane="source"] header button').trigger('click');
    batch.mockRejectedValueOnce(new Error('Rejected'));
    await page.get('.submit button').trigger('click');
    await flushPromises();
    expect(page.get('.picked-list').text()).toContain('西门');
    expect(page.text()).toContain('待选清单已保留');
    expect(page.get('.submit button').attributes('disabled')).toBeDefined();
    await page.get('.ant-alert-error button').trigger('click');
    await flushPromises();
    expect(page.text()).not.toContain('未能确认添加结果');
    read.mockRejectedValueOnce(new Error('Read failed'));
    await page.get('.submit button').trigger('click');
    await flushPromises();
    expect(page.get('.submit button').attributes('disabled')).toBeDefined();
    expect(page.get('.picked-list').text()).toContain('东门');
    read.mockResolvedValueOnce(list.body.data);
    await page.get('.ant-alert-error button').trigger('click');
    await flushPromises();
    expect(page.find('.picked-list').exists()).toBe(false);
    expect(batch).toHaveBeenCalledTimes(2);
  });
  it('does not load local devices and sources without query permission', async () => {
    denied.value = ['Device:Device:Query'];
    const page = await render();
    expect(page.find('[data-pane="source"]').exists()).toBe(false);
    expect(local).not.toHaveBeenCalled();
    expect(device).not.toHaveBeenCalled();
  });
});
