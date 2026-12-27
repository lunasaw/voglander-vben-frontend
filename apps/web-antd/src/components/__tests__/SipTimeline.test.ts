import type { LabEvent } from '#/composables/useSseEvents';

import { mount } from '@vue/test-utils';

import { describe, expect, it, vi } from 'vitest';

import { DEVICE_DETAIL_TOPICS } from '../device-event-topics';
import SipTimeline from '../SipTimeline.vue';

vi.mock('#/locales', async () => {
  const { default: device } =
    await import('../../locales/langs/zh-CN/device.json');
  const labels: Record<string, string> = device.event;
  return {
    $t: (key: string, args?: unknown[]) =>
      (labels[key.replace('device.event.', '')] ?? key).replace(
        '{0}',
        String(args?.[0]),
      ),
  };
});

function show(rows: [string, LabEvent['data']][], showProtocolFields = false) {
  const events: LabEvent[] = rows.map(([topic, data], seq) => ({
    topic,
    data,
    seq,
    ts: 1,
    dir: 'out',
  }));
  for (const event of events)
    expect(DEVICE_DETAIL_TOPICS).toContain(event.topic);
  const wrapper = mount(SipTimeline, {
    props: { events, showProtocolFields },
    global: { stubs: { Tag: { template: '<span><slot/></span>' } } },
  });
  const lines = wrapper.findAll('.summary').map((entry) => entry.text());
  wrapper.unmount();
  return lines;
}

describe('设备详情的 SIP 回执', () => {
  it('倒序显示控制结果和序号，失败不显示为已确认', () => {
    expect(
      show([
        ['device.control', { controlType: 'PTZCmd', result: 'OK' }],
        [
          'device.config_download',
          { configType: 'VIDEO', result: 'OK', sn: 54 },
        ],
        ['device.broadcast', { result: 'ERROR', sn: 55 }],
      ]),
    ).toEqual([
      '设备执行失败 · SN 55',
      'VIDEO · 设备已确认 · SN 54',
      '云台 · 设备已确认',
    ]);
  });

  it('区分零条、查询失败和实际数量', () => {
    expect(
      show([
        ['device.catalog_notify', { changes: 1 }],
        ['device.recordinfo', { sumNum: 0 }],
        ['device.preset', { sumNum: 2 }],
        ['device.alarm_query', { sumNum: 0, result: 'ERROR' }],
      ]),
    ).toEqual(['设备执行失败', '共 2 条', '共 0 条', '更新了 1 个通道']);
  });

  it('区分主动查位置与订阅上报，协议字段视图不复制原始载荷', () => {
    const rows: [string, LabEvent['data']][] = [
      ['device.mobileposition', { source: 'QUERY', position: '1,2' }],
      ['device.mobileposition', { source: 'NOTIFY', position: '3,4' }],
    ];
    const lines = show(rows);
    expect(lines[0]).toBe('订阅上报 · lng,lat=3,4');
    expect(lines[1]).toMatch(/查询.*lng,lat=1,2/);
    expect(show(rows, true)).toEqual(['source=NOTIFY', 'source=QUERY']);
  });
});
