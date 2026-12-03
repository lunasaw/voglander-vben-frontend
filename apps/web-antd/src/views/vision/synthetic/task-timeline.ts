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

export interface ScanRound {
  at: number;
  hits: number;
  id: string;
  outcome: string;
  processed: number;
  tested?: string[];
}
export interface TrackPhase {
  at: number;
  eventId?: string;
  phase: 'LOCKED' | 'LOST' | 'REACQUIRED';
}

/** Loss requires two successful nonmatching checks of the last camera; an error is not evidence of absence. */
export function trackingPhases(events: TaskObservation[], rounds: ScanRound[]): TrackPhase[] {
  const grouped=new Map<string,TaskObservation[]>();
  for(const event of events) {
    const found=grouped.get(event.executionId)??[];
    found.push(event);
    grouped.set(event.executionId,found);
  }
  const result:TrackPhase[]=[];
  let camera='';
  let hasSeen=false;
  let misses=0;
  const allRounds=[...new Map(rounds.map(r=>[r.id,r])).values()].sort((a,b)=>a.at-b.at);
  for(const round of allRounds) {
    const hits=grouped.get(round.id)??[];
    const matchingCameras=new Set(hits.map(h=>`${h.deviceId}:${h.channelId}`));
    if(matchingCameras.size===1 && hits[0]) {
      const event=hits[0];
      const target=`${event.deviceId}:${event.channelId}`;
      if(target!==camera) {
        result.push({phase:hasSeen?'REACQUIRED':'LOCKED',at:Date.parse(event.occurredAt),eventId:event.eventId});
      }
      camera=target;
      misses=0;
      hasSeen=true;
    } else if(camera && round.outcome==='COMPLETE' && round.hits===0 && round.processed>0
      && round.tested?.includes(camera)) {
      if(++misses===2) {
        result.push({phase:'LOST',at:round.at});
        camera='';
        misses=0;
      }
    } else {
      misses=0;
    }
  }
  return result;
}
