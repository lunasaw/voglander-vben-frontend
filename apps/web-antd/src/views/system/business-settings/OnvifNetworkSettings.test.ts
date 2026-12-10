import { flushPromises, mount } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import OnvifNetworkSettings from './OnvifNetworkSettings.vue';

const { call } = vi.hoisted(() => ({ call: vi.fn() }));
vi.mock('#/api/system/onvif-network', () => ({
  getOnvifNetworkSettings: () => call('GET'),
  saveOnvifNetworkSettings: (body: unknown) => call('PUT', body),
  onvifSettingsErrorStatus: (error: { status?: number }) => error.status,
}));
vi.mock('ant-design-vue', () => ({
  Alert: { props: ['message'], template: '<div>{{ message }}</div>' },
  Button: { props: ['htmlType', 'loading'], template: '<button :type="htmlType || \'button\'"><slot /></button>' },
  Skeleton: { template: '<div />' },
  Tag: { template: '<span><slot /></span>' },
}));

const defaults = {
  allowedSubnets: [],
  discoveryEnabled: false,
  limitToDeploymentSubnets: false,
  usingDeploymentDefaults: true,
  version: 0,
};

beforeEach(() => call.mockReset().mockResolvedValue(defaults));

describe('ONVIF network settings', () => {
  it('only persists an explicit submit, sending the loaded version and normalized entries', async () => {
    const page = mount(OnvifNetworkSettings);
    await flushPromises();
    expect(page.text()).toContain('部署默认值');
    expect(page.get<HTMLInputElement>('#onvif-discovery').element.checked).toBe(false);
    await page.get('#onvif-subnets').setValue(' 192.168.1.0/24,\n192.168.2.9/32 ');
    await page.get('#onvif-discovery').setValue(true);
    expect(call).toHaveBeenCalledTimes(1);
    call.mockResolvedValueOnce({
      ...defaults, version: 1, allowedSubnets: ['192.168.1.0/24', '192.168.2.9/32'],
      discoveryEnabled: true, usingDeploymentDefaults: false,
    });
    await page.get('form').trigger('submit');
    await flushPromises();
    expect(call).toHaveBeenLastCalledWith('PUT', {
      allowedSubnets: ['192.168.1.0/24', '192.168.2.9/32'], discoveryEnabled: true, expectedVersion: 0,
    });
    expect(page.text()).toContain('已保存');
  });

  it('preserves the draft on conflict and will not overwrite until latest settings are reloaded', async () => {
    const page = mount(OnvifNetworkSettings);
    await flushPromises();
    await page.get('#onvif-subnets').setValue('10.0.0.0/24');
    call.mockRejectedValueOnce({ status: 409 });
    await page.get('form').trigger('submit');
    await flushPromises();
    expect(page.text()).toContain('已被其他管理员更新');
    expect(page.get<HTMLTextAreaElement>('#onvif-subnets').element.value).toBe('10.0.0.0/24');
    await page.get('form').trigger('submit');
    expect(call).toHaveBeenCalledTimes(2);
    call.mockResolvedValueOnce({ ...defaults, allowedSubnets: ['10.0.1.0/24'], version: 2 });
    await page.get('[data-testid="onvif-reload"]').trigger('click');
    await flushPromises();
    expect(page.get<HTMLTextAreaElement>('#onvif-subnets').element.value).toBe('10.0.1.0/24');
    await page.get('#onvif-subnets').setValue('10.0.2.0/24');
    await page.get('form').trigger('submit');
    expect(call).toHaveBeenLastCalledWith('PUT', {
      allowedSubnets: ['10.0.2.0/24'], discoveryEnabled: false, expectedVersion: 2,
    });
  });

  it('will not send a write for empty discovery allowlist; keeps input after validation errors', async () => {
    const page = mount(OnvifNetworkSettings);
    await flushPromises();
    await page.get('#onvif-discovery').setValue(true);
    await page.get('form').trigger('submit');
    expect(page.text()).toContain('至少填写一个允许网段');
    expect(call).toHaveBeenCalledTimes(1);

    await page.get('#onvif-subnets').setValue('invalid-value');
    call.mockRejectedValueOnce({ status: 400 });
    await page.get('form').trigger('submit');
    await flushPromises();
    expect(page.text()).toContain('网段格式不正确');
    expect(page.get<HTMLTextAreaElement>('#onvif-subnets').element.value).toBe('invalid-value');
  });

  it.each([[403, '站点管理员'], [503, '暂不可用']])('does not expose an editable form after read failure %i', async (status, label) => {
    call.mockRejectedValueOnce({ status });
    const page = mount(OnvifNetworkSettings);
    await flushPromises();
    expect(page.text()).toContain(label);
    expect(page.find('form').exists()).toBe(false);
    expect(call).toHaveBeenCalledTimes(1);
  });
});
