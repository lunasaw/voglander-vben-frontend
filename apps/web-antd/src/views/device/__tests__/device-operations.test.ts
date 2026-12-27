import { flushPromises, mount } from '@vue/test-utils';
import { nextTick } from 'vue';

import { assert, beforeEach, describe, expect, it, vi } from 'vitest';

import channelList from '../../../../tests/e2e/pages/device/DeviceChannelList/contract.json';
import deviceList from '../../../../tests/e2e/pages/device/DeviceList/contract.json';
import DeviceOperations from '../modules/device-operations.vue';
import { configSnapshot } from '../modules/use-device-config';

/**
 * device-operations.vue —— 设备操作面板（§4.3）。
 *
 * 规格依据：GB28181-DEVICE-MANAGEMENT-FRONTEND-PLAN.md §4.3 / §1.2 / §1.3。
 *  - 查询/录像/报警/广播按钮 → 调 api/device 对应函数，携带 deviceId
 *  - 配置下载 → downloadConfig(deviceId, configType)（configType 后端 @NotBlank）
 *  - PtzControl emit command → ptzControl(payload)（复用 /ptz，与协议台同源）
 *  - 点播 → liveStart({deviceId, channelId}) 拿 playUrls → 打开 MediaPlayer（复用 /live）
 *  - 权限双重防护：无权限时不调 API 且 message.error
 *  - 无设备（device=null）时命令禁用
 */

vi.mock('#/locales', () => ({ $t: (k: string) => k }));

const m = vi.hoisted(() => ({
  hasAccess: vi.fn(() => true),
  messageError: vi.fn(),
  messageSuccess: vi.fn(),
  // api/device spies
  broadcast: vi.fn().mockResolvedValue(true),
  controlAlarm: vi.fn().mockResolvedValue(true),
  controlRecordStart: vi.fn().mockResolvedValue(true),
  controlRecordStop: vi.fn().mockResolvedValue(true),
  downloadConfig: vi.fn().mockResolvedValue(true),
  getDevicePage: vi.fn(),
  liveStop: vi.fn().mockResolvedValue(true),
  getDeviceChannelPage: vi.fn().mockResolvedValue({ total: 0, items: [] }),
  liveStart: vi.fn().mockResolvedValue(undefined),
  ptzControl: vi.fn().mockResolvedValue(true),
  queryAlarm: vi.fn().mockResolvedValue(true),
  queryCatalog: vi.fn().mockResolvedValue(true),
  queryDeviceInfo: vi.fn().mockResolvedValue(true),
  queryDeviceStatus: vi.fn().mockResolvedValue(true),
  queryMobilePosition: vi.fn().mockResolvedValue(true),
  queryPreset: vi.fn().mockResolvedValue(true),
  queryRecord: vi.fn().mockResolvedValue(true),
  toggleDeviceSubscription: vi.fn().mockResolvedValue(true),
}));

vi.mock('@vben/access', () => ({
  useAccess: () => ({ hasAccessByCodes: m.hasAccess }),
}));

vi.mock('#/api/device', () => ({
  broadcast: m.broadcast,
  controlAlarm: m.controlAlarm,
  controlRecordStart: m.controlRecordStart,
  controlRecordStop: m.controlRecordStop,
  downloadConfig: m.downloadConfig,
  getDevicePage: m.getDevicePage,
  liveStop: m.liveStop,
  getDeviceChannelPage: m.getDeviceChannelPage,
  liveStart: m.liveStart,
  ptzControl: m.ptzControl,
  queryAlarm: m.queryAlarm,
  queryCatalog: m.queryCatalog,
  queryDeviceInfo: m.queryDeviceInfo,
  queryDeviceStatus: m.queryDeviceStatus,
  queryMobilePosition: m.queryMobilePosition,
  queryPreset: m.queryPreset,
  queryRecord: m.queryRecord,
  toggleDeviceSubscription: m.toggleDeviceSubscription,
}));

vi.mock('ant-design-vue', () => ({
  Button: {
    name: 'Button',
    props: ['disabled', 'loading', 'type', 'danger', 'size'],
    emits: ['click'],
    template:
      '<button :disabled="disabled" @click="$emit(\'click\', $event)"><slot/></button>',
  },
  Card: { name: 'Card', template: '<div class="card"><slot/></div>' },
  Descriptions: {
    name: 'Descriptions',
    template: '<div class="descriptions"><slot/></div>',
  },
  DescriptionsItem: {
    name: 'DescriptionsItem',
    template: '<div class="desc-item"><slot/></div>',
  },
  Divider: { name: 'Divider', template: '<hr/>' },
  message: { error: m.messageError, success: m.messageSuccess },
  Select: {
    name: 'Select',
    props: ['value', 'options'],
    emits: ['update:value'],
    template: '<select class="select"></select>',
  },
  Space: { name: 'Space', template: '<div class="space"><slot/></div>' },
  // 订阅开关：受控 :checked，点击 emit change(!checked)（模拟 ant Switch 切换）。
  Switch: {
    name: 'Switch',
    props: ['checked', 'loading', 'disabled', 'size'],
    emits: ['change'],
    template:
      '<button class="switch" :disabled="disabled" @click="$emit(\'change\', !checked)"></button>',
  },
}));

const device = {
  id: 1,
  deviceId: 'd1',
  name: 'cam',
  status: 1,
  statusName: '在线',
  channelCount: 4,
  keepaliveTime: 1000,
  subscription: { catalog: false, position: false, alarm: false },
};

function mountPanel(props: Record<string, any> = {}) {
  return mount(DeviceOperations, {
    props: { device, ...props },
    global: {
      stubs: {
        GbTalkButton: {
          props: ['channelId', 'deviceId', 'broadcast'],
          template: '<div class="broadcast-stub">{{ channelId }}</div>',
        },
        PtzControl: {
          name: 'PtzControl',
          props: ['deviceId', 'channelId', 'disabled', 'speed', 'labelPrefix'],
          emits: ['command'],
          template:
            '<div class="ptz-stub" @click="$emit(\'command\', { deviceId, channelId, command: \'UP\', speed: 128 })" />',
        },
        MediaPlayer: {
          name: 'MediaPlayer',
          props: ['open', 'playUrls', 'title', 'format'],
          emits: ['close'],
          template:
            '<div class="media-player-stub" :data-open="String(open)" @click="$emit(\'close\')" />',
        },
        SipTimeline: { template: '<div class="sip-timeline-stub" />' },
      },
    },
  });
}

function buttonByText(wrapper: any, text: string) {
  return wrapper.findAll('button').find((b: any) => b.text() === text);
}

beforeEach(() => {
  m.hasAccess.mockReset().mockReturnValue(true);
  m.messageError.mockReset();
  m.messageSuccess.mockReset();
  for (const k of [
    'broadcast',
    'controlAlarm',
    'controlRecordStart',
    'controlRecordStop',
    'downloadConfig',
    'getDeviceChannelPage',
    'getDevicePage',
    'liveStart',
    'liveStop',
    'ptzControl',
    'queryAlarm',
    'queryCatalog',
    'queryDeviceInfo',
    'queryDeviceStatus',
    'queryMobilePosition',
    'queryPreset',
    'queryRecord',
    'toggleDeviceSubscription',
  ] as const) {
    m[k].mockReset().mockResolvedValue(k === 'liveStart' ? undefined : true);
  }
  // 通道下拉默认空集（保持 channelId 回退 deviceId+'01'）。
  m.getDeviceChannelPage.mockResolvedValue({ total: 0, items: [] });
});

describe('deviceOperations —— 详情概览跟随设备回执', () => {
  it('重启后更新注册信息和心跳，事件滚出时间线也不回退到打开抽屉时的旧值', async () => {
    const wrapper = mountPanel();
    const ev = (
      topic: string,
      seq: number,
      data: Record<string, unknown> = {},
    ) => ({
      topic,
      ts: seq * 60_000,
      seq,
      dir: 'out' as const,
      data: { deviceId: device.deviceId, ...data },
    });
    await wrapper.setProps({ events: [ev('device.offline', 1)] });
    expect(wrapper.get('.band-status').text()).toBe('device.status.offline');
    await wrapper.setProps({
      events: [
        ev('device.register', 2, {
          remoteIp: '192.0.2.10',
          remotePort: 20_371,
        }),
        ev('device.catalog', 3, { channelCount: 2 }),
        ev('device.keepalive', 4),
      ],
    });
    await wrapper.setProps({
      events: [ev('device.offline', 5, { deviceId: 'different' })],
    });
    expect(wrapper.get('.band-status').text()).toBe('device.status.online');
    const meta = wrapper.findAll('.meta-val').map((item) => item.text());
    expect(meta).toContain('2');
    expect(meta).toContain('192.0.2.10:20371');
    expect(meta).toContain(new Date(120_000).toLocaleString());
    expect(meta).toContain(new Date(240_000).toLocaleString());
    await wrapper.setProps({
      device: { ...device, deviceId: 'd2' },
      events: [],
    });
    expect(wrapper.get('.meta-rail').text()).not.toContain('192.0.2.10');
    wrapper.unmount();
  });
});

describe('deviceOperations —— 查询支链按钮（§1.2/§1.3）', () => {
  it('查目录 → queryCatalog(deviceId)', async () => {
    const wrapper = mountPanel();
    await buttonByText(wrapper, 'device.action.queryCatalog')?.trigger('click');
    expect(m.queryCatalog).toHaveBeenCalledWith('d1');
  });

  it('查设备信息 → queryDeviceInfo(deviceId)', async () => {
    const wrapper = mountPanel();
    await buttonByText(wrapper, 'device.action.queryInfo')?.trigger('click');
    expect(m.queryDeviceInfo).toHaveBeenCalledWith('d1');
  });

  it('查状态 → queryDeviceStatus(deviceId)', async () => {
    const wrapper = mountPanel();
    await buttonByText(wrapper, 'device.action.queryStatus')?.trigger('click');
    expect(m.queryDeviceStatus).toHaveBeenCalledWith('d1');
  });

  it('查预置位 → queryPreset(deviceId)（G2：仅查询，无下发）', async () => {
    const wrapper = mountPanel();
    await buttonByText(wrapper, 'device.action.queryPreset')?.trigger('click');
    expect(m.queryPreset).toHaveBeenCalledWith('d1');
  });

  it('查移动位置 → queryMobilePosition(deviceId)', async () => {
    const wrapper = mountPanel();
    await buttonByText(wrapper, 'device.action.queryMobilePosition')?.trigger(
      'click',
    );
    expect(m.queryMobilePosition).toHaveBeenCalledWith('d1');
  });
});

describe('deviceOperations —— 录像 / 报警 / 广播', () => {
  it('开始录像 → controlRecordStart(deviceId)', async () => {
    const wrapper = mountPanel();
    await buttonByText(wrapper, 'device.action.recordStart')?.trigger('click');
    expect(m.controlRecordStart).toHaveBeenCalledWith('d1');
  });

  it('停止录像 → controlRecordStop(deviceId)', async () => {
    const wrapper = mountPanel();
    await buttonByText(wrapper, 'device.action.recordStop')?.trigger('click');
    expect(m.controlRecordStop).toHaveBeenCalledWith('d1');
  });

  it('查报警 → queryAlarm({deviceId})', async () => {
    const wrapper = mountPanel();
    await buttonByText(wrapper, 'device.action.alarmQuery')?.trigger('click');
    expect(m.queryAlarm).toHaveBeenCalledWith(
      expect.objectContaining({ deviceId: 'd1' }),
    );
  });

  it('报警复位 → controlAlarm({deviceId})', async () => {
    const wrapper = mountPanel();
    await buttonByText(wrapper, 'device.action.alarmControl')?.trigger('click');
    expect(m.controlAlarm).toHaveBeenCalledWith({
      deviceId: 'd1',
      alarmMethod: '0',
      alarmType: '0',
    });
  });

  it('广播 → broadcast(deviceId)', async () => {
    const wrapper = mountPanel();
    await buttonByText(wrapper, 'device.action.broadcast')?.trigger('click');
    expect(m.broadcast).toHaveBeenCalledWith('d1');
    await flushPromises();
    expect(wrapper.get('.broadcast-stub').text()).toBe('d101');
  });
});

describe('deviceOperations —— 配置下载（configType 后端 @NotBlank）', () => {
  const result = {
    topic: 'device.config_download',
    seq: 7,
    ts: 1,
    data: { configType: 'BASIC', deviceId: 'd1', result: 'OK', sn: '54' },
    dir: 'out' as const,
  };

  it('导出仅限同设备同序号的分项设置，排除凭据及其他配置', () => {
    const basicParam = { name: '球机', heartBeatInterval: 3, password: 'omit' };
    const raw = JSON.stringify({
      ...result.data,
      basicParam,
      audioParam: { audioEnable: 1 },
    });
    const link = configSnapshot(raw, 'd1', 'BASIC', '54');
    assert(link);
    const [, encoded] = link.href.split(',');
    assert(encoded);
    const content = decodeURIComponent(encoded);
    expect(JSON.parse(content)).toEqual({
      deviceId: 'd1',
      configType: 'BASIC',
      sn: '54',
      basicParam: { name: '球机', heartBeatInterval: 3 },
    });
    expect(configSnapshot(raw, 'd2', 'BASIC', '54')).toBeUndefined();
    expect(configSnapshot(raw, 'd1', 'BASIC', '53')).toBeUndefined();
    expect(configSnapshot(raw, 'd1', 'VIDEO', '54')).toBeUndefined();
  });

  it('空时间线接受序号为 0 的首条配置回执并提供下载', async () => {
    const wrapper = mountPanel({ events: [] });
    const configDownload = JSON.stringify({
      ...result.data,
      basicParam: { name: '球机' },
    });
    m.getDevicePage.mockResolvedValueOnce({
      items: [{ deviceId: 'd1', extendInfo: { configDownload } }],
    });
    await buttonByText(wrapper, 'device.action.configDownload').trigger(
      'click',
    );
    await wrapper.setProps({ events: [{ ...result, seq: 0 }] });
    await flushPromises();
    expect(m.getDevicePage).toHaveBeenCalledTimes(1);
    expect(wrapper.get('a[download]').attributes('download')).toBe(
      'd1-BASIC-54.json',
    );
    wrapper.unmount();
  });

  it('已存在的序号 0 回执不能完成新请求', async () => {
    const first = { ...result, seq: 0 };
    const wrapper = mountPanel({ events: [first] });
    await buttonByText(wrapper, 'device.action.configDownload').trigger(
      'click',
    );
    await wrapper.setProps({ events: [{ ...first }] });
    await flushPromises();
    expect(m.getDevicePage).not.toHaveBeenCalled();
    expect(wrapper.find('a[download]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('切换设备后不再用上次请求的回执读取配置', async () => {
    const wrapper = mountPanel({ events: [{ ...result, seq: 6 }] });
    await buttonByText(wrapper, 'device.action.configDownload').trigger(
      'click',
    );
    await flushPromises();
    expect(m.getDevicePage).not.toHaveBeenCalled();
    await wrapper.setProps({ device: { ...device, deviceId: 'd2' } });
    await wrapper.setProps({ events: [result] });
    await flushPromises();
    expect(m.getDevicePage).not.toHaveBeenCalled();
    expect(wrapper.find('a[download]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('忽略其它配置类型和其它设备的回包，读取失败时不提供下载', async () => {
    const wrapper = mountPanel();
    m.getDevicePage.mockRejectedValueOnce(new Error('timeout'));
    await buttonByText(wrapper, 'device.action.configDownload').trigger(
      'click',
    );
    await wrapper.setProps({
      events: [
        { ...result, seq: 4, data: { ...result.data, configType: 'AUDIO' } },
      ],
    });
    await wrapper.setProps({
      events: [{ ...result, seq: 5, data: { ...result.data, deviceId: 'd2' } }],
    });
    expect(m.getDevicePage).not.toHaveBeenCalled();
    await wrapper.setProps({ events: [result] });
    await flushPromises();
    expect(m.getDevicePage).toHaveBeenCalledTimes(1);
    expect(wrapper.find('a[download]').exists()).toBe(false);
    expect(wrapper.text()).toContain('device.msg.configUnavailable');
    wrapper.unmount();
  });

  it('下载配置 → downloadConfig(deviceId, 默认 BASIC)', async () => {
    const wrapper = mountPanel();
    await buttonByText(wrapper, 'device.action.configDownload')?.trigger(
      'click',
    );
    expect(m.downloadConfig).toHaveBeenCalledWith('d1', 'BASIC');
    wrapper.unmount();
  });
});

describe('deviceOperations —— 订阅开关（GB28181-2022 §9.11 SUBSCRIBE 真订阅）', () => {
  // 3 个 Switch 渲染序：catalog / position / alarm（与模板一致）。
  const SUB_ORDER = ['catalog', 'position', 'alarm'] as const;
  function switchAt(wrapper: any, kind: (typeof SUB_ORDER)[number]) {
    return wrapper.findAll('.switch').at(SUB_ORDER.indexOf(kind));
  }

  it('开目录订阅 → toggleDeviceSubscription(d1, CATALOG, true)', async () => {
    const wrapper = mountPanel();
    await switchAt(wrapper, 'catalog')?.trigger('click');
    expect(m.toggleDeviceSubscription).toHaveBeenCalledWith(
      'd1',
      'CATALOG',
      true,
    );
  });

  it('开位置订阅 → toggleDeviceSubscription(d1, MOBILE_POSITION, true)', async () => {
    const wrapper = mountPanel();
    await switchAt(wrapper, 'position')?.trigger('click');
    expect(m.toggleDeviceSubscription).toHaveBeenCalledWith(
      'd1',
      'MOBILE_POSITION',
      true,
    );
  });

  it('开告警订阅 → toggleDeviceSubscription(d1, ALARM, true)', async () => {
    const wrapper = mountPanel();
    await switchAt(wrapper, 'alarm')?.trigger('click');
    expect(m.toggleDeviceSubscription).toHaveBeenCalledWith(
      'd1',
      'ALARM',
      true,
    );
  });

  it('已开启的订阅再点 → 关闭（enabled=false）', async () => {
    const wrapper = mountPanel({
      device: {
        ...device,
        subscription: { catalog: true, position: false, alarm: false },
      },
    });
    await nextTick();
    await switchAt(wrapper, 'catalog')?.trigger('click');
    expect(m.toggleDeviceSubscription).toHaveBeenCalledWith(
      'd1',
      'CATALOG',
      false,
    );
  });

  it('成功后 message.success', async () => {
    const wrapper = mountPanel();
    await switchAt(wrapper, 'catalog')?.trigger('click');
    await nextTick();
    expect(m.messageSuccess).toHaveBeenCalled();
  });

  it('无权限时不调 API 且 message.error', async () => {
    m.hasAccess.mockReturnValue(false);
    const wrapper = mountPanel();
    await switchAt(wrapper, 'alarm')?.trigger('click');
    expect(m.toggleDeviceSubscription).not.toHaveBeenCalled();
    expect(m.messageError).toHaveBeenCalled();
  });

  it('device=null 时订阅开关禁用', () => {
    const wrapper = mountPanel({ device: null });
    expect(switchAt(wrapper, 'catalog')?.attributes('disabled')).toBeDefined();
  });
});

describe('deviceOperations —— 设备目录与真实通道', () => {
  const { detail, list } = deviceList.responses;
  const [camera] = list.body.data.items;
  const channels = detail.body.data;
  const [firstChannel, secondChannel] = channels.items;
  assert.isDefined(camera);
  assert.isDefined(firstChannel);
  assert.isDefined(secondChannel);

  it('目录请求失败时不拼接通道下发，收到新目录后点播和云台使用同一真实编号', async () => {
    m.getDeviceChannelPage.mockRejectedValueOnce(new Error('timeout'));
    const wrapper = mountPanel({ device: camera, autoLive: true });
    await flushPromises();
    expect(m.liveStart).not.toHaveBeenCalled();
    expect(wrapper.getComponent({ name: 'PtzControl' }).props('disabled')).toBe(
      true,
    );
    expect(
      buttonByText(wrapper, 'device.action.live').attributes('disabled'),
    ).toBeDefined();
    m.getDeviceChannelPage.mockResolvedValueOnce(channels);
    await wrapper.setProps({
      events: [
        { topic: 'device.catalog', seq: 1, ts: 1, data: {}, dir: 'out' },
      ],
    });
    await flushPromises();
    expect(m.getDeviceChannelPage).toHaveBeenCalledTimes(2);
    expect(m.liveStart).not.toHaveBeenCalled();
    await wrapper.get('.ptz-stub').trigger('click');
    await flushPromises();
    await buttonByText(wrapper, 'device.action.live').trigger('click');
    const target = {
      deviceId: camera.deviceId,
      channelId: firstChannel.channelId,
    };
    expect(m.ptzControl).toHaveBeenCalledWith(expect.objectContaining(target));
    expect(m.liveStart).toHaveBeenCalledWith(target);
  });

  it('20 位国标设备在目录为空时不合成 22 位编号，允许原地重试', async () => {
    const gb = { ...camera, deviceId: firstChannel.channelId };
    const wrapper = mountPanel({ device: gb });
    await flushPromises();
    expect(
      wrapper.getComponent({ name: 'PtzControl' }).props('channelId'),
    ).toBe('');
    await buttonByText(wrapper, 'device.channel.reload').trigger('click');
    expect(m.getDeviceChannelPage).toHaveBeenCalledTimes(2);
  });

  it('切换设备后，旧设备迟到的目录不能替换当前通道', async () => {
    let finish!: (data: typeof channels) => void;
    m.getDeviceChannelPage.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const wrapper = mountPanel({ device: camera });
    await wrapper.setProps({ device });
    await flushPromises();
    finish(channels);
    await flushPromises();
    expect(
      wrapper.getComponent({ name: 'PtzControl' }).props('channelId'),
    ).toBe('d101');
  });

  it('加载中不下发，目录更新后保留手选通道，心跳不重复拉取', async () => {
    m.getDeviceChannelPage.mockResolvedValue(channels);
    const wrapper = mountPanel({ device: camera });
    expect(
      buttonByText(wrapper, 'device.action.live').attributes('disabled'),
    ).toBeDefined();
    await wrapper.get('.ptz-stub').trigger('click');
    expect(m.ptzControl).not.toHaveBeenCalled();
    await flushPromises();
    const selected = secondChannel.channelId;
    const picker = wrapper
      .findAllComponents({ name: 'Select' })
      .find((select) => select.classes().includes('channel-select'));
    assert.isDefined(picker);
    picker.vm.$emit('update:value', selected);
    await nextTick();
    const catalog = {
      topic: 'device.catalog',
      seq: 1,
      ts: 1,
      data: {},
      dir: 'out' as const,
    };
    await wrapper.setProps({ events: [catalog] });
    await flushPromises();
    await wrapper.setProps({
      events: [catalog, { ...catalog, topic: 'device.keepalive', seq: 2 }],
    });
    expect(m.getDeviceChannelPage).toHaveBeenCalledTimes(2);
    expect(
      wrapper.getComponent({ name: 'PtzControl' }).props('channelId'),
    ).toBe(selected);
  });
});

describe('deviceOperations —— PTZ 复用 /ptz（§1.3 同源）', () => {
  it('ptzControl emit command → ptzControl(payload 透传)', async () => {
    const wrapper = mountPanel();
    await flushPromises();
    await wrapper.find('.ptz-stub').trigger('click');
    expect(m.ptzControl).toHaveBeenCalledWith({
      deviceId: 'd1',
      channelId: 'd101',
      command: 'UP',
      speed: 128,
    });
  });
});

describe('deviceOperations —— 点播复用 /live（§4.3 红线）', () => {
  const playUrls = { httpFlv: 'http://127.0.0.1:8082/rtp/s.live.flv' };

  it('点播默认不开播放器弹窗', () => {
    const wrapper = mountPanel();
    expect(wrapper.find('.media-player-stub').attributes('data-open')).toBe(
      'false',
    );
  });

  it('点播 → liveStart({deviceId, channelId}) 拿 playUrls → 开播放器', async () => {
    m.liveStart.mockResolvedValueOnce({ status: 1, playUrls });
    const wrapper = mountPanel();
    await flushPromises();
    await buttonByText(wrapper, 'device.action.live')?.trigger('click');
    expect(m.liveStart).toHaveBeenCalledWith({
      deviceId: 'd1',
      channelId: 'd101',
    });
    await nextTick();
    await nextTick();
    const player = wrapper.findComponent({ name: 'MediaPlayer' });
    expect(player.props('open')).toBe(true);
    expect(player.props('playUrls')).toEqual(playUrls);
    expect(player.props('format')).toBe('httpFlv');
  });

  it('点播无 playUrls 时不开弹窗', async () => {
    m.liveStart.mockResolvedValueOnce({ status: 0, playUrls: null });
    const wrapper = mountPanel();
    await flushPromises();
    await buttonByText(wrapper, 'device.action.live')?.trigger('click');
    await nextTick();
    await nextTick();
    expect(wrapper.find('.media-player-stub').attributes('data-open')).toBe(
      'false',
    );
  });

  it('点播应答晚于关闭详情时只释放一次当前流', async () => {
    const response = channelList.responses.lateOne.body.data;
    let finish!: (data: typeof response) => void;
    m.liveStart.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const wrapper = mountPanel({ autoLive: true });
    await flushPromises();
    expect(m.liveStart).toHaveBeenCalledTimes(1);
    wrapper.unmount();
    finish(response);
    await flushPromises();
    expect(m.liveStop).toHaveBeenCalledTimes(1);
    expect(m.liveStop).toHaveBeenCalledWith(response.streamId);
  });

  it('autoLive=true 时挂载即自动点播', async () => {
    m.liveStart.mockResolvedValueOnce({ status: 1, playUrls });
    const wrapper = mountPanel({ autoLive: true });
    // 挂载后先等通道查询完成，再使用选中或默认通道点播。
    expect(m.liveStart).not.toHaveBeenCalled();
    await flushPromises();
    expect(m.liveStart).toHaveBeenCalledTimes(1);
    expect(wrapper.findComponent({ name: 'MediaPlayer' }).props('open')).toBe(
      true,
    );
    expect(m.liveStart).toHaveBeenCalledWith({
      deviceId: 'd1',
      channelId: 'd101',
    });
  });
});

describe('deviceOperations —— 权限双重防护', () => {
  it('无权限时查目录不调 API 且 message.error', async () => {
    m.hasAccess.mockReturnValue(false);
    const wrapper = mountPanel();
    await buttonByText(wrapper, 'device.action.queryCatalog')?.trigger('click');
    expect(m.queryCatalog).not.toHaveBeenCalled();
    expect(m.messageError).toHaveBeenCalled();
  });

  it('无权限时点播不调 liveStart', async () => {
    m.hasAccess.mockReturnValue(false);
    const wrapper = mountPanel();
    await flushPromises();
    await buttonByText(wrapper, 'device.action.live')?.trigger('click');
    expect(m.liveStart).not.toHaveBeenCalled();
  });
});

describe('deviceOperations —— 无设备门控', () => {
  it('device=null 时命令按钮禁用', () => {
    const wrapper = mountPanel({ device: null });
    const queryBtn = buttonByText(wrapper, 'device.action.queryCatalog');
    expect(queryBtn?.attributes('disabled')).toBeDefined();
  });

  it('device=null 时点击不调 API（即便绕过 disabled）', async () => {
    const wrapper = mountPanel({ device: null });
    const btn = buttonByText(wrapper, 'device.action.queryCatalog');
    await btn?.trigger('click');
    expect(m.queryCatalog).not.toHaveBeenCalled();
  });
});
