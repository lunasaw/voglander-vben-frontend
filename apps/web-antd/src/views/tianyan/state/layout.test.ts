import { describe, expect, it } from 'vitest';
import { choosePlatformReturn, isTianyanMapFocus } from './layout';

describe('Tianyan-only layout', () => {
  it('does not change other routes, aliases, or persisted console mode', () => {
    const route = { name: 'TianyanWorkbench', path: '/tianyan', query: {} };
    expect(isTianyanMapFocus(route)).toBe(true);
    expect(isTianyanMapFocus({ ...route, name: 'VisionTasks' })).toBe(false);
    expect(isTianyanMapFocus({ ...route, path: '/other' })).toBe(false);
    expect(isTianyanMapFocus({ ...route, query: { layout: 'console' } })).toBe(
      false,
    );
  });
  it('uses only authorized internal platform pages for the return action', () => {
    const authorized = (path: string) => path === '/device/list';
    expect(
      choosePlatformReturn(
        [
          '/tianyan/',
          '//other.invalid',
          '/auth/login',
          '/admin',
          '/device/list?scope=demo',
        ],
        authorized,
      ),
    ).toBe('/device/list?scope=demo');
    expect(
      choosePlatformReturn(
        ['/tianyan?layout=console', 'https://other.invalid'],
        () => true,
      ),
    ).toBeUndefined();
  });
});
