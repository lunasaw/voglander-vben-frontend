import { describe, expect, it } from 'vitest';

import {
  assetActionAllowed,
  assetDetailIdFromRoute,
  assetDetailRouteLocation,
  assetQueryFromRoute,
  assetQueryToRoute,
  formatBytes,
  imageFormatLabel,
  mergeAssetQuery,
} from '../assets/data';
import {
  collectionActionAllowed,
  collectionActionAllowedWithPermission,
  collectionProgress,
  collectionQueryFromRoute,
  collectionQueryToRoute,
  collectionRegionErrorStatus,
  collectionRegionFromValues,
  collectionTaskIdFromRoute,
  inclusivePlanCount,
  normalizedCollectionFingerprint,
} from '../collection/data';

describe('image view pure functions', () => {
  it('uses inclusive schedule count and rejects invalid ranges', () => {
    expect(inclusivePlanCount(0, 120_000, 60)).toBe(3);
    expect(inclusivePlanCount(120_000, 0, 60)).toBe(0);
    expect(inclusivePlanCount(0, 120_000, 1.5)).toBe(0);
    expect(inclusivePlanCount(Number.NaN, 120_000, 60)).toBe(0);
  });
  it('formats size, merges deep-link query, and guards lifecycle actions', () => {
    expect(formatBytes(1024 * 1024)).toBe('1.0 MB');
    expect(assetQueryFromRoute({ deviceId: 'd1', ignored: 1 })).toEqual({
      deviceId: 'd1',
      channelId: undefined,
    });
    expect(assetActionAllowed('AVAILABLE', 'delete')).toBe(true);
    expect(assetActionAllowed('DELETING', 'delete')).toBe(false);
    expect(collectionActionAllowed('PAUSED', 'RESCHEDULE')).toBe(true);
    expect(
      mergeAssetQuery({ assetName: 'a' }, { deviceId: 'd1', channelId: 'c1' }),
    ).toEqual({ assetName: 'a', deviceId: 'd1', channelId: 'c1' });
    expect(imageFormatLabel('GIF')).toBe('UNKNOWN');
    expect(collectionProgress(2, 5)).toBe('2 / 5');
    expect(
      collectionActionAllowedWithPermission(
        'RUNNING',
        'PAUSE',
        ['PAUSE'],
        true,
        true,
      ),
    ).toBe(true);
    expect(
      collectionActionAllowedWithPermission(
        'RUNNING',
        'PAUSE',
        ['PAUSE'],
        true,
        false,
      ),
    ).toBe(false);
    expect(
      collectionQueryFromRoute({ deviceId: 'd1', channelId: 'c1' }),
    ).toEqual({ deviceId: 'd1', channelId: 'c1' });
  });

  it('sanitizes asset route filters and keeps detail and list IDs separate', () => {
    const overlong = 'x'.repeat(161);
    expect(
      assetQueryFromRoute({
        assetId: 'detail-only',
        capturedEnd: '-1',
        capturedStart: '123',
        filterAssetId: '  asset-filter  ',
        sourceType: 'UNSUPPORTED',
        status: ['AVAILABLE'],
      }),
    ).toMatchObject({
      assetId: 'asset-filter',
      capturedEnd: undefined,
      capturedStart: 123,
      sourceType: undefined,
      status: undefined,
    });
    expect(assetDetailIdFromRoute({ assetId: ' query-id ' }, ' path-id ')).toBe(
      'path-id',
    );
    expect(assetDetailIdFromRoute({ assetId: overlong })).toBeUndefined();
    expect(assetDetailIdFromRoute({ assetId: ['asset-1'] })).toBeUndefined();
  });

  it('uses the route as the single source for asset detail selection', () => {
    expect(
      assetDetailRouteLocation({ status: 'AVAILABLE' }, 'asset-2'),
    ).toEqual({
      query: { assetId: 'asset-2', status: 'AVAILABLE' },
    });
    expect(
      assetDetailRouteLocation(
        { assetId: 'stale-query-id', deviceId: 'device-1' },
        'asset-2',
        'asset-1',
      ),
    ).toEqual({
      name: 'ImageAssetDetail',
      params: { assetId: 'asset-2' },
      query: { deviceId: 'device-1' },
    });
  });

  it('serializes only stable asset query fields', () => {
    expect(
      assetQueryToRoute({
        assetId: 'asset-filter',
        capturedEnd: 200,
        capturedStart: 100,
        deviceId: 'device-1',
        sourceExecutionId: 'not-routable',
        status: 'AVAILABLE',
      }),
    ).toEqual({
      capturedEnd: '200',
      capturedStart: '100',
      deviceId: 'device-1',
      filterAssetId: 'asset-filter',
      status: 'AVAILABLE',
    });
  });

  it('sanitizes and serializes collection route state including task deep links', () => {
    const overlong = 't'.repeat(161);
    expect(
      collectionQueryFromRoute({
        collectionMode: 'FIXED_RATE',
        deviceId: ['device-1'],
        state: 'UNKNOWN',
        taskId: 'detail-only',
        taskName: '  nightly capture  ',
      }),
    ).toMatchObject({
      collectionMode: undefined,
      deviceId: undefined,
      state: undefined,
      taskName: 'nightly capture',
    });
    expect(collectionTaskIdFromRoute({ taskId: ' task-1 ' })).toBe('task-1');
    expect(collectionTaskIdFromRoute({ taskId: overlong })).toBeUndefined();
    expect(collectionTaskIdFromRoute({ taskId: 1 })).toBeUndefined();
    expect(
      collectionQueryToRoute({
        channelId: 'channel-1',
        collectionMode: 'ONCE',
        state: 'RUNNING',
        taskName: '',
      }),
    ).toEqual({
      channelId: 'channel-1',
      collectionMode: 'ONCE',
      state: 'RUNNING',
    });
  });
});

describe('collection regional scope', () => {
  it('handles transport and business permission or catalog-version failures distinctly', () => {
    expect(collectionRegionErrorStatus({ response: { status: 403 } })).toBe(
      403,
    );
    expect(
      collectionRegionErrorStatus({
        response: { status: 200, data: { code: 409 } },
      }),
    ).toBe(409);
    expect(
      collectionRegionErrorStatus({
        response: { status: 200, data: { code: 710_018 } },
      }),
    ).toBe(403);
    expect(collectionRegionErrorStatus(new Error('fixture network'))).toBe(
      'unknown',
    );
  });

  it.each([
    [403, 403],
    ['403', 403],
    [710_018, 403],
    ['710018', 403],
    [409, 409],
    ['409', 409],
    [500, 'unknown'],
    ['ERR_NETWORK', 'unknown'],
  ])(
    'maps an unwrapped collection response code %j to %s',
    (code, expected) => {
      expect(collectionRegionErrorStatus({ code })).toBe(expected);
    },
  );

  it('prefers the transport status and then the nested response code', () => {
    expect(
      collectionRegionErrorStatus({ code: 409, response: { status: 403 } }),
    ).toBe(403);
    expect(collectionRegionErrorStatus({ code: 403, status: 409 })).toBe(409);
    expect(
      collectionRegionErrorStatus({
        code: 409,
        response: { data: { code: '710018' } },
      }),
    ).toBe(403);
  });

  it('round-trips the Tianyan link and keeps the area as a coupled filter', () => {
    const route = { regionCode: '440100', regionVersion: 'fixture-v1' };
    expect(collectionQueryToRoute(collectionQueryFromRoute(route))).toEqual(
      route,
    );
  });

  it('accepts a complete code/version pair and drops incomplete, malformed, or array-based route hints', () => {
    expect(
      collectionRegionFromValues({
        regionCode: '440100',
        regionVersion: 'fixture-v1',
      }),
    ).toEqual({ regionCode: '440100', regionVersion: 'fixture-v1' });
    expect(
      collectionRegionFromValues({ regionCode: '440100' }),
    ).toBeUndefined();
    expect(
      collectionRegionFromValues({
        regionCode: '44*100',
        regionVersion: 'fixture-v1',
      }),
    ).toBeUndefined();
    expect(
      collectionRegionFromValues({
        regionCode: ['440100'],
        regionVersion: 'fixture-v1',
      }),
    ).toBeUndefined();
  });

  it('changing a region or its catalog version changes the captured create fingerprint', () => {
    const request = {
      channelId: 'fixture-channel',
      collectionMode: 'ONCE' as const,
      deviceId: 'fixture-device',
      regionCode: '440100',
      regionVersion: 'fixture-v1',
      taskName: 'Synthetic sample',
    };
    const initial = normalizedCollectionFingerprint(request);
    expect(initial).toMatchObject({
      regionCode: '440100',
      regionVersion: 'fixture-v1',
    });
    expect(initial).not.toEqual(
      normalizedCollectionFingerprint({
        ...request,
        regionVersion: 'fixture-v2',
      }),
    );
    expect(initial).not.toEqual(
      normalizedCollectionFingerprint({ ...request, regionCode: '440300' }),
    );
  });
});
