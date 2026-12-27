import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import process from 'node:process';

import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  buildDeviceEventPageBody,
  classifyDeviceEventError,
  DEVICE_EVENT_MAX_ID_LENGTH,
  DEVICE_EVENT_MAX_PAGE,
  DEVICE_EVENT_MAX_SIZE,
  DEVICE_EVENT_MAX_TIME_MS,
  DEVICE_EVENT_MIN_TIME_MS,
  DeviceEventRequestError,
  DeviceEventValidationError,
  getDeviceEvent,
  getDeviceEventTypes,
  listDeviceEvents,
} from '../device-event';
import { ApiRequestError } from '../request';

const requestInstanceMock = vi.fn();

vi.mock('#/api/request', async (importOriginal) => {
  const actual = await importOriginal<typeof import('#/api/request')>();
  return {
    ...actual,
    requestClient: {
      instance: {
        request: (...args: any[]) => requestInstanceMock(...args),
      },
    },
  };
});

interface FrozenContract {
  bindings: Record<string, number>;
  mocks: Array<{
    apiDetailId: number;
    id: number;
    response: {
      bodyData: string;
      bodyType: string;
      code: number;
    };
  }>;
  version: string;
}

function loadFrozenMock(bindingKey: string) {
  const contract = JSON.parse(
    readFileSync(
      resolve(process.cwd(), 'apps/web-antd/tests/e2e/apifox/contract.json'),
      'utf8',
    ),
  ) as FrozenContract;
  const mockId = contract.bindings[bindingKey];
  if (typeof mockId !== 'number') {
    throw new TypeError(`missing frozen binding ${bindingKey}`);
  }
  const rule = contract.mocks.find((item) => item.id === mockId);
  if (!rule) {
    throw new Error(`missing frozen mock ${mockId}`);
  }
  return {
    body: JSON.parse(rule.response.bodyData) as Record<string, any>,
    mockId,
    status: rule.response.code,
  };
}

beforeEach(() => {
  requestInstanceMock.mockReset().mockResolvedValue(undefined);
});

describe('buildDeviceEventPageBody —— 分页请求规范化与契约硬约束', () => {
  it('空入参返回空对象 {}（不发空正文）', () => {
    expect(buildDeviceEventPageBody()).toEqual({});
    expect(buildDeviceEventPageBody({})).toEqual({});
  });

  it('过滤 undefined 并对 deviceId/channelId 执行 trim，纯空白视作省略', () => {
    expect(
      buildDeviceEventPageBody({
        channelId: '   ',
        deviceId: '  34020000001320000011  ',
        eventMode: 'DURATION',
        eventType: 'motion.detected',
        from: 1_767_258_000_000,
        page: 1,
        protocol: 'ONVIF',
        size: 20,
        status: 'ENDED',
        to: 1_767_258_012_000,
      }),
    ).toEqual({
      deviceId: '34020000001320000011',
      eventMode: 'DURATION',
      eventType: 'motion.detected',
      from: 1_767_258_000_000,
      page: 1,
      protocol: 'ONVIF',
      size: 20,
      status: 'ENDED',
      to: 1_767_258_012_000,
    });
  });

  it('允许单侧时间边界（仅 from 或仅 to）与合法边界极值（含 0 与负数）', () => {
    expect(buildDeviceEventPageBody({ from: 0 })).toEqual({ from: 0 });
    expect(
      buildDeviceEventPageBody({
        from: DEVICE_EVENT_MIN_TIME_MS,
        to: DEVICE_EVENT_MAX_TIME_MS,
      }),
    ).toEqual({
      from: DEVICE_EVENT_MIN_TIME_MS,
      to: DEVICE_EVENT_MAX_TIME_MS,
    });
    expect(buildDeviceEventPageBody({ to: 0 })).toEqual({ to: 0 });
  });

  it('拒绝 channelId 缺少 deviceId、非法分页/时间范围、显式 null 与未知/资源授权字段', () => {
    const invalidInputs: unknown[] = [
      { channelId: 'ch-1' },
      { channelId: 'ch-1', deviceId: '   ' },
      { page: 0 },
      { page: DEVICE_EVENT_MAX_PAGE + 1 },
      { page: 1.5 },
      { size: 0 },
      { size: DEVICE_EVENT_MAX_SIZE + 1 },
      { deviceId: 'a'.repeat(DEVICE_EVENT_MAX_ID_LENGTH + 1) },
      {
        channelId: 'b'.repeat(DEVICE_EVENT_MAX_ID_LENGTH + 1),
        deviceId: 'dev-1',
      },
      { from: 1000, to: 1000 },
      { from: 2000, to: 1000 },
      { from: DEVICE_EVENT_MIN_TIME_MS - 1 },
      { to: DEVICE_EVENT_MAX_TIME_MS + 1 },
      { from: 1000.5 },
      { protocol: 'RTSP' },
      { eventType: 'alarm.new' },
      { eventMode: 'CONTINUOUS' },
      { status: 'CLOSED' },
      { deviceId: null },
      { from: null },
      { siteId: 'site-1' },
      { registrationId: 'reg-1' },
      { channelRegistrationId: 'ch-reg-1' },
      { token: 'secret' },
      { unknownField: 'x' },
    ];
    for (const bad of invalidInputs) {
      expect(() => buildDeviceEventPageBody(bad as any)).toThrow(
        DeviceEventValidationError,
      );
    }
  });
});

describe('device-event API —— 端点路径、方法、suppressGlobalError 与参数边界', () => {
  it('listDeviceEvents 使用 POST /api/v1/events/page、透传 suppressGlobalError 与 signal', async () => {
    const { body } = loadFrozenMock('device-event.v1.page.success');
    requestInstanceMock.mockResolvedValueOnce(body.data);
    const controller = new AbortController();

    const resp = await listDeviceEvents(
      { page: 1, protocol: 'ONVIF', size: 20 },
      { signal: controller.signal },
    );

    expect(requestInstanceMock).toHaveBeenCalledWith({
      data: { page: 1, protocol: 'ONVIF', size: 20 },
      method: 'POST',
      signal: controller.signal,
      suppressGlobalError: true,
      url: '/api/v1/events/page',
    });
    expect(resp.items).toHaveLength(1);
    expect(resp.items[0]?.revision).toBe('3');
    expect(resp.items[0]?.durationMs).toBe(6000);
  });

  it('getDeviceEvent 使用 GET /api/v1/events/{eventId} 且不附带任何 query 参数', async () => {
    const { body } = loadFrozenMock('device-event.v1.get.success');
    requestInstanceMock.mockResolvedValueOnce(body.data);
    const controller = new AbortController();

    const detail = await getDeviceEvent('6f5a0e2b49d246a0b6ebf5f8899b3a11', {
      signal: controller.signal,
    });

    expect(requestInstanceMock).toHaveBeenCalledWith({
      method: 'GET',
      signal: controller.signal,
      suppressGlobalError: true,
      url: '/api/v1/events/6f5a0e2b49d246a0b6ebf5f8899b3a11',
    });
    expect(Object.keys(detail)).toHaveLength(23);
    expect(detail.eventId).toBe('6f5a0e2b49d246a0b6ebf5f8899b3a11');
  });

  it('getDeviceEvent 拒绝空白或超长 eventId', async () => {
    await expect(getDeviceEvent('')).rejects.toThrow(
      DeviceEventValidationError,
    );
    await expect(getDeviceEvent('   ')).rejects.toThrow(
      DeviceEventValidationError,
    );
    await expect(getDeviceEvent('a'.repeat(65))).rejects.toThrow(
      DeviceEventValidationError,
    );
    expect(requestInstanceMock).not.toHaveBeenCalled();
  });

  it('getDeviceEventTypes 使用 GET /api/v1/events/types 且不附带任何 query 参数', async () => {
    const { body } = loadFrozenMock('device-event.v1.types.success');
    requestInstanceMock.mockResolvedValueOnce(body.data);

    const types = await getDeviceEventTypes();

    expect(requestInstanceMock).toHaveBeenCalledWith({
      method: 'GET',
      signal: undefined,
      suppressGlobalError: true,
      url: '/api/v1/events/types',
    });
    expect(types.items).toEqual([
      {
        eventName: '移动侦测',
        eventType: 'motion.detected',
        modes: ['INSTANT', 'DURATION'],
      },
    ]);
  });

  it('http 失败抛出 DeviceEventRequestError 并保留数值型 businessCode 与 msg', async () => {
    const mock = loadFrozenMock('device-event.v1.get.notFound');
    requestInstanceMock.mockRejectedValueOnce({
      response: { data: mock.body, status: mock.status },
    });

    await expect(getDeviceEvent('missing-event-id')).rejects.toMatchObject({
      info: {
        businessCode: 404,
        httpStatus: 404,
        kind: 'notFound',
        message: '事件不存在',
        transport: 'response',
      },
      name: 'DeviceEventRequestError',
    });
  });
});

describe('classifyDeviceEventError —— 对照冻结 Apifox 17 条正式 Mock 验证错误分流', () => {
  it('精确映射全部 13 条冻结错误 Mock（含 HTTP 401/401，而非 600106）', () => {
    const cases = [
      ['device-event.v1.page.invalid', 'invalid', 400, 600_001],
      ['device-event.v1.page.unauthorized', 'unauthorized', 401, 401],
      ['device-event.v1.page.forbidden', 'forbidden', 403, 403],
      ['device-event.v1.page.error', 'server', 500, 500],
      ['device-event.v1.get.invalid', 'invalid', 400, 600_001],
      ['device-event.v1.get.unauthorized', 'unauthorized', 401, 401],
      ['device-event.v1.get.forbidden', 'forbidden', 403, 403],
      ['device-event.v1.get.notFound', 'notFound', 404, 404],
      ['device-event.v1.get.error', 'server', 500, 500],
      ['device-event.v1.types.invalid', 'invalid', 400, 600_001],
      ['device-event.v1.types.unauthorized', 'unauthorized', 401, 401],
      ['device-event.v1.types.forbidden', 'forbidden', 403, 403],
      ['device-event.v1.types.error', 'server', 500, 500],
    ] as const;

    for (const [key, expectedKind, expectedStatus, expectedCode] of cases) {
      const mock = loadFrozenMock(key);
      expect(mock.status).toBe(expectedStatus);
      expect(mock.body.code).toBe(expectedCode);
      expect(Object.keys(mock.body).toSorted()).toEqual(['code', 'msg']);

      const classified = classifyDeviceEventError({
        response: { data: mock.body, status: mock.status },
      });
      expect(classified).toEqual({
        businessCode: expectedCode,
        httpStatus: expectedStatus,
        kind: expectedKind,
        message: mock.body.msg,
        transport: 'response',
      });
      expect(
        classifyDeviceEventError(new DeviceEventRequestError(classified)),
      ).toEqual(classified);
    }
  });

  it('区分 abort / timeout / network 传输错误与本地参数校验错误', () => {
    expect(
      classifyDeviceEventError(
        new DeviceEventValidationError('通道筛选须带设备'),
      ).kind,
    ).toBe('invalid');
    expect(
      classifyDeviceEventError(
        new ApiRequestError({ message: 'canceled', transport: 'abort' }),
      ).kind,
    ).toBe('abort');
    expect(
      classifyDeviceEventError(
        new ApiRequestError({ message: 'timeout', transport: 'timeout' }),
      ).kind,
    ).toBe('timeout');
    expect(
      classifyDeviceEventError(
        new ApiRequestError({ message: 'Network Error', transport: 'network' }),
      ).kind,
    ).toBe('network');
  });
});
