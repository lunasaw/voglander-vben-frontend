import { createRequire } from 'node:module';

import { flushPromises, mount } from '@vue/test-utils';

import { afterEach, expect, it, vi } from 'vitest';

import { menuIcons } from '../menu-icons';

const fromApp = createRequire(import.meta.url);
const startup = menuIcons();

afterEach(() => {
  vi.unstubAllGlobals();
});

it('renders menu names, aliases and registered SVGs offline, including an explicit unknown-icon fallback', async () => {
  const request = vi.fn();
  vi.stubGlobal('fetch', request);
  vi.stubGlobal('__VOG_MENU_ICONS__', startup);
  const { Icon, addIcon, listIcons } = await import('../src/local-icons');
  const view = mount(Icon, { props: { icon: 'mdi:cctv' } });
  for (const set of startup) {
    for (const key of [
      ...Object.keys(set.icons),
      ...Object.keys(set.aliases ?? {}),
    ]) {
      await view.setProps({ icon: `${set.prefix}:${key}` });
      expect(view.find('svg > *').exists()).toBe(true);
      expect(view.attributes('data-icon-fallback')).toBeUndefined();
    }
  }
  await view.setProps({ icon: 'svg:custom' });
  expect(view.attributes('data-icon-fallback')).toBe('true');
  addIcon('svg:custom', fromApp('@iconify/json/json/mdi.json').icons.cctv);
  await flushPromises();
  expect(listIcons('', 'svg')).toContain('svg:custom');
  expect(view.attributes('data-icon-fallback')).toBeUndefined();
  await view.setProps({ icon: 'unknown:unused' });
  expect(view.attributes('data-icon-fallback')).toBe('true');
  expect(view.find('svg > *').exists()).toBe(true);
  expect(request).not.toHaveBeenCalled();
  view.unmount();
});

it('resolves dynamic menu names and concurrent picker lookups from one local file per collection', async () => {
  vi.stubGlobal('__VOG_MENU_ICONS__', startup);
  const { Icon, fetchIconsData } = await import('../src/local-icons');
  const request = vi.fn(async (url: string) => {
    const prefix = url.includes('ant-design') ? 'ant-design' : 'carbon';
    return Response.json(fromApp(`@iconify/json/json/${prefix}.json`));
  });
  vi.stubGlobal('fetch', request);
  const view = mount(Icon, {
    props: { icon: 'carbon:airline-passenger-care' },
  });
  const [names, second, standard] = await Promise.all([
    fetchIconsData('carbon'),
    fetchIconsData('carbon'),
    fetchIconsData('ant-design'),
  ]);
  expect(request).toHaveBeenCalledTimes(2);
  for (const [url] of request.mock.calls) expect(url).toMatch(/^\/[^/]/);
  expect(names).toBe(second);
  expect(names).toContain('carbon:airline-passenger-care');
  expect(standard).toContain('ant-design:upload-outlined');
  await flushPromises();
  expect(view.attributes('data-icon-fallback')).toBeUndefined();
  expect(view.find('svg > *').exists()).toBe(true);
  view.unmount();
});
