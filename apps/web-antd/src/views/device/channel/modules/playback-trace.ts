type Milestone = 'request-start' | 'session-ready' | 'sdp-answer' | 'ice-connected' | 'first-presented-frame';

export function createPlaybackTrace(signal: AbortSignal) {
  if (!performance.getEntriesByName('record-playback/enable', 'mark').length) return;
  const start = performance.now();
  const seen = new Set<Milestone>();

  function mark(name: Milestone) {
    if (signal.aborted || seen.has(name)) return;
    seen.add(name);
    performance.measure(`record-playback/${name}`, { start, end: performance.now() });
  }

  function watchFrame(media: HTMLVideoElement) {
    if (typeof media.requestVideoFrameCallback !== 'function' || signal.aborted) return;
    const callback = media.requestVideoFrameCallback(() => mark('first-presented-frame'));
    signal.addEventListener('abort', () => media.cancelVideoFrameCallback(callback), { once: true });
  }

  return { mark, watchFrame };
}
