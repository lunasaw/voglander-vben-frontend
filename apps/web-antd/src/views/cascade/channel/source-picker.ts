import type { CascadeChannelApi } from '#/api/cascade/channel';
import type { DeviceApi } from '#/api/device';

export function isPublishedChannelId(value: string) {
  return /^[0-9]{20}$/.test(value);
}

export function matchingChannels<T extends { deviceId: string }>(
  rows: T[],
  deviceId: string,
) {
  return rows.filter((item) => item.deviceId === deviceId);
}

export function channelMapping(
  platformId: string,
  localDeviceId: string,
  channel: Pick<DeviceApi.DeviceChannelVO, 'channelId' | 'name'>,
): CascadeChannelApi.ChannelCreateReq {
  if (!isPublishedChannelId(channel.channelId)) {
    throw new Error('Invalid GB28181 channel code');
  }
  return {
    platformId,
    localDeviceId,
    localChannelId: channel.channelId,
    cascadeChannelId: channel.channelId,
    cascadeName: channel.name?.trim() || undefined,
  };
}

export function mappingExists(
  rows: CascadeChannelApi.CascadeChannelVO[],
  platformId: string,
  channelId: string,
) {
  return rows.some(
    (row) =>
      row.platformId === platformId &&
      (row.localChannelId === channelId || row.cascadeChannelId === channelId),
  );
}
