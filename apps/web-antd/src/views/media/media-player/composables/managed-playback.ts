export interface ManagedPlayerError {
  code?: number;
  message: string;
  retryAfter?: number;
}

export function managedFailure(error: ManagedPlayerError) {
  const code = error.code;
  if (code === 401 || code === 403) return {
    retry: false, message: '登录已失效或没有播放权限，请确认账号后重试。',
  };
  if (code === 400 || code === 415 || code === 422 || code === 501) return {
    retry: false, message: '当前媒体或浏览器不支持该播放方式，请切换协议或检查编码。',
  };
  if (code === 429 || code === 503) return {
    retry: true, message: '媒体节点观看容量已满，正在等待空位。',
  };
  if (code === 502 || code === 504) return {
    retry: true, message: '媒体节点连接失败或超时，请检查节点网络。',
  };
  if (code === 404) return {
    retry: true, message: '媒体节点暂未找到这路视频，正在检查源流。',
  };
  return { retry: true, message: '浏览器暂未收到可解码画面，请检查源流与媒体网络。' };
}

export function retryDelay(backoffMs: number, suggestedSeconds: number | undefined) {
  const retryAfter = Number.isFinite(suggestedSeconds) ? suggestedSeconds ?? 0 : 0;
  return Math.max(backoffMs, Math.min(30_000, retryAfter * 1000));
}
