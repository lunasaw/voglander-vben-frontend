import type { H3Event } from 'h3';

import { afterEach, expect, it, vi } from 'vitest';

import {
  generateAccessToken,
  generateRefreshToken,
  verifyAccessToken,
  verifyRefreshToken,
} from '../utils/jwt-utils';

const account = {
  id: 42,
  realName: 'Sample',
  roles: ['user'],
  username: 'sample',
};
const user = { ...account, password: 'synthetic' };
const event = {} as H3Event;

afterEach(() => {
  vi.unstubAllGlobals();
});

it('rejects an authorization header without a token', () => {
  vi.stubGlobal('getHeader', () => 'Bearer');
  expect(verifyAccessToken(event)).toBeNull();
});

it('rejects access and refresh tokens for a removed mock user', () => {
  vi.stubGlobal('MOCK_USERS', []);
  vi.stubGlobal('getHeader', () => `Bearer ${generateAccessToken(user)}`);
  expect(verifyAccessToken(event)).toBeNull();
  expect(verifyRefreshToken(generateRefreshToken(user))).toBeNull();
});

it('returns the current account without its password for both token types', () => {
  vi.stubGlobal('MOCK_USERS', [user]);
  vi.stubGlobal('getHeader', () => `Bearer ${generateAccessToken(user)}`);
  expect(verifyAccessToken(event)).toEqual(account);
  expect(verifyRefreshToken(generateRefreshToken(user))).toEqual(account);
});
