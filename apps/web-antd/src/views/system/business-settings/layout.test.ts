import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';

import Settings from './index.vue';

const { get, put } = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn() }));
vi.mock('#/locales', () => ({ $t: (key: string) => key }));
vi.mock('./SipServerSettings.vue', () => ({
  default: { template: '<div>GB28181 SIP Server</div>' },
}));
vi.mock('#/api/request', () => ({ requestClient: { get, put } }));
vi.mock('@vben/common-ui', () => ({
  Page: { props: ['contentClass'], template: '<div :class="contentClass"><slot /></div>' },
}));
vi.mock('vue-router', () => ({ useRouter: () => ({ hasRoute: () => false }) }));
vi.mock('ant-design-vue', () => ({
  Alert: { template: '<div><slot /></div>' },
  Button: { template: '<button type="button"><slot /></button>' },
  Card: { template: '<div><slot name="extra" /><slot /></div>' },
  Popconfirm: { template: '<div><slot /></div>' },
  Skeleton: { template: '<div />' },
  Space: { template: '<div><slot /></div>' },
  Tag: { template: '<span><slot /></span>' },
}));
vi.mock(
  '../../image/collection/components/CollectionRegionAssignments.vue',
  () => ({
    default: { template: '<div>绑定组件</div>' },
  }),
);

afterEach(() => vi.resetAllMocks());

describe('business settings category layout', () => {
  it('changes the visible category without changing the route or discarding input and never echoes secrets', async () => {
    get.mockImplementation(async (endpoint) => {
      if (endpoint.endsWith('/amap'))
        return {
          mapEnabled: true,
          ready: true,
          webKey: 'fixture_public',
          securityCodeConfigured: true,
        };
      if (endpoint.endsWith('/route')) return { configured: true };
      return { available: true, enabled: true };
    });
    const page = mount(Settings, { attachTo: document.body });
    try {
      await flushPromises();
      expect(page.classes()).toContain('bg-card');
      expect(page.get('main').attributes('aria-label')).toBe('业务设置');
      expect(page.find('h1').exists()).toBe(false);
      expect(page.find('.settings-head').exists()).toBe(false);
      const webKey = page.get<HTMLInputElement>('#amap-web-key');
      const secret = page.get<HTMLInputElement>('#amap-security-code');
      const routeKey = page.get<HTMLInputElement>('#amap-route-key');
      expect(webKey.element.value).toBe('fixture_public');
      expect(secret.element.type).toBe('password');
      expect(secret.element.value).toBe('');
      expect(routeKey.element.value).toBe('');
      await webKey.setValue('fixture_draft');
      await page.get('[data-testid="settings-tab-sip"]').trigger('click');
      expect(page.get('#settings-sip').text()).toContain('GB28181 SIP Server');
      expect(page.find('[data-testid="settings-tab-plugins"]').exists()).toBe(true);
      await page.get('[data-testid="settings-tab-protocol"]').trigger('click');
      expect(
        page
          .get('[data-testid="settings-tab-protocol"]')
          .attributes('aria-pressed'),
      ).toBe('true');
      expect(page.get('#settings-map').isVisible()).toBe(false);
      expect(page.get('#settings-protocol').isVisible()).toBe(true);
      expect(page.get('nav').findAll('a')).toHaveLength(0);
      await page.get('[data-testid="settings-tab-map"]').trigger('click');
      expect(webKey.element.value).toBe('fixture_draft');
      expect(put).not.toHaveBeenCalled();
    } finally {
      page.unmount();
    }
  });
});
