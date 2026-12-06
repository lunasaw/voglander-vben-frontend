const RETRY_DELAYS = [1000, 3000, 8000] as const;
const STABLE_MS = 60_000;
const STALL_MS = 8000;

/** One bounded retry budget per interruption; transient first frames don't reset it. */
export function createLiveRecovery(now = () => performance.now()) {
  let attempt = 0;
  let playingSince: number | undefined;

  return {
    next() {
      if (playingSince !== undefined && now() - playingSince >= STABLE_MS) {
        attempt = 0;
      }
      playingSince = undefined;
      const delay = RETRY_DELAYS[attempt];
      return delay === undefined
        ? undefined
        : { attempt: ++attempt, delay, maxAttempts: RETRY_DELAYS.length };
    },
    playing() {
      playingSince ??= now();
    },
    reset() {
      attempt = 0;
      playingSince = undefined;
    },
  };
}

/** Read only the decoded media clock; skip pauses and hidden tabs. */
export function createLiveStallMonitor(now = () => performance.now()) {
  let lastTime: number | undefined;
  let lastProgress = now();

  return (time: number, observable: boolean) => {
    if (!observable || lastTime !== time) {
      lastTime = time;
      lastProgress = now();
    }
    return observable && now() - lastProgress >= STALL_MS;
  };
}

export type PlaybackStage = 'frame' | 'lease' | 'rtc' | 'sdp' | 'session';

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object'
    ? (value as Record<string, unknown>)
    : {};
}

/** Don't render raw HTTP/SIP messages: upstream errors sometimes include URLs. */
export function diagnosePlayback(stage: PlaybackStage, error?: unknown) {
  const raw = object(error);
  const response = object(raw.response);
  const body = object(response.data ?? raw.data ?? error);
  const number = Number(body.code);
  const detail = body.msg ?? body.message;
  const http = Number(response.status ?? raw.status ?? number);
  if (http === 401 || http === 403) {
    return { retry: false, text: '没有播放权限，或登录已过期。请检查账号权限后重试。' };
  }
  if (http === 404 && stage === 'session') {
    return { retry: false, text: '设备或通道不存在。请刷新设备目录后重试。' };
  }
  if (stage === 'session') {
    if (number === 700002) {
      return { retry: true, text: '媒体节点不可用。请检查流媒体节点状态。' };
    }
    if (number === 700008 || (typeof detail === 'string' && /等待 RTP 媒体超时/.test(detail))) {
      return { retry: true, text: '设备已应答，但媒体节点没有收到 RTP 视频。' };
    }
    if (number === 710015 || (typeof detail === 'string' && /设备(?:或通道)?(?:当前)?(?:已)?离线/.test(detail))) {
      return { retry: true, text: '设备或通道离线。请检查设备连接。' };
    }
    if (http === 400 || http === 422) {
      return { retry: false, text: '播放请求被拒绝。请确认通道和播放时段。' };
    }
    return { retry: true, text: '未能建立设备播放会话。请检查设备、信令和媒体节点。' };
  }
  if (stage === 'lease') {
    return { retry: true, text: '播放会话已失效或无法续约。' };
  }
  if (stage === 'frame') {
    return { retry: true, text: '浏览器没有收到可解码的视频帧（首帧超时或画面停滞）。请检查视频编码和媒体网络。' };
  }
  if (stage === 'rtc') {
    return { retry: true, text: '到媒体节点的 WebRTC 连接中断。请检查 RTC 网络。' };
  }
  return { retry: true, text: '浏览器无法完成 WebRTC 协商。请检查媒体节点和 RTC 网络。' };
}
