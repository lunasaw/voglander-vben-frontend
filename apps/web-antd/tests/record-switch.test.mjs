import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, expect, it, vi } from 'vitest';
import ChannelStream from '../src/views/device/channel/modules/channel-stream.vue';

const api = vi.hoisted(() => ({
  getDevicePage: vi.fn(), liveKeepalive: vi.fn(), liveStart: vi.fn(), liveStop: vi.fn(),
  negotiateDeviceWebRtc: vi.fn(), queryChannelRecordings: vi.fn(), startChannelPlayback: vi.fn(),
}));
vi.mock('#/api/device', () => api);
vi.mock('../src/views/device/channel/modules/cloud-recording-panel.vue', () => ({ default: {} }));
vi.mock('ant-design-vue', () => ({
  Modal: { template: '<section><slot /></section>' }, Button: { template: '<button><slot /></button>' },
  Alert: { template: '<aside />' }, Spin: { template: '<i />' },
}));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it.each(['pending-live', 'releasing-live'])('starts one recording independently of %s and releases each owned reference', async mode => {
  vi.resetAllMocks();
  const live = Promise.withResolvers();
  const release = Promise.withResolvers();
  const first = Promise.withResolvers();
  const second = Promise.withResolvers();
  const rows = [0, 1].map(i => ({
    startTime: `2026-01-01T00:00:0${i}`, endTime: '2026-01-01T00:00:04',
  }));
  api.liveStart.mockImplementationOnce(() => mode === 'pending-live' ? live.promise : Promise.resolve({streamId:'old'}))
    .mockResolvedValueOnce({streamId:'new-live'});
  api.liveStop.mockImplementation(id => id === 'old' ? release.promise : Promise.resolve(true));
  api.startChannelPlayback.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
  api.queryChannelRecordings.mockResolvedValue(rows);
  api.negotiateDeviceWebRtc.mockResolvedValue('answer');
  vi.stubGlobal('RTCPeerConnection', class {
    addTransceiver() {} createOffer() { return {}; } setLocalDescription() {} setRemoteDescription() {} close() {}
  });
  const wrapper = mount(ChannelStream, { props: {channelId:'ch', deviceId:'fixture', title:'fixture'} });
  const click = async label => wrapper.findAll('button').find(b => b.text() === label).trigger('click');
  try {
    await flushPromises();
    expect(api.liveStart).toHaveBeenCalledTimes(1);
    await click('录像回放');
    const inputs = wrapper.findAll('input');
    await inputs[0].setValue(rows[0].startTime);
    await inputs[1].setValue(rows[0].endTime);
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(api.liveStop.mock.calls.length).toBe(mode === 'pending-live' ? 0 : 1);
    const buttons = wrapper.findAll('.record-list button');
    const baseline = api.negotiateDeviceWebRtc.mock.calls.length;
    await buttons[0].trigger('click');
    await flushPromises();
    expect(api.startChannelPlayback).toHaveBeenCalledTimes(1);
    // Supersede a pending recording. Its response must be released before the next acquire.
    await buttons[1].trigger('click');
    await flushPromises();
    expect(api.startChannelPlayback).toHaveBeenCalledTimes(1);
    first.resolve({streamId:'first'});
    await flushPromises();
    expect(api.startChannelPlayback.mock.calls.map(([r]) => r.startTime)).toEqual(rows.map(r => r.startTime));
    expect(api.liveStop.mock.calls.filter(([id]) => id === 'first')).toHaveLength(1);
    expect(api.negotiateDeviceWebRtc.mock.calls.length).toBe(baseline);
    // Stop the selected recording while its own acquisition is pending.
    await click('停止');
    second.resolve({streamId:'second'});
    await flushPromises();
    expect(api.liveStop.mock.calls.filter(([id]) => id === 'second')).toHaveLength(1);
    expect(api.negotiateDeviceWebRtc.mock.calls.length).toBe(baseline);
    await click('实时画面');
    await flushPromises();
    expect(api.liveStart).toHaveBeenCalledTimes(1);
    live.resolve({streamId:'old'});
    await flushPromises();
    expect(api.liveStop.mock.calls.filter(([id]) => id === 'old')).toHaveLength(1);
    expect(api.liveStart).toHaveBeenCalledTimes(1);
    release.resolve(true);
    await flushPromises();
    expect(api.liveStart).toHaveBeenCalledTimes(2);
    expect(api.negotiateDeviceWebRtc.mock.calls.slice(baseline).map(([id]) => id)).toEqual(['new-live']);
    await click('停止');
    await flushPromises();
    expect(api.liveStop.mock.calls.map(([id]) => id).sort()).toEqual(['first','new-live','old','second']);
  } finally { wrapper.unmount(); }
});
