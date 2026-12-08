import { describe, expect, it, vi } from 'vitest';

import {
  getPluginVersion,
  listPluginVersions,
  pluginVersionAction,
  pluginVersionErrorStatus,
  transitionPluginVersion,
} from './plugin-versions';

const { request } = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('#/api/request', () => ({
  requestWithErrorMeta: request,
  toApiRequestErrorMeta: () => ({}),
}));

describe('Python plugin version contract', () => {
  it('permits only the next confirmed server-side lifecycle action', () => {
    expect(['UPLOADED', 'VERIFIED', 'BUILT', 'REVOKED', 'UNKNOWN'].map(
      (value) => pluginVersionAction(value),
    )).toEqual([undefined, undefined, undefined, undefined, undefined]);
    expect(pluginVersionAction('SELF_TESTED')).toBe('approve');
    expect(pluginVersionAction('APPROVED')).toBe('publish');
    expect(pluginVersionAction('PUBLISHED')).toBe('revoke');
  });

  it('only sends the immutable identity plus expected revision', async () => {
    const base = '/api/v1/vision/plugin-versions';
    await listPluginVersions();
    await getPluginVersion('vendor/custom', '1.0+2');
    await transitionPluginVersion({ pluginId:'sample', version:'1.0', revision:3, state:'APPROVED' }, 'publish');
    expect(request.mock.calls).toEqual([
      [base, { method: 'GET' }],
      [base + '/vendor%2Fcustom/1.0%2B2', {method:'GET'}],
      [base + '/sample/1.0/publish', {method:'POST', data:{expectedRevision:3}}],
    ]);
  });

  it('refuses invalid state changes without reaching the server', async () => {
    request.mockClear();
    await expect(transitionPluginVersion(
      {pluginId:'sample', version:'1', state:'UPLOADED', revision:0}, 'publish',
    )).rejects.toThrow();
    expect(request).not.toHaveBeenCalled();
  });

  it('distinguishes conflicts, disabled feature and not authorized', () => {
    expect(pluginVersionErrorStatus({meta:{httpStatus:404}})).toBe(404);
    expect(pluginVersionErrorStatus({meta:{httpStatus:403}})).toBe(403);
    expect(pluginVersionErrorStatus({meta:{httpStatus:200,businessCode:'409'}})).toBe(409);
  });
});
