const MINUTE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

function minutes(value: string) {
  const timestamp = Date.parse(`${value}:00Z`);
  if (!MINUTE.test(value) || !Number.isFinite(timestamp)
    || new Date(timestamp).toISOString().slice(0, 16) !== value) {
    throw new Error('请输入有效的开始和结束时间');
  }
  return timestamp;
}

export function recordInterval(start: string, end: string) {
  const duration = minutes(end) - minutes(start);
  if (duration <= 0 || duration > 86_400_000) {
    throw new Error('结束时间须晚于开始时间，单次最长查询 24 小时');
  }
  return { startTime: `${start}:00`, endTime: `${end}:00` };
}

export function playerError(stage: 'frame' | 'sdp' | 'session', error: unknown) {
  const detail = error instanceof Error ? error.message : '请求失败';
  switch (stage) {
    case 'frame': return '未收到浏览器首帧：请检查媒体地址、RTC 端口和视频编码';
    case 'sdp': return `WebRTC 协商失败：${detail}`;
    case 'session': return `设备或媒体服务未就绪：${detail}`;
  }
}
