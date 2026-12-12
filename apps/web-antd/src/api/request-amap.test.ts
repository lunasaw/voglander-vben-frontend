import { expect, it, vi } from 'vitest';
import {
  requestClient,
  requestWithErrorMeta,
  toApiRequestErrorMeta,
} from './request';

const toast = vi.hoisted(() => vi.fn());
vi.mock('@vben/hooks', () => ({ useAppConfig: () => ({ apiURL: '/api' }) }));
vi.mock('@vben/locales', () => ({
  i18n: { global: { locale: { value: 'zh-CN' } } },
  $t: (s: string) => s,
}));
vi.mock('@vben/preferences', () => ({
  preferences: { app: { enableRefreshToken: true } },
}));
vi.mock('@vben/stores', () => ({
  useAccessStore: () => ({ accessToken: 'fixture' }),
}));
vi.mock('ant-design-vue', () => ({ message: { error: toast } }));
vi.mock('#/store', () => ({ useAuthStore: vi.fn() }));
vi.mock('#/utils/node-state', () => ({ getCurrentNodeKey: vi.fn() }));
vi.mock('./core', () => ({ refreshTokenApi: vi.fn() }));

it.each(['GET', 'PUT', 'GET /route', 'PUT /route', 'DELETE /route'])(
  'preserves status and msg for %s',
  async (operation) => {
    const [method, suffix = ''] = operation.split(' ');
    const url = '/business-settings/amap' + suffix;
    const adapter = vi.fn(async (config: any) => {
      expect(config.headers.Authorization).toBe('Bearer fixture');
      expect(config.method).toBe(method!.toLowerCase());
      expect(config.url).toBe(url);
      expect(config.suppressGlobalError).toBe(true);
      throw Object.assign(new Error('raw'), {
        config,
        response: { status: 503, config, data: { code: 503, msg: 'safe' } },
      });
    });
    const original = requestClient.instance.defaults.adapter;
    try {
      requestClient.instance.defaults.adapter = adapter;
      await expect(
        requestWithErrorMeta(url, {
          method,
          data: method === 'PUT' ? {} : undefined,
        }),
      ).rejects.toMatchObject({
        meta: { httpStatus: 503, message: 'safe', businessCode: undefined },
      });
      expect(adapter).toHaveBeenCalledOnce();
      expect(toast).not.toHaveBeenCalled();
    } finally {
      requestClient.instance.defaults.adapter = original;
    }
  },
);
it('keeps transport and code precedence', () => {
  expect(
    toApiRequestErrorMeta({
      response: { status: 403, data: { msg: null, code: 403 } },
    }).businessCode,
  ).toBeUndefined();
  expect(toApiRequestErrorMeta({ code: 'ERR_NETWORK' }).transport).toBe(
    'network',
  );
  expect(toApiRequestErrorMeta({ code: 'ERR_CANCELED' }).transport).toBe(
    'abort',
  );
  expect(toApiRequestErrorMeta({ code: 'ETIMEDOUT' }).transport).toBe(
    'timeout',
  );
});
