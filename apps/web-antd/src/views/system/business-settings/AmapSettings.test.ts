import { flushPromises } from '@vue/test-utils';
import { expect, it } from 'vitest';
import { good, render, request } from './amap-test-helper';

it('requires replacement, locks, keeps a failed draft and refreshes only the saved panel', async () => {
  const page = await render({
    ...good,
    ready: false,
    securityCodeConfigured: false,
    securityCodeUnreadable: true,
    businessCode: 'AMAP_SECURITY_CODE_UNREADABLE',
  });
  try {
    await page.get('#amap-edit').trigger('click');
    const input = page.get<HTMLInputElement>('#amap-security-code');
    expect(input.element.type).toBe('password');
    expect(page.find('input[type=checkbox]').exists()).toBe(false);
    expect(page.get<HTMLInputElement>('#amap-web-key').element.value).toBe(
      good.webKey,
    );
    await page.get('.confirm').trigger('click');
    expect(request).toHaveBeenCalledTimes(2);
    expect(document.activeElement).toBe(input.element);
    const code = 'a'.repeat(32);
    await input.setValue(code);
    let fail!: (reason: unknown) => void;
    request.mockReturnValueOnce(
      new Promise((_, reject) => {
        fail = reject;
      }),
    );
    await page.get('.confirm').trigger('click');
    await page.get('.confirm').trigger('click');
    await page.get('.cancel').trigger('click');
    expect(request).toHaveBeenCalledTimes(3);
    fail({
      meta: { httpStatus: 503, businessCode: 'AMAP_SETTINGS_WRITE_FAILED' },
    });
    await flushPromises();
    expect(input.element.value === code).toBe(true);
    expect(page.text().includes(code)).toBe(false);
    request.mockResolvedValue(good);
    await page.get('.confirm').trigger('click');
    await flushPromises();
    expect(request).toHaveBeenCalledTimes(5);
    expect(request.mock.calls.at(-1)?.[0]).toBe('/business-settings/amap');
    expect(page.find('#amap-security-code').exists()).toBe(false);
    expect(document.activeElement).toBe(page.get('#amap-edit').element);
  } finally {
    page.unmount();
  }
});
it('disables replacement without encryption and keeps route independent', async () => {
  const page = await render({
    ...good,
    securityCodeUnreadable: true,
    businessCode: 'SERVER_SECRET_MISSING',
  });
  try {
    expect(page.find('#amap-edit').exists()).toBe(false);
    await page.get('#amap-route-edit').trigger('click');
    const input = page.get<HTMLInputElement>('#amap-route-key');
    expect(input.element.type).toBe('password');
    await input.setValue('b'.repeat(32));
    await page.get('.cancel').trigger('click');
    await page.get('#amap-route-edit').trigger('click');
    expect(page.get<HTMLInputElement>('#amap-route-key').element.value).toBe(
      '',
    );
    expect(request).toHaveBeenCalledTimes(2);
  } finally {
    page.unmount();
  }
});
