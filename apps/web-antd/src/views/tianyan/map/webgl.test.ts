import { describe, expect, it, vi } from 'vitest';

import {
  canApplyDarkBasemap,
  resolveBasemap,
  supportsNormalWebGL,
} from './webgl';

describe('Tianyan normal WebGL support', () => {
  it('requests only contexts that respect the provider performance policy', () => {
    const request = vi.fn().mockReturnValue(false);
    expect(supportsNormalWebGL(request)).toBe(false);
    expect(request.mock.calls).toEqual([
      ['webgl2', { failIfMajorPerformanceCaveat: true }],
      ['webgl', { failIfMajorPerformanceCaveat: true }],
    ]);
  });

  it('honors an already-enabled context and falls back from WebGL2 to WebGL1', () => {
    const request = vi
      .fn()
      .mockImplementation((name: string) => name === 'webgl');
    expect(supportsNormalWebGL(request)).toBe(true);
    expect(canApplyDarkBasemap(true, true)).toBe(true);
    expect(canApplyDarkBasemap(true)).toBe(true);
  });

  it('preserves standard and satellite; unsupported custom dark resolves to standard', () => {
    expect(canApplyDarkBasemap(true, false)).toBe(false);
    expect(canApplyDarkBasemap(false, true)).toBe(false);
    expect(resolveBasemap('dark', false)).toBe('standard');
    expect(resolveBasemap('satellite', false)).toBe('satellite');
    expect(resolveBasemap('standard', true)).toBe('standard');
    expect(resolveBasemap('dark', true)).toBe('dark');
  });
});
