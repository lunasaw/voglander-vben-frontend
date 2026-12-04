import { describe, expect, it } from 'vitest';
import { focusEvents, eventSegments, trackingPhases, type TaskObservation } from './task-timeline';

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


it('uses a healthy miss to report loss, not a partial round, then records the new hit', () => {
  const north=hit('north','a',1000);
  const west={...hit('west','b',6000), executionId:'e6'};
  expect(trackingPhases([north,west], [
    {id:'e',at:1500,outcome:'COMPLETE',processed:5,hits:1},
    {id:'bad',at:2500,outcome:'PARTIAL',processed:5,hits:0,tested:['a:a']},
    {id:'e3',at:3500,outcome:'COMPLETE',processed:5,hits:0,tested:['a:a']},
    {id:'e4',at:4500,outcome:'COMPLETE',processed:5,hits:0,tested:['a:a']},
    {id:'e6',at:6500,outcome:'COMPLETE',processed:5,hits:1},
  ] ).map(x=>[x.phase,x.eventId??null,x.at])).toEqual([
    ['LOCKED','north',1000],['LOST',null,3500],['REACQUIRED','west',6000],
  ]);
});
