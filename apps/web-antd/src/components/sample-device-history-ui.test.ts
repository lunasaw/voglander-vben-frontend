import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp, h, nextTick, ref } from 'vue';

import DeviceStartupSamples from './DeviceStartupSamples.vue';
import SampleDeviceHistory from './SampleDeviceHistory.vue';

const { get } = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('#/api/request', () => ({ baseRequestClient: { get } }));
vi.mock('@vben/stores', () => ({ useAccessStore: () => ({ accessToken: 'sample-local-test' }) }));

vi.mock('ant-design-vue', async () => {
  const { defineComponent, h } = await import('vue');
  return {
    Button: defineComponent({ setup(_, { slots }) { return () => h('button', slots.default?.()); } }),
    Empty: defineComponent({
      props: { description: String },
      setup(props) { return () => h('p', props.description); },
    }),
    Modal: defineComponent({
      props: { open: Boolean, title: String },
      setup(props, { slots }) {
        return () => props.open
          ? h('div', { role: 'dialog', 'aria-label': props.title }, [
              slots.default?.(), slots.footer?.(),
            ])
          : null;
      },
    }),
    Tag: defineComponent({ setup(_, { slots }) { return () => h('span', slots.default?.()); } }),
  };
});

const mounted: Array<() => void> = [];
afterEach(() => mounted.splice(0).forEach((destroy) => destroy()));

describe('sample device history view', () => {
  it('renders labels, immutable ISO dates and a close action, never a real command', async () => {
    const el = document.createElement('div');
    document.body.append(el);
    const open = ref(true);
    const sample = {
      deviceId: 'sample-gb-gate',
      history: [
        { at: '2026-12-08T08:00:00Z', kind: 'OFFLINE', summary: '模拟断开' },
        { at: '2026-12-08T07:00:00Z', kind: 'REGISTER', summary: '模拟注册' },
      ],
      name: '模拟国标东门',
      protocol: 'GB28181',
    } as const;
    const app = createApp({
      render: () => h(SampleDeviceHistory, {
        sample: open.value ? { ...sample, history: [...sample.history] } : null,
        onClose: () => { open.value = false; },
      }),
    });
    app.mount(el);
    mounted.push(() => { app.unmount(); el.remove(); });
    const dialog = el.querySelector('[role="dialog"]');
    expect(dialog?.getAttribute('aria-label')).toBe('模拟国标东门');
    expect(dialog?.textContent).toContain('模拟离线');
    expect(dialog?.textContent).toContain('不是设备真实上报');
    expect(dialog?.querySelectorAll('li')).toHaveLength(2);
    expect(dialog?.querySelector('time')?.dateTime).toBe('2026-12-08T08:00:00Z');
    expect([...dialog!.querySelectorAll('button')].map((el) => el.textContent)).toEqual(['关闭']);
    dialog?.querySelector('button')?.click();
    await nextTick();
    expect(el.querySelector('[role="dialog"]')).toBeNull();
  });
  it('opens the read-only timeline from a protocol list without additional API requests', async () => {
    get.mockResolvedValueOnce({ data: { code: 0, data: {
      sampleDevices: [
        { deviceId:'sample-onvif',name:'模拟 ONVIF 摄像机',protocol:'ONVIF',
          history:[{at:'2026-12-08T08:00:00Z',kind:'DISCOVERY',summary:'模拟网络发现'}] },
        { deviceId:'sample-gb', name:'模拟国标机位', protocol:'GB28181' },
      ],
    } } });
    const el = document.createElement('div');
    document.body.append(el);
    const app = createApp(DeviceStartupSamples, { protocol: 'ONVIF' });
    app.mount(el);
    mounted.push(() => { app.unmount(); el.remove(); });
    await vi.waitFor(() => expect(el.querySelector('[aria-haspopup="dialog"]')).not.toBeNull());
    const button = el.querySelector<HTMLButtonElement>('button[aria-haspopup="dialog"]');
    expect(button?.textContent).toContain('模拟离线');
    expect(el.textContent).not.toContain('模拟国标机位');
    button?.click();
    await nextTick();
    expect(el.querySelector('[role="dialog"]')?.textContent).toContain('模拟网络发现');
    expect(get).toHaveBeenCalledTimes(1);
  });

});
