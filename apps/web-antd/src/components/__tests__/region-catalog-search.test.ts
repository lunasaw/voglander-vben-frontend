import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';

import RegionCatalogSearch from '../RegionCatalogSearch.vue';

const region = {
  code: '440100',
  hasChildren: true,
  label: '广州市',
  level: 'CITY',
};
const result = {
  items: [region],
  providerStatus: 'NOT_REQUESTED' as const,
  regionVersion: 'fixture-v1',
  source: 'offline' as const,
};

describe('shared administrative-code lookup', () => {
  it('finds any level without a provider key and emits only a canonical result', async () => {
    const lookup = vi.fn().mockResolvedValue(result);
    const wrapper = mount(RegionCatalogSearch, {
      props: { lookup, regionVersion: 'fixture-v1' },
    });
    await wrapper.get('input').setValue(' 440100 ');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(lookup).toHaveBeenCalledWith(
      { q: '440100', regionVersion: 'fixture-v1', source: 'offline' },
      expect.any(AbortSignal),
    );
    await wrapper
      .get('[data-testid="region-catalog-result-440100"]')
      .trigger('click');
    expect(wrapper.emitted('select')).toEqual([[region, 'fixture-v1']]);
    wrapper.unmount();
  });

  it('discards an in-flight result when the query or catalog version changes', async () => {
    let respond: (value: typeof result) => void = () => {};
    const lookup = vi.fn().mockImplementation(
      () =>
        new Promise((resolve) => {
          respond = resolve;
        }),
    );
    const wrapper = mount(RegionCatalogSearch, {
      props: { lookup, regionVersion: 'fixture-v1' },
    });
    await wrapper.get('input').setValue('广州');
    await wrapper.get('form').trigger('submit');
    const signal = lookup.mock.calls[0]?.[1] as AbortSignal;
    await wrapper.setProps({ regionVersion: 'fixture-v2' });
    expect(signal.aborted).toBe(true);
    respond(result);
    await flushPromises();
    expect(
      wrapper.find('[data-testid="region-catalog-result-440100"]').exists(),
    ).toBe(false);
    wrapper.unmount();
  });

  it('rejects a mismatched response version, leaving hierarchy browsing available', async () => {
    const lookup = vi
      .fn()
      .mockResolvedValue({ ...result, regionVersion: 'wrong' });
    const wrapper = mount(RegionCatalogSearch, {
      props: { lookup, regionVersion: 'fixture-v1' },
    });
    await wrapper.get('input').setValue('广州');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(wrapper.get('[role="alert"]').text()).toContain('版本');
    expect(
      wrapper.find('[data-testid="region-catalog-result-440100"]').exists(),
    ).toBe(false);
    wrapper.unmount();
  });
  it('keeps canonical results when explicitly selected online assistance has no key', async () => {
    const lookup = vi
      .fn()
      .mockResolvedValueOnce(result)
      .mockResolvedValueOnce({ ...result, providerStatus: 'DISABLED' });
    const wrapper = mount(RegionCatalogSearch, {
      props: { lookup, regionVersion: 'fixture-v1' },
    });
    await wrapper.get('input').setValue('广州');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(lookup).toHaveBeenCalledTimes(1);
    const online = wrapper
      .findAll('button')
      .find((button) => button.text() === '核对下级');
    expect(online).toBeTruthy();
    await online?.trigger('click');
    await flushPromises();
    expect(lookup.mock.calls[1]?.[0]).toEqual({
      q: '440100',
      regionVersion: 'fixture-v1',
      source: 'amap',
    });
    expect(wrapper.get('[role="status"]').text()).toContain('仍使用本地目录');
    await wrapper
      .get('[data-testid="region-catalog-result-440100"]')
      .trigger('click');
    expect(wrapper.emitted('select')).toEqual([[region, 'fixture-v1']]);
    wrapper.unmount();
  });
});
