import { flushPromises } from '@vue/test-utils';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { render, request } from './amap-test-helper';

afterEach(() => vi.resetAllMocks());

describe('business settings category layout', () => {
  it('changes the visible category without changing the route or discarding input and never echoes secrets', async () => {
    const page = await render();
    try {
      await flushPromises();
      expect(page.classes()).toContain('bg-card');
      expect(page.get('main').attributes('aria-label')).toBe('业务设置');
      expect(page.find('h1').exists()).toBe(false);
      expect(page.find('.settings-head').exists()).toBe(false);
      await page.get('#amap-route-edit').trigger('click');
      expect(page.get<HTMLInputElement>('#amap-route-key').element.value).toBe(
        '',
      );
      await page.get('.cancel').trigger('click');
      await page.get('#amap-edit').trigger('click');
      const webKey = page.get<HTMLInputElement>('#amap-web-key');
      const secret = page.get<HTMLInputElement>('#amap-security-code');
      expect(webKey.element.value).toBe('fixture_public');
      expect(secret.element.type).toBe('password');
      expect(secret.element.value).toBe('');
      await webKey.setValue('fixture_draft');
      await page.get('[data-testid="settings-tab-sip"]').trigger('click');
      expect(page.get('#settings-sip').text()).toContain('GB28181 SIP Server');
      expect(page.find('[data-testid="settings-tab-protocol"]').exists()).toBe(
        false,
      );
      expect(page.find('#settings-protocol').exists()).toBe(false);
      expect(page.find('[data-testid="settings-tab-plugins"]').exists()).toBe(
        true,
      );
      await page.get('[data-testid="settings-tab-regions"]').trigger('click');
      expect(
        page
          .get('[data-testid="settings-tab-regions"]')
          .attributes('aria-pressed'),
      ).toBe('true');
      expect(page.get('#settings-map').isVisible()).toBe(false);
      expect(page.get('#settings-regions').isVisible()).toBe(true);
      expect(page.get('nav').findAll('a')).toHaveLength(0);
      await page.get('[data-testid="settings-tab-map"]').trigger('click');
      expect(webKey.element.value).toBe('fixture_draft');
      expect(request).toHaveBeenCalledTimes(2);
    } finally {
      page.unmount();
    }
  });
});
