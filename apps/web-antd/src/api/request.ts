/**
 * 该文件可自行根据业务逻辑进行调整
 */
import type { RequestClientConfig, RequestClientOptions } from '@vben/request';

import { useAppConfig } from '@vben/hooks';
import { $t, i18n } from '@vben/locales';
import { preferences } from '@vben/preferences';
import {
  defaultResponseInterceptor,
  errorMessageResponseInterceptor,
  RequestClient,
} from '@vben/request';
import { useAccessStore } from '@vben/stores';

import { message } from 'ant-design-vue';

import { useAuthStore } from '#/store';
import { getCurrentNodeKey } from '#/utils/node-state';

import { refreshTokenApi } from './core';
import { changeSession, currentSession, refreshOnce } from './session';

const { apiURL } = useAppConfig(import.meta.env, import.meta.env.PROD);

function createRequestClient(baseURL: string, options?: RequestClientOptions) {
  const client = new RequestClient({
    unwrapErrorResponse: true,
    ...options,
    baseURL,
  });

  /**
   * 重新认证逻辑
   */
  async function doReAuthenticate() {
    console.warn('Access token or refresh token is invalid or expired. ');
    const accessStore = useAccessStore();
    const authStore = useAuthStore();
    if (
      preferences.app.loginExpiredMode === 'modal' &&
      accessStore.isAccessChecked
    ) {
      changeSession();
      accessStore.setAccessToken(null);
      accessStore.setLoginExpired(true);
    } else {
      await authStore.logout();
    }
  }

  function formatToken(token: null | string) {
    return token ? `Bearer ${token}` : null;
  }

  // 请求头处理
  client.addRequestInterceptor({
    fulfilled: async (config) => {
      const accessStore = useAccessStore();

      const request = config as typeof config & { sessionId?: number };
      if (
        request.sessionId !== undefined &&
        request.sessionId !== currentSession()
      ) {
        throw new Error('Session changed before retry');
      }
      request.sessionId = currentSession();
      config.headers.Authorization = formatToken(accessStore.accessToken);
      config.headers['Accept-Language'] =
        i18n.global.locale.value || preferences.app.locale;

      if (config.url?.includes('/zlm/api')) {
        const currentNodeKey = getCurrentNodeKey();

        if (currentNodeKey) {
          config.headers['X-Node-Key'] = currentNodeKey;
        } else {
          console.error('❌ No node key available for ZLM API request');
        }
      }

      return config;
    },
  });

  // 处理返回的响应数据格式
  client.addResponseInterceptor(
    defaultResponseInterceptor({
      codeField: 'code',
      dataField: 'data',
      successCode: 0,
    }),
  );

  // Keep one refresh per session. A late 401 or refresh must never replay an
  // old request with a new user's credentials or sign out the new user.
  client.addResponseInterceptor({
    rejected: async (error) => {
      const { config, response } = error;
      if (response?.status !== 401 || config?.sessionId !== currentSession()) {
        throw error;
      }
      const store = useAccessStore();
      const token = store.accessToken;
      if (!token || config.url === '/auth/login') throw error;
      if (!preferences.app.enableRefreshToken || config.__isRetryRequest) {
        await doReAuthenticate();
        throw error;
      }
      // Another 401 may already have refreshed this generation.
      if (config.headers.Authorization === formatToken(token)) {
        try {
          await refreshOnce(async () => {
            const next = await refreshTokenApi(token);
            if (
              config.sessionId === currentSession() &&
              store.accessToken === token
            ) {
              store.setAccessToken(next);
            }
            return next;
          });
        } catch (error_) {
          if (
            config.sessionId === currentSession() &&
            store.accessToken === token
          ) {
            await doReAuthenticate();
          }
          throw error_;
        }
      }
      if (
        config.sessionId !== currentSession() ||
        !store.accessToken ||
        config.replayAfterRefresh === false
      )
        throw error;
      return client.instance.request({ ...config, __isRetryRequest: true });
    },
  });

  // 通用的错误处理,如果没有进入上面的错误处理逻辑，就会进入这里
  client.addResponseInterceptor(
    errorMessageResponseInterceptor((msg: string, error) => {
      const responseData = error?.response?.data ?? {};
      // Never expose raw account lookup errors or server diagnostics.
      if (error?.config?.url === '/auth/login') {
        if (error.response?.status !== 200) {
          message.error(msg);
          return;
        }
        switch (String(responseData.code)) {
          case '600101':
          case '600102': {
            message.error($t('page.auth.invalidCredentials'));
            break;
          }
          case '600103': {
            message.error($t('page.auth.disabledAccount'));
            break;
          }
          default: {
            message.error($t('page.auth.loginFailed'));
          }
        }
        return;
      }
      const errorMessage = responseData?.error ?? responseData?.message ?? '';
      // 如果没有错误信息，则会根据状态码进行提示
      message.error(errorMessage || msg);
    }),
  );

  return client;
}

export const requestClient = createRequestClient(apiURL, {
  responseReturn: 'data',
});

export const baseRequestClient = new RequestClient({
  baseURL: apiURL,
  unwrapErrorResponse: true,
});

export interface ApiRequestErrorMeta {
  businessCode?: string;
  httpStatus?: number;
  message: string;
  transport: 'abort' | 'network' | 'response' | 'timeout' | 'unknown';
}

export class ApiRequestError extends Error {
  readonly meta: ApiRequestErrorMeta;

  constructor(meta: ApiRequestErrorMeta) {
    super(meta.message);
    this.name = 'ApiRequestError';
    this.meta = meta;
  }
}

function stringValue(value: unknown) {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

export function toApiRequestErrorMeta(error: unknown): ApiRequestErrorMeta {
  const candidate = error as {
    code?: string;
    config?: { signal?: AbortSignal };
    message?: string;
    name?: string;
    response?: {
      data?: Record<string, unknown>;
      status?: number;
    };
  };
  const data = candidate?.response?.data ?? {};
  const businessCode =
    stringValue(data.businessCode) ??
    stringValue(data.errorCode) ??
    stringValue(data.code);
  const messageText =
    stringValue(data.error) ??
    stringValue(data.message) ??
    stringValue(data.msg) ??
    stringValue(candidate?.message) ??
    'Request failed';

  let transport: ApiRequestErrorMeta['transport'] = 'unknown';
  if (
    candidate?.name === 'AbortError' ||
    candidate?.code === 'ERR_CANCELED' ||
    candidate?.config?.signal?.aborted
  ) {
    transport = 'abort';
  } else if (
    candidate?.code === 'ECONNABORTED' ||
    candidate?.code === 'ETIMEDOUT' ||
    candidate?.message?.toLowerCase().includes('timeout')
  ) {
    transport = 'timeout';
  } else if (candidate?.response) {
    transport = 'response';
  } else if (
    candidate?.code === 'ERR_NETWORK' ||
    candidate?.message?.includes('Network Error')
  ) {
    transport = 'network';
  }

  return {
    businessCode,
    httpStatus: candidate?.response?.status,
    message: messageText,
    transport,
  };
}

/** Uses the configured client while preserving structured failure metadata. */
export async function requestWithErrorMeta<T>(
  url: string,
  config: RequestClientConfig & { replayAfterRefresh?: boolean },
): Promise<T> {
  try {
    const requestConfig: RequestClientConfig & { url: string } = {
      ...config,
      suppressGlobalError: true,
      url,
    };
    // The configured interceptor unwraps successful API envelopes.
    return (await requestClient.instance.request(requestConfig)) as T;
  } catch (error) {
    throw new ApiRequestError(toApiRequestErrorMeta(error));
  }
}
