import { describe, expect, it } from 'vitest';
import { projectMediaUrl } from './media';

describe('Tianyan evidence URL projection', () => {
  const origin = 'https://site.example';
  it('adds the platform API prefix through same-origin reverse proxy', () => {
    expect(
      projectMediaUrl('/api/tianyan/v1/media/signed-token', origin, '/api'),
    ).toBe('https://site.example/api/tianyan/v1/media/signed-token');
  });
  it('rejects arbitrary paths, off-origin assets, hashes, and escaping', () => {
    for (const value of [
      'https://unknown.example/api/tianyan/v1/media/key',
      '/private',
      '/api/tianyan/v1/media/../../login',
      '/api/tianyan/v1/media/key#fragment',
    ]) {
      expect(projectMediaUrl(value, origin, '/api')).toBe('');
    }
    expect(
      projectMediaUrl('/api/tianyan/v1/media/key', origin, '//other.example'),
    ).toBe('');
  });
});
