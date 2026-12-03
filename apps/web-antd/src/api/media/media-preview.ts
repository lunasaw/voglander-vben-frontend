interface MediaTarget {
  app: string;
  node: string;
  stream: string;
  vhost: string;
}

export type ManagedPreviewUrls = Record<'httpFlv' | 'webrtc', string>;

/** Build URLs from an already registered media target, not from the node's advertised URL. */
export function buildMediaPreviewUrls(apiBase: string, target: MediaTarget): ManagedPreviewUrls {
  const base = `${apiBase.replace(/\/+$/, '')}/api/v1/media-preview`;
  const query = new URLSearchParams({
    node: target.node,
    vhost: target.vhost,
    app: target.app,
    stream: target.stream,
  });
  return {
    httpFlv: `${base}/flv?${query}`,
    webrtc: `${base}/webrtc?${query}`,
  };
}
