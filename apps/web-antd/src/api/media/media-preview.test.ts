import { describe, expect, it } from 'vitest';
import { buildMediaPreviewUrls } from './media-preview';

describe('media preview route', () => {
  it('addresses an exact node/app/stream through the backend, never the ZLM origin', () => {
    expect(buildMediaPreviewUrls('/api/', {
      app: 'rtp', node: 'office-west', stream: 'gb_live_123', vhost: '__defaultVhost__',
    })).toEqual({
      httpFlv: '/api/api/v1/media-preview/flv?node=office-west&vhost=__defaultVhost__&app=rtp&stream=gb_live_123',
      webrtc: '/api/api/v1/media-preview/webrtc?node=office-west&vhost=__defaultVhost__&app=rtp&stream=gb_live_123',
    });
  });

  it('encodes identifiers without injecting query parameters or origin URLs', () => {
    const { httpFlv } = buildMediaPreviewUrls('/api', {
      app: 'rtp', node: 'n', stream: 'stream&node=evil', vhost: '__defaultVhost__',
    });
    expect(new URL(httpFlv, 'https://operator.example').searchParams.getAll('node')).toEqual(['n']);
  });
});
