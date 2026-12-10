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

it('tracks the selected recording through its presented frame on the channel page', async () => {
  const record = { startTime: '2026-01-01T00:00:00', endTime: '2026-01-01T00:00:04' };
  api.queryChannelRecordings.mockResolvedValue([record]);
  api.liveStart.mockResolvedValue({ streamId: 'synthetic-live' });
  api.liveStop.mockResolvedValue(true);
  api.startChannelPlayback.mockResolvedValue({ streamId: 'synthetic-record' });
  api.negotiateDeviceWebRtc.mockResolvedValue('answer');
  const measures = [];
  vi.spyOn(performance, 'getEntriesByName').mockReturnValue([{}]);
  vi.spyOn(performance, 'measure').mockImplementation(name => measures.push(name));
  class Peer {
    addTransceiver() {}
    createOffer() { return {}; }
    setLocalDescription() {}
    setRemoteDescription() {
      this.ontrack({ track: { kind: 'video' }, streams: [{}] });
      this.iceConnectionState = 'connected';
      this.oniceconnectionstatechange?.();
    }
    close() {}
  }
  vi.stubGlobal('RTCPeerConnection', Peer);
  const wrapper = mount(ChannelStream, { props: { channelId: 'ch', deviceId: 'fixture', title: 'fixture' } });
  try {
    await flushPromises();
    expect(measures).toEqual([]);
    await wrapper.findAll('button').find(b => b.text() === '录像回放').trigger('click');
    const inputs = wrapper.findAll('input');
    await inputs[0].setValue(record.startTime);
    await inputs[1].setValue(record.endTime);
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    const video = wrapper.get('video').element;
    Object.defineProperty(video, "srcObject", { configurable: true, writable: true, value: null });
    let present;
    video.requestVideoFrameCallback = fn => { present = fn; return 7; };
    video.cancelVideoFrameCallback = vi.fn();
    await wrapper.get('.record-list button').trigger('click');
    await flushPromises();
    expect(api.startChannelPlayback).toHaveBeenCalledOnce();
    expect(measures).toEqual(['request-start','session-ready','sdp-answer','ice-connected'].map(n => 'record-playback/' + n));
    present();
    expect(measures.at(-1)).toBe('record-playback/first-presented-frame');
    await wrapper.findAll('button').find(b => b.text() === '停止').trigger('click');
    await flushPromises();
    expect(api.liveStop).toHaveBeenCalledWith('synthetic-record');
  } finally {
    wrapper.unmount();
  }
});
