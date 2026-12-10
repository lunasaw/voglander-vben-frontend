import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';

import ManagedDeviceSelect from './ManagedDeviceSelect.vue';

const { getDevicePage } = vi.hoisted(() => ({ getDevicePage: vi.fn() }));
vi.mock('#/api/device', () => ({ getDevicePage }));
vi.mock('ant-design-vue', () => ({
  Select: {
    name: 'Select',
    props: ['options', 'value'],
    emits: ['dropdown-visible-change', 'search', 'change'],
    template: '<div />',
  },
}));

afterEach(() => {
  vi.useRealTimers();
  vi.resetAllMocks();
});

describe('managed device picker', () => {
  it('queries on open, keeps legacy values, debounces names and excludes another row’s assignment', async () => {
    vi.useFakeTimers();
    getDevicePage.mockImplementation(async (_page, terms) => ({
      items: terms?.name ? [
        { deviceId: 'taken', name: 'Gate A' },
        { deviceId: 'available', name: 'Gate B' },
      ] : [],
      total: terms?.name ? 2 : 0,
    }));
    const w = mount(ManagedDeviceSelect, {
      props: { assigned: new Set(['taken']), disabled: false, value: 'legacy-id' },
    });
    const select = w.getComponent({ name: 'Select' });
    expect(getDevicePage).not.toHaveBeenCalled();
    select.vm.$emit('dropdown-visible-change', true);
    await flushPromises();
    expect(select.props('options')).toEqual([{ label: 'legacy-id', value: 'legacy-id' }]);
    select.vm.$emit('search', 'Ga');
    select.vm.$emit('search', 'Gate');
    await vi.advanceTimersByTimeAsync(250);
    await flushPromises();
    expect(getDevicePage).toHaveBeenCalledTimes(3);
    expect(getDevicePage.mock.calls[1]?.[1]).toEqual({ name: 'Gate' });
    expect(getDevicePage.mock.calls[2]?.[1]).toEqual({ deviceId: 'Gate' });
    expect(select.props('options')).toEqual([
      { label: 'legacy-id', value: 'legacy-id' },
      { label: 'Gate B（available）', value: 'available' },
    ]);
    select.vm.$emit('change', 'not-listed');
    select.vm.$emit('change', 'taken');
    select.vm.$emit('change', 'available');
    expect(w.emitted('select')).toEqual([['available']]);
    w.unmount();
  });
});
