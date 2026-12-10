import type { ImageApi } from '#/api/image';

import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';

import CollectionRegionPicker from '../collection/components/CollectionRegionPicker.vue';

const catalog = vi.hoisted(() => ({ list: vi.fn(), lookup: vi.fn() }));
vi.mock('#/api/image', () => ({
  getImageCollectionRegions: catalog.list,
  lookupImageCollectionRegions: catalog.lookup,
}));

const region = (
  code: string,
  label: string,
  hasChildren = false,
): ImageApi.CollectionRegion => ({
  code,
  hasChildren,
  label,
  level: hasChildren ? 'PROVINCE' : 'CITY',
});
const page = (...items: ImageApi.CollectionRegion[]) => ({
  items,
  regionVersion: 'fixture-v1',
});
function mountPicker() {
  return mount(CollectionRegionPicker, {
    global: {
      stubs: {
        AAlert: true,
        AButton: { template: '<button><slot /></button>' },
        ASpace: { template: '<div><slot /></div>' },
        ATag: true,
        Alert: true,
        Button: { template: '<button><slot /></button>' },
        Space: { template: '<div><slot /></div>' },
        Tag: true,
      },
    },
  });
}

describe('collection administrative region picker', () => {
  it('aborts a superseded branch request, keeping only the current hierarchy', async () => {
    let pending: (result: ReturnType<typeof page>) => void = () => {};
    catalog.list.mockReset();
    catalog.list.mockImplementation((params) => {
      if (!params.parentCode)
        return Promise.resolve(
          page(region('440000', '广东', true), region('350000', '福建', true)),
        );
      if (params.parentCode === '440000')
        return new Promise((resolve) => {
          pending = resolve;
        });
      return Promise.resolve(page(region('350100', '福州')));
    });
    const wrapper = mountPicker();
    try {
      await wrapper.get('button').trigger('click');
      await flushPromises();
      await wrapper.get('[data-testid="image-region-440000"]').trigger('click');
      const older = catalog.list.mock.calls[1]?.[1] as AbortSignal;
      await wrapper.get('[data-testid="region-picker-root"]').trigger('click');
      await flushPromises();
      await wrapper.get('[data-testid="image-region-350000"]').trigger('click');
      await flushPromises();
      expect(older.aborted).toBe(true);
      pending(page(region('440100', '广州')));
      await flushPromises();
      expect(wrapper.text()).toContain('福州');
      expect(wrapper.text()).not.toContain('广州');
      expect(wrapper.emitted('update:modelValue')).toBeUndefined();
      await wrapper.get('[data-testid="image-region-apply"]').trigger('click');
      expect(wrapper.emitted('update:modelValue')?.at(-1)).toEqual([
        { regionCode: '350000', regionVersion: 'fixture-v1' },
      ]);
    } finally {
      wrapper.unmount();
    }
  });

  it('selects a canonical city by code from the image collection picker without AMap', async () => {
    const city = region('440100', '广州');
    catalog.list
      .mockReset()
      .mockResolvedValue(page(region('440000', '广东', true)));
    catalog.lookup.mockReset().mockResolvedValue({
      ...page(city),
      providerStatus: 'NOT_REQUESTED',
      source: 'offline',
    });
    const wrapper = mountPicker();
    try {
      await wrapper.get('button').trigger('click');
      await flushPromises();
      await wrapper
        .get('input[aria-label="搜索全部行政区"]')
        .setValue('440100');
      await wrapper.get('form').trigger('submit');
      await flushPromises();
      await wrapper
        .get('[data-testid="region-catalog-result-440100"]')
        .trigger('click');
      expect(wrapper.emitted('update:modelValue')).toBeUndefined();
      await wrapper.get('[data-testid="image-region-apply"]').trigger('click');
      expect(wrapper.emitted('update:modelValue')?.at(-1)).toEqual([
        { regionCode: '440100', regionVersion: 'fixture-v1' },
      ]);
      expect(catalog.lookup).toHaveBeenCalledWith(
        { q: '440100', regionVersion: 'fixture-v1', source: 'offline' },
        expect.any(AbortSignal),
      );
    } finally {
      wrapper.unmount();
    }
  });
  it('does not apply an in-progress regional change when the panel is collapsed', async () => {
    catalog.list.mockReset().mockResolvedValue(page(region('440100', '广州')));
    const wrapper = mountPicker();
    try {
      await wrapper.get('[data-testid="image-region-open"]').trigger('click');
      await flushPromises();
      await wrapper.get('[data-testid="image-region-440100"]').trigger('click');
      await wrapper.get('[data-testid="image-region-open"]').trigger('click');
      expect(
        wrapper.find('[data-testid="shared-region-catalog-picker"]').exists(),
      ).toBe(false);
      expect(wrapper.emitted('update:modelValue')).toBeUndefined();
    } finally {
      wrapper.unmount();
    }
  });
});
