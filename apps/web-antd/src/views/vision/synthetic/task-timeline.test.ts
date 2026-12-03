import { describe, expect, it } from 'vitest';
import { focusEvents, eventSegments, type TaskObservation } from './task-timeline';

const hit = (eventId: string, camera: string, time: number, position = true): TaskObservation => ({
  eventId, deviceId: camera, channelId: camera, occurredAt: new Date(time).toISOString(),
  executionId: 'e', taskId: 't', box: {x:0, y:0, width:10, height:20}, clipOffsetMs: 0, score: .9,
  position: position ? {longitude: 116 + time/1e6, latitude: 39} : null,
});

describe('persisted event view', ()=>{
  it('sorts and deduplicates records within the selected task', ()=>{
    expect(focusEvents([hit('c','c',3000),hit('a','a',1000),hit('a','a',1000),
      {...hit('b','b',2000),taskId:'other'}], 't').map(x=>x.eventId)).toEqual(['a','c']);
  });
  it('never joins across unknown locations or treats generic person detections as a track', ()=>{
    const hits=[hit('a','a',1000),hit('b','b',2000,false),hit('c','c',3000),hit('d','d',4000)];
    expect(eventSegments(hits, 'SYNTHETIC_FACE').map(x=>x.key)).toEqual(['c:d']);
    expect(eventSegments(hits, 'PERSON')).toEqual([]);
  });
});
