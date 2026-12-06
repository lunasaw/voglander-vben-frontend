export interface RecordingClip {
  bytes: number;
  closedAt: string;
  key: string;
  startedAt: string;
}
export interface RecordingGap {
  from: string;
  to: string;
}
export interface RecordingTimeline {
  complete: boolean;
  gaps: RecordingGap[];
  segments: RecordingClip[];
}
export interface TimelineWindow {
  from: number;
  to: number;
}

export function recordingGapAt(timeline: RecordingTimeline | undefined, time: number) {
  return timeline?.complete && timeline.gaps.find(({ from, to }) =>
    Date.parse(from) <= time && time < Date.parse(to));
}

export function recordingGapBetween(
  timeline: RecordingTimeline | undefined,
  previous: RecordingClip | undefined,
  next: RecordingClip,
) {
  if (!timeline?.complete || !previous) return false;
  const start = Date.parse(previous.closedAt);
  const end = Date.parse(next.startedAt);
  return timeline.gaps.some(({ from, to }) => Date.parse(from) < end && Date.parse(to) > start);
}

export function fallbackTimeline(segments: RecordingClip[]): RecordingTimeline {
  return { complete: false, gaps: [], segments };
}

export function isTimelineUnavailable(error: unknown) {
  if (!error || typeof error !== 'object') return false;
  const raw = error as { code?: number; response?: { status?: number }; status?: number };
  return [404, 405, 501].includes(Number(raw.response?.status ?? raw.status ?? raw.code));
}
