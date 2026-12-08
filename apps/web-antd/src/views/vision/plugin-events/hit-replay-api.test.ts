import { afterEach,describe,expect,it,vi } from 'vitest';
import { getReplayCapability,getReplayLocator,projectReplayLocator } from './hit-replay-api';
const auth = vi.hoisted(() => ({accessToken:'fixture-only'}));
vi.mock('@vben/stores', () => ({ useAccessStore: () => auth }));
vi.mock('@vben/hooks', () => ({ useAppConfig: () => ({apiURL:'/api'}) }));
const sample = {taskId:'task-a',eventId:'event-a',eventCursor:'9007199254740993'};
const base='/api/v1/vision/plugins/tasks/task-a/events/';
const clip=base+sample.eventCursor+'/evidence/clip/'+'a'.repeat(64);
const locator=()=>({...sample,mediaPath:clip,offsetMs:2300,durationMs:4400,recordingStartMs:1,expiresAtMs:Date.now()+5000});
const payload=(value:unknown)=>new Response(JSON.stringify(value),{headers:{'content-type':'application/json'}});
afterEach(()=>{auth.accessToken='fixture-only';vi.unstubAllGlobals();});
describe('platform clip locator #163',()=>{
  it('strictly projects the same task/event/cursor bound clip route through the API prefix',()=>{
    expect(projectReplayLocator(locator(),sample,'/api')?.mediaPath).toBe('/api'+clip);
    expect(projectReplayLocator(locator(),{...sample,taskId:'task-b'},'/api')).toBeNull();
    expect(projectReplayLocator(locator(),{...sample,eventId:'event-b'},'/api')).toBeNull();
    expect(projectReplayLocator(locator(),{...sample,eventCursor:'4'},'/api')).toBeNull();
    for(const mediaPath of [clip+'?token=unsafe','/somewhere',clip.replace('task-a','task-x')]){
      expect(projectReplayLocator({...locator(),mediaPath},sample,'/api')).toBeNull();
    }
    expect(projectReplayLocator({...locator(),expiresAtMs:Date.now()-1},sample,'/api')).toBeNull();
    expect(projectReplayLocator(locator(),sample,'https://other.example')).toBeNull();
  });
  it('uses actual raw-body locator/capability routes, with bearer only in headers',async()=>{
    const signal=new AbortController().signal;
    const req=vi.fn().mockResolvedValueOnce(payload({available:false,reason:'ARCHIVE_SOURCE_UNAVAILABLE'}))
      .mockResolvedValueOnce(payload(locator())).mockResolvedValueOnce(new Response('',{status:403}));
    vi.stubGlobal('fetch',req);
    await expect(getReplayCapability(sample.taskId,signal)).resolves.toEqual({available:false,reason:'ARCHIVE_SOURCE_UNAVAILABLE'});
    await expect(getReplayLocator(sample,signal)).resolves.toMatchObject({mediaPath:'/api'+clip,offsetMs:2300});
    await expect(getReplayLocator(sample,signal)).rejects.toMatchObject({status:403});
    const [capabilityCall, locatorCall] = req.mock.calls;
    if (!capabilityCall || !locatorCall) throw new Error('Expected capability and locator requests');
    const [capUrl, cap] = capabilityCall;
    const [locUrl, loc] = locatorCall;
    expect(capUrl.pathname).toBe('/api'+base+'evidence-capability');
    expect(locUrl.pathname).toBe('/api'+base+sample.eventCursor+'/evidence');
    expect(locUrl.search).toBe('');
    expect(loc.headers.Authorization).toBe('Bearer fixture-only');
    expect(cap.redirect).toBe('error');
    expect(loc.redirect).toBe('error');
  });
  it('does not return a prior account grant after session rotation while awaiting the server',async()=>{
    let send:((response:Response)=>void)|undefined;
    vi.stubGlobal('fetch',vi.fn(()=>new Promise((resolve)=>{send=resolve;})));
    const pending=getReplayLocator(sample,new AbortController().signal);
    auth.accessToken='different-fixture';
    send?.(payload(locator()));
    await expect(pending).rejects.toMatchObject({status:401});
  });
});
