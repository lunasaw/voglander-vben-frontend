import { flushPromises, mount } from '@vue/test-utils';

import { afterEach, describe, expect, it, vi } from 'vitest';

import Startup from './index.vue';

const { get } = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('#/api/request', () => ({ requestClient: { get } }));
vi.mock('vue-router', () => ({ useRouter: () => ({ hasRoute: () => false }) }));
vi.mock('ant-design-vue', () => ({
  Alert: { template: '<div />' },
  Button: { template: '<button><slot /></button>' },
  Skeleton: { template: '<div />' },
}));

const time = '2026-12-08T02:00:00Z';
const original = {
  observedAt: time,
  items: [
    { id: 'database', status: 'UP', reason: 'PROBE_OK', observedAt: time },
  ],
};
const note = '历史合成示例，只展示摘要；未启用运行，也不代表插件已发布。';
const base = Array.from({ length: 8 }, (_, i) => ({
  id: `startup-legacy-${i}`,
  category: 'LEGACY',
  title: '旧示例',
  type: '示例值',
  exampleValue: '示例',
  note: '',
}));
const face = {
  id: 'startup-historical-vision-face-offline',
  category: 'VISION',
  title: '虚构面部类别',
  type: '离线录像样例',
  exampleValue: '已核验历史素材',
  note,
};
const person = {
  id: 'startup-historical-vision-person-online',
  category: 'VISION',
  title: '虚构人形类别',
  type: '模拟流历史样例',
  exampleValue: '缺少历史素材',
  note,
};
function setup(read: () => unknown) {
  get.mockImplementation(async (url: string) => {
    if (url === '/business-settings/startup-analysis') return original;
    if (url === '/business-settings/startup-samples') return read();
    throw new Error('unexpected request');
  });
  return mount(Startup);
}
const pack = (items: unknown[]) => ({
  schemaVersion: 1,
  source: 'STARTUP_SAMPLE',
  items,
});
const selector = '[data-testid="startup-vision-history"]';
afterEach(() => get.mockReset());

describe('read-only historical vision startup samples', () => {
  it('uses the authorized summary read; shows verified/missing independently of runtime without showing arbitrary fields', async () => {
    const page = setup(() =>
      pack([
        ...base,
        person,
        {
          ...face,
          path: '/private/clip.mp4',
          url: 'https://example.invalid/clip',
        },
        face,
        { ...person, id: 'unexpected', exampleValue: '已发布' },
        {
          ...face,
          id: 'startup-historical-vision-face-online',
          title: 'https://example.invalid/secret',
        },
      ]),
    );
    try {
      await flushPromises();
      expect(get).toHaveBeenCalledWith(
        '/business-settings/startup-samples',
        expect.objectContaining({
          signal: expect.any(AbortSignal),
          suppressGlobalError: true,
        }),
      );
      expect(
        page.get('[data-testid="startup-status-database"]').text(),
      ).toContain('就绪');
      const block = page.get(selector);
      expect(block.text()).toContain('历史合成');
      expect(block.text()).toContain('不代表插件已发布');
      expect(block.text()).toContain('已核验历史素材');
      expect(block.text()).toContain('缺少历史素材');
      expect(block.text()).not.toMatch(/example\.invalid|\/private\//);
      expect(block.findAll('li').map((row) => row.find('h3').text())).toEqual([
        '虚构面部类别',
        '虚构人形类别',
      ]);
      expect(block.findAll('a, button, video')).toHaveLength(0);
    } finally {
      page.unmount();
    }
  });

  it.each([403, 404, 503, 'old8', 'malformed'])(
    'keeps diagnostics and no history for %s',
    async (input) => {
      const page = setup(() => {
        if (typeof input === 'number')
          throw Object.assign(new Error(`HTTP ${input}`), {
            response: { status: input },
          });
        return input === 'old8'
          ? pack(base)
          : { schemaVersion: 2, source: 'STARTUP_SAMPLE', items: [face] };
      });
      try {
        await flushPromises();
        expect(page.find(selector).exists()).toBe(false);
        expect(
          page.get('[data-testid="startup-status-database"]').text(),
        ).toContain('就绪');
      } finally {
        page.unmount();
      }
    },
  );

  it('clears history when refresh loses authorization and ignores older responses', async () => {
    const deferred: { resolve?: (value: unknown) => void } = {};
    let reads = 0;
    const page = setup(() => {
      reads++;
      if (reads === 1) return pack([face]);
      if (reads === 2)
        return new Promise((resolve) => {
          deferred.resolve = resolve;
        });
      throw Object.assign(new Error('HTTP 403'), { response: { status: 403 } });
    });
    try {
      await flushPromises();
      expect(page.find(selector).exists()).toBe(true);
      const refresh = page.get('[data-testid="startup-analysis-refresh"]');
      await refresh.trigger('click');
      await flushPromises();
      expect(page.find(selector).exists()).toBe(false);
      await refresh.trigger('click');
      await flushPromises();
      deferred.resolve?.(pack([person]));
      await flushPromises();
      expect(page.find(selector).exists()).toBe(false);
    } finally {
      page.unmount();
    }
  });
});
