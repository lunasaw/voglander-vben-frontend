import type { Point } from '#/views/device/map/amap';

export interface TaskObservation {
  box: { height: number; width: number; x: number; y: number };
  channelId: string;
  clip?: string;
  clipOffsetMs: number;
  deviceId: string;
  eventId: string;
  executionId: string;
  occurredAt: string;
  position?: null | { latitude: number; longitude: number };
  score: number;
  still?: string;
  taskId: string;
}

export function focusEvents(events: TaskObservation[], id: string) {
  return [...new Map(events.filter(e => e.taskId === id && Number.isFinite(Date.parse(e.occurredAt)))
    .map(e => [e.eventId, e])).values()].sort((a,b) =>
      Date.parse(a.occurredAt)-Date.parse(b.occurredAt) || a.eventId.localeCompare(b.eventId));
}

export function mapPosition(event: TaskObservation): Point | undefined {
  const coord = event.position;
  if (!coord || !Number.isFinite(coord.latitude) || !Number.isFinite(coord.longitude)
    || Math.abs(coord.latitude) > 90 || Math.abs(coord.longitude) > 180) return;
  return [coord.longitude, coord.latitude];
}

export function eventSegments(events: TaskObservation[], detector?: string) {
  if (detector !== 'SYNTHETIC_FACE') return [];
  return events.slice(1).flatMap((next,i) => {
    const prior = events[i]!;
    if (prior.deviceId === next.deviceId && prior.channelId === next.channelId) return [];
    const start = mapPosition(prior);
    const end = mapPosition(next);
    if (!start || !end || (start[0] === end[0] && start[1] === end[1])) return [];
    return [{ key:`${prior.eventId}:${next.eventId}`, start, end }];
  });
}
