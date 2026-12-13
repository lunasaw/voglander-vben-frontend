import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';

import ManagedLabPanel from '../components/ManagedLabPanel.vue';

const calls = vi.hoisted(() => ({
  command: vi.fn().mockResolvedValue({ accepted: true }),
  device: vi.fn().mockResolvedValue(undefined),
  timeline: vi.fn().mockResolvedValue({
    items: [
      { at: 1700000000000, direction: 'PLATFORM_TO_DEVICE', fields: { direction: 'LEFT' }, seq: 1, topic: 'clientcmd.ptz' },
      { at: 1700000001000, direction: 'DEVICE_TO_PLATFORM', fields: { channelCount: 3 }, seq: 2, topic: 'device.catalog' },
    ],
    nextAfter: 2, reset: false,
  }),
}));
vi.mock('#/api/protocol-lab-managed', () => ({ managedLab: calls }));
vi.mock('@vben/hooks', () => ({ useAppConfig: () => ({ apiURL: '/api' }) }));
vi.mock('@vben/stores', () => ({ useAccessStore: () => ({ accessToken: 'test-bearer' }) }));
vi.mock('#/components/PtzControl.vue', () => ({
  default: { template: '<button id="ptz" @click="$emit(\'command\', { command: \'STOP\', deviceId: \'ignored\' })">PTZ</button>' },
}));
vi.mock('#/views/media/media-player/players/FlvPlayer.vue', () => ({
  default: { name: 'FlvPlayer', props: ['url', 'previewHeaders'], template: '<video />' },
}));
vi.mock('../components/SipTimeline.vue', () => ({
  default: { name: 'SipTimeline', props: ['events'], template: '<div />' },
}));

const config = {
  clientId: '34020000001320000001', clientIp: '127.0.0.1', clientPort: 5061,
  serverId: 's1', serverIp: '127.0.0.1', serverPort: 5060,
  serverDomain: '3402000000', targetCustomized: false, topics: [],
  transport: 'UDP' as const, managedLocal: true,
};

describe('managed GB lab console', () => {
  it('uses wire direction, scoped commands and authenticated video without query token', async () => {
    const page = mount(ManagedLabPanel, { props: { config } });
    try {
      await flushPromises();
      expect(page.text()).not.toContain('只操作本机隔离的模拟设备和媒体');
      const [device, platform] = page.findAllComponents({ name: 'SipTimeline' });
      expect(device!.props('events')).toMatchObject([{ topic: 'clientcmd.ptz', dir: 'in' }]);
      expect(platform!.props('events')).toMatchObject([{ topic: 'device.catalog', dir: 'out' }]);
      await page.get('#ptz').trigger('click');
      await flushPromises();
      expect(calls.command).toHaveBeenLastCalledWith('PTZ_STOP', expect.any(AbortSignal));

      await page.get('[data-testid="managed-platform-play"]').trigger('click');
      await flushPromises();
      const video = page.getComponent({ name: 'FlvPlayer' });
      expect(video.props('url')).toBe(window.location.origin + '/api/api/v1/lab/client/platform/media.flv');
      expect(video.props('previewHeaders')).toStrictEqual({ Authorization: 'Bearer test-bearer' });
      video.vm.$emit('playerReady');
      await flushPromises();
      expect(page.text()).toContain('已解码 · HTTP-FLV');
      await page.get('[data-testid="managed-platform-stop"]').trigger('click');
      await flushPromises();
      expect(page.findComponent({ name: 'FlvPlayer' }).exists()).toBe(false);
    } finally {
      page.unmount();
    }
  });
  it('dispatches only fixed isolated advanced commands and labels the scope', async () => {
    const page = mount(ManagedLabPanel, { props: { config } });
    try {
      await flushPromises();
      for (const action of [
        'REBOOT', 'RECORD_START', 'RECORD_STOP', 'RECORD_QUERY', 'PRESET_QUERY',
        'PRESET_SET_1', 'PRESET_CALL_1', 'PRESET_DELETE_1', 'GUARD_ARM',
        'GUARD_DISARM', 'CONFIG_BASIC_QUERY', 'POSITION_QUERY',
      ]) {
        await page.get(`[data-testid="managed-platform-${action.toLowerCase()}"]`).trigger('click');
        await flushPromises();
        expect(calls.command).toHaveBeenLastCalledWith(action, expect.any(AbortSignal));
        expect(page.text()).toContain('请以 SIP 时间线为准');
      }
      expect(page.text()).toContain('最近 10 分钟');
      expect(page.text()).toContain('隔离模式不提供语音广播');
      expect(page.find('[data-testid="managed-platform-broadcast"]').exists()).toBe(false);
      expect(page.find('input').exists()).toBe(false);
    } finally {
      page.unmount();
    }
  });

});
