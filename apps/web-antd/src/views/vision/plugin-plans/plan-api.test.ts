import { afterEach, describe, expect, it, vi } from 'vitest';
import { chooseLiveEventScope, createPlanApi, planCreationAllowed, planStateLabel, planWorkspaceAvailable } from './plan-api';
afterEach(()=>vi.unstubAllGlobals());
const task={id:'vplan_'+'a'.repeat(32),title:'Fixture',pluginId:'safe.fixture',version:'1.0.0',detectorId:'fixture.shape',profileId:'cpu',state:'WAITING_FOR_RUNTIME',deviceEvaluation:'NOT_STARTED'};
const base='/api/api/v1/vision/plugins/tasks';
const choice={pluginId:task.pluginId,version:task.version,detectorId:task.detectorId,profileId:task.profileId};
const raw=(json:unknown)=>new Response(JSON.stringify(json),{headers:{'content-type':'application/json'}});
describe('plugin plan workbench contract',()=>{
 it('uses only the exact authenticated #158 routes and raw bodies',async()=>{
  const request=vi.fn().mockResolvedValueOnce(raw({createAvailable:true,runtimeAvailable:false,regionSubscriptionAvailable:false,reason:'HELD_PLANS_ONLY'}))
   .mockResolvedValueOnce(raw([choice])).mockResolvedValueOnce(raw([task])).mockResolvedValueOnce(raw(task)).mockResolvedValueOnce(raw(task));
  vi.stubGlobal('fetch',request);
  const api=createPlanApi('/api',()=> 'loopback-fixture');
  const sig=new AbortController().signal;
  expect(await api.capabilities(sig)).toMatchObject({createAvailable:true});
  expect(await api.catalog(sig)).toEqual([choice]);
  expect(await api.list(sig)).toEqual([task]);
  expect(await api.detail(task.id,sig)).toEqual(task);
  const body={...choice,title:'Fixture',regionCode:'500000',regionVersion:'fixture-v1'};
  await api.create(body,'fixture-key',sig);
  expect(request.mock.calls.map(([url,opts])=>[url.pathname,opts.method,opts.headers.Authorization])).toEqual([
   [base+'/capabilities','GET','Bearer loopback-fixture'],[base+'/catalog','GET','Bearer loopback-fixture'],
   [base,'GET','Bearer loopback-fixture'],[base+'/'+task.id,'GET','Bearer loopback-fixture'],
   [base,'POST','Bearer loopback-fixture'],
  ]);
  const createOptions = request.mock.calls[4]?.[1];
  if (!createOptions) throw new Error('Expected plan creation request');
  expect(JSON.parse(createOptions.body)).toEqual(body);
  expect(createOptions.headers['Idempotency-Key']).toBe('fixture-key');
  expect(createOptions.redirect).toBe('error');
 });
 it('gate needs capability and nonempty catalog; plans never become event IDs',()=>{
  const caps={createAvailable:true,runtimeAvailable:false,regionSubscriptionAvailable:false,reason:'HELD_PLANS_ONLY'};
  expect(planWorkspaceAvailable(caps)).toBe(true);
  expect(planWorkspaceAvailable(null)).toBe(false);
  expect(planWorkspaceAvailable({...caps,createAvailable:false,reason:'TRUSTED_CPU_CATALOG_UNAVAILABLE'})).toBe(false);
  expect(planWorkspaceAvailable({...caps,createAvailable:false,reason:'TASK_CONTROL_REQUIRED'})).toBe(true);
  expect(planCreationAllowed(caps,[choice])).toBe(true);
  expect(planCreationAllowed(null,[choice])).toBe(false);
  expect(planCreationAllowed({...caps,createAvailable:false},[choice])).toBe(false);
  expect(planCreationAllowed(caps,[])).toBe(false);
  expect(chooseLiveEventScope({taskId:task.id,eventId:'evt',eventCursor:'1'},false)).toBeUndefined();
  expect(chooseLiveEventScope({taskId:'native-task',eventId:'evt',eventCursor:'1'},true)).toBeUndefined();
  expect(chooseLiveEventScope({taskId:'native-task',eventId:'evt',eventCursor:'1'},false)).toMatchObject({taskId:'native-task'});
  expect(planStateLabel('WAITING_FOR_DEVICES')).toContain('未评估');
  expect(planStateLabel('RUNNING')).toBe('状态未确认');
 });
 it('treats optional feature nonavailability separately from no permission',async()=>{
  const request=vi.fn().mockResolvedValueOnce(new Response(null,{status:404})).mockResolvedValueOnce(new Response(null,{status:403}));
  vi.stubGlobal('fetch',request);
  const api=createPlanApi('/api',()=> 'loopback-fixture');
  const sig=new AbortController().signal;
  await expect(api.capabilities(sig)).resolves.toBeNull();
  await expect(api.capabilities(sig)).rejects.toMatchObject({status:403});
 });
});
