export interface PlanChoice { pluginId:string; version:string; detectorId:string; profileId:string }
export interface PlanRegion { regionCode:string; regionVersion:string; label?:string }
export interface PlanDraft extends PlanChoice { title:string; regionCode?:string; regionVersion?:string }
export interface PlanItem extends PlanChoice {
  id:string; title:string; regionCode?:string|null; regionVersion?:string|null; regionLabel?:string|null;
  state:string; deviceEvaluation:string;
}
export interface PlanCapability {
  createAvailable:boolean; runtimeAvailable:boolean; regionSubscriptionAvailable:boolean; reason:string;
}
export interface LiveEventScope { taskId:string; eventId?:string; eventCursor?:string }

const base='/api/v1/vision/plugins/tasks';
const planId=/^vplan_[a-f0-9]{32}$/;
const safeId=/^[a-zA-Z0-9_-]{1,128}$/;
export function planWorkspaceAvailable(caps:PlanCapability|null|undefined) {
  return !!caps && (caps.createAvailable || caps.runtimeAvailable || caps.reason==='TASK_CONTROL_REQUIRED');
}

export function planCreationAllowed(caps:PlanCapability|null|undefined,catalog:PlanChoice[]) {
  return caps?.createAvailable === true && catalog.length > 0;
}

/** A saved plan is not a detector execution or an event authorization. */
export function chooseLiveEventScope(source:LiveEventScope|undefined,planSelected:boolean) {
  return source && !planSelected && safeId.test(source.taskId) && !source.taskId.startsWith('vplan_')
    ? source : undefined;
}

export function planStateLabel(state:string) {
  switch(state){
    case 'WAITING_FOR_DEVICES': return '等待设备（未评估）';
    case 'WAITING_FOR_RUNTIME': return '等待运行环境';
    default: return '状态未确认';
  }
}

export function choiceKey(row:PlanChoice) {
  return JSON.stringify([row.pluginId,row.version,row.detectorId,row.profileId]);
}

function isChoice(value:unknown):value is PlanChoice {
  if(!value || typeof value!=='object')return false;
  const {pluginId,version,detectorId,profileId}=value as Partial<PlanChoice>;
  return typeof pluginId==='string' && /^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)+$/.test(pluginId) &&
    typeof version==='string' && /^(0|[1-9]\d{0,7})(\.(0|[1-9]\d{0,7})){2}$/.test(version) &&
    typeof detectorId==='string' && /^fixture(\.[a-z][a-z0-9-]*)+$/.test(detectorId) &&
    typeof profileId==='string' && /^[a-z0-9][a-z0-9.-]{0,47}$/.test(profileId);
}

function isItem(value:unknown):value is PlanItem {
  if(!isChoice(value))return false;
  const row=value as Partial<PlanItem>;
  return typeof row.id==='string'&&planId.test(row.id)&&typeof row.title==='string'&&
    typeof row.state==='string'&&typeof row.deviceEvaluation==='string';
}

export class PlanRequestError extends Error {
  constructor(readonly status:number) {super(`Vision plan request failed (${status})`);}
}

export function createPlanApi(apiPrefix:string,getToken:()=>null|string|undefined){
  async function request(suffix:string,signal:AbortSignal,write?:{body:PlanDraft;key:string}):Promise<unknown>{
    const token=getToken();
    if(!token)throw new PlanRequestError(401);
    const url=new URL(apiPrefix.replace(/\/$/,'')+base+suffix,window.location.origin);
    if(url.origin!==window.location.origin||url.search||url.hash)throw new PlanRequestError(400);
    if(suffix==='')url.searchParams.set('limit','50');
    if(write)url.searchParams.delete('limit');
    const res=await fetch(url,{
      cache:'no-store',credentials:'same-origin',mode:'same-origin',redirect:'error',referrerPolicy:'no-referrer',
      method:write?'POST':'GET',body:write?JSON.stringify(write.body):undefined,
      headers:{Accept:'application/json',Authorization:`Bearer ${token}`,...(write?{'Content-Type':'application/json','Idempotency-Key':write.key}:{})},
      signal:AbortSignal.any([signal,AbortSignal.timeout(15_000)]),
    });
    if(!res.ok)throw new PlanRequestError(res.status);
    if(!res.headers.get('content-type')?.startsWith('application/json'))throw new PlanRequestError(502);
    const payload:unknown=await res.json();
    if(signal.aborted||token!==getToken())throw new PlanRequestError(401);
    return payload;
  }

  return {
    async capabilities(signal:AbortSignal){
      try{
        const cap=await request('/capabilities',signal) as Partial<PlanCapability>|null;
        if(!cap||typeof cap.createAvailable!=='boolean'||typeof cap.runtimeAvailable!=='boolean'||
          typeof cap.regionSubscriptionAvailable!=='boolean'||typeof cap.reason!=='string')throw new PlanRequestError(502);
        return cap as PlanCapability;
      }catch(error){
        if(error instanceof PlanRequestError&&error.status===404)return null;
        throw error;
      }
    },
    async catalog(signal:AbortSignal){
      const rows=await request('/catalog',signal);
      if(!Array.isArray(rows))throw new PlanRequestError(502);
      return rows.filter(isChoice);
    },
    async list(signal:AbortSignal){
      const rows=await request('',signal);
      if(!Array.isArray(rows)||rows.length>50||!rows.every(isItem))throw new PlanRequestError(502);
      return rows;
    },
    async detail(id:string,signal:AbortSignal){
      if(!planId.test(id))throw new PlanRequestError(400);
      const row=await request('/'+id,signal);
      if(!isItem(row)||row.id!==id)throw new PlanRequestError(502);
      return row;
    },
    async create(body:PlanDraft,key:string,signal:AbortSignal){
      const row=await request('',signal,{body,key});
      if(!isItem(row))throw new PlanRequestError(502);
      return row;
    },
  };
}
