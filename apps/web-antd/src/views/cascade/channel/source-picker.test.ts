import { describe, expect, it } from 'vitest';
import {
  channelMapping,
  matchingChannels,
  mappingExists,
} from './source-picker';

const device = '34020000001320000001';
const code = '34020000001320000002';
const platform = '00000000002000009001';

describe('cascade source selection', () => {
  it('filters the selected device ownership and accepts previously stored offline channels', () => {
    const row = {
      id: 30,
      deviceId: device,
      channelId: code,
      name: 'offline',
      status: 0,
      statusName: 'offline',
    };
    expect(
      matchingChannels(
        [row, { ...row, id: 32, deviceId: 'different' }],
        device,
      ),
    ).toEqual([row]);
  });
  it('derives the export from the selected code without converting it to a number', () => {
    const channelId = '00000000001320000002';
    expect(
      channelMapping(platform, device, { channelId, name: 'Camera' }),
    ).toEqual({
      platformId: platform,
      localDeviceId: device,
      localChannelId: channelId,
      cascadeChannelId: channelId,
      cascadeName: 'Camera',
    });
    expect(() =>
      channelMapping(platform, device, { channelId: 'foreign-id' }),
    ).toThrow();
  });
  it('detects a collision by either local source or existing published code, scoped to platform', () => {
    const record = {
      platformId: platform,
      localChannelId: code,
      cascadeChannelId: '34020000001320000003',
    };
    expect(mappingExists([record], platform, code)).toBe(true);
    expect(mappingExists([record], platform, '34020000001320000003')).toBe(
      true,
    );
    expect(mappingExists([record], 'unrelated', code)).toBe(false);
  });
});
