import { describe, expect, it } from 'vitest';

import onvifDetail from '../media/onvif/detail.vue?raw';
import onvifList from '../media/onvif/index.vue?raw';
import gbList from './list.vue?raw';
import gbDetail from './modules/device-detail.vue?raw';

const forbiddenSampleUi =
  /DeviceStartupSamples|sampleDevices|\/api\/v1\/device-map|启动示例/;

describe('protocol device lists: default rows from service', () => {
  it('keeps GB28181 pagination, rows and totals on the normal device API', () => {
    expect(gbList).toMatch(/resp\s*=\s*await getDevicePage\(/);
    expect(gbList).toContain('totalDevices.value = resp?.total ?? 0');
    expect(gbList).toContain('pageRows.value = resp?.items ?? []');
    expect(gbList).toContain('return resp;');
    expect(gbList).not.toMatch(forbiddenSampleUi);
  });

  it('filters on the ONVIF service rows and renders them in the normal management table', () => {
    expect(onvifList).toMatch(
      /\[state\.value, nodes\.value, rows\.value\] = await Promise\.all\(\[\s*loadOnvifState\(\),\s*loadOnvifNodes\(\),\s*loadOnvifDevices\(\)/,
    );
    expect(onvifList).toContain('return rows.value.filter(');
    expect(onvifList).toContain(':data-source="filtered"');
    expect(onvifList).not.toMatch(forbiddenSampleUi);
  });
  it('only shows synthetic history for a persisted row explicitly marked as a startup example', () => {
    for (const detail of [gbDetail, onvifDetail]) {
      expect(detail).toContain('startupExample === true');
      expect(detail).toMatch(
        /<SampleDeviceTimeline[\s\S]*startup :history="startupHistory"/,
      );
      expect(detail).toContain('readSampleHistory(');
    }
    expect(gbList).toContain(
      'const current = pageRows.value.find((item) => item.deviceId === row.deviceId)',
    );
    expect(gbList).toContain('detailDrawerApi.setData(current ?? row).open()');
    expect(onvifList).toContain('detailsOpen.value = true');
    expect(onvifList).toContain(
      "record.startupExample === true && record.status === 'offline'",
    );
  });
});
