import { flushPromises, mount } from '@vue/test-utils';

import { afterEach, expect, it, vi } from 'vitest';

import AssetThumbnail from './AssetThumbnail.vue';

const preview = vi.hoisted(() => ({
  load: vi.fn(async () => 'blob:thumbnail'),
  release: vi.fn(),
}));

vi.mock('#/composables/useImagePreview', () => ({
  useImagePreview: () => preview,
}));
vi.mock('#/locales', () => ({ $t: (key: string) => key }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it('同一批观察结果以最后一次可见性决定缩略图的加载和释放', async () => {
  let notify!: IntersectionObserverCallback;
  const disconnect = vi.fn();
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      disconnect = disconnect;
      observe = vi.fn();
      constructor(callback: IntersectionObserverCallback) {
        notify = callback;
      }
    },
  );

  const wrapper = mount(AssetThumbnail, {
    props: { assetId: 'preview', alt: '南门晨景' },
    global: { stubs: { Image: true, Button: true, Spin: true } },
  });
  const batch = (...states: boolean[]) =>
    notify(
      states.map(
        (isIntersecting) =>
          ({
            isIntersecting,
            target: wrapper.element,
          }) as IntersectionObserverEntry,
      ),
      {} as IntersectionObserver,
    );
  try {
    batch(false, true);
    await flushPromises();
    expect(preview.load).toHaveBeenCalledExactlyOnceWith('preview', 'gallery');
    expect(preview.release).not.toHaveBeenCalled();
    batch(true, false);
    expect(preview.release).toHaveBeenCalledExactlyOnceWith(
      'preview',
      'gallery',
    );
    expect(preview.load).toHaveBeenCalledTimes(1);
    batch(true);
    await flushPromises();
    expect(preview.load).toHaveBeenCalledTimes(2);
  } finally {
    wrapper.unmount();
  }
  expect(disconnect).toHaveBeenCalledOnce();
  expect(preview.release).toHaveBeenCalledTimes(2);
});
