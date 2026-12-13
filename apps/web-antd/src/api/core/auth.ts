import { baseRequestClient, requestClient } from '#/api/request';

export namespace AuthApi {
  /** 登录接口参数 */
  export interface LoginParams {
    password?: string;
    username?: string;
  }

  /** 登录接口返回值 */
  export interface LoginResult {
    accessToken: string;
  }

  export interface RefreshTokenResult {
    code: number;
    data?: { data?: string };
  }
}

/**
 * 登录
 */
export async function loginApi(data: AuthApi.LoginParams) {
  return requestClient.post<AuthApi.LoginResult>('/auth/login', data);
}

/**
 * 刷新accessToken
 */
export async function refreshTokenApi(token: string) {
  const response = await baseRequestClient.post<{
    data: AuthApi.RefreshTokenResult;
  }>('/auth/refresh', undefined, {
    headers: { Authorization: `Bearer ${token}` },
    withCredentials: true,
  });
  const next = response.data?.data?.data;
  if (response.data?.code !== 0 || typeof next !== 'string' || !next.trim()) {
    throw new Error('Token refresh rejected');
  }
  return next.trim();
}

/**
 * 退出登录
 */
export async function logoutApi(token: string) {
  return baseRequestClient.post('/auth/logout', undefined, {
    headers: { Authorization: `Bearer ${token}` },
    withCredentials: true,
  });
}

/**
 * 获取用户权限码
 */
export async function getAccessCodesApi() {
  return requestClient.get<string[]>('/auth/codes');
}
