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

const SECOND = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/;

function archiveClock(value: string) {
  if (!SECOND.test(value)) return Number.NaN;
  // Treat the device's wall clock as a neutral timeline; do not apply the
  // viewer's timezone or DST rules when computing an offset.
  const timestamp = Date.parse(`${value}Z`);
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 19) === value
    ? timestamp : Number.NaN;
}

export function recordingDuration(start: string, end: string) {
  const seconds = (archiveClock(end) - archiveClock(start)) / 1000;
  return Number.isInteger(seconds) && seconds > 0 && seconds <= 86_400 ? seconds : 0;
}

export function playbackSeekRange(start: string, end: string, offset: number) {
  const seconds = recordingDuration(start, end);
  if (!Number.isInteger(offset) || offset < 0 || offset >= seconds) {
    throw new Error('请选择录像片段中的有效时间');
  }
  return {
    startTime: new Date(archiveClock(start) + offset * 1000).toISOString().slice(0, 19),
    endTime: end,
  };
}
