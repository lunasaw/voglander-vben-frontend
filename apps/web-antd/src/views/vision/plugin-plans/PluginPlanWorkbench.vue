<script setup lang="ts">
import type { LiveEventScope, PlanCapability, PlanChoice, PlanDraft, PlanItem, PlanRegion } from './plan-api';

import { computed, onBeforeUnmount, ref, watch } from 'vue';

import { useVbenDrawer } from '@vben/common-ui';
import { useAppConfig } from '@vben/hooks';
import { useAccessStore } from '@vben/stores';

import { choiceKey, chooseLiveEventScope, createPlanApi, planCreationAllowed, PlanRequestError, planStateLabel } from './plan-api';

const props=defineProps<{
  /** An independently authorized native task; never derived from a held plan. */
  executionScope?: LiveEventScope;
}>();

const auth=useAccessStore();
const {apiURL}=useAppConfig(import.meta.env,import.meta.env.PROD);
const api=createPlanApi(apiURL || '',()=>auth.accessToken);
const caps=ref<null|PlanCapability>();
const choices=ref<PlanChoice[]>([]);
const plans=ref<PlanItem[]>([]);
const selected=ref<PlanItem>();
const loading=ref(false);
const catalogError=ref(false);
const issue=ref('');
const title=ref('');
const plugin=ref('');
const region=ref<PlanRegion>();
const formIssue=ref('');
const saving=ref(false);
const draftRequest=ref<{body:PlanDraft;key:string}>();
const savedMessage=ref('');
const canCreate=computed(()=>!!auth.accessToken && !loading.value && !catalogError.value && planCreationAllowed(caps.value,choices.value));
const executionToken=ref<null|string>();
watch(()=>props.executionScope,()=>{executionToken.value=auth.accessToken;},{immediate:true,flush:'sync'});
const scope=computed(()=>auth.accessToken && auth.accessToken===executionToken.value && !issue.value
  ? chooseLiveEventScope(props.executionScope,!!selected.value) : undefined);

function setRegion(value?:PlanRegion){
  region.value=value;
}
let reads:AbortController|undefined;
let detailRead:AbortController|undefined;
let write:AbortController|undefined;
let closingAfterSave=false;

const [Drawer,drawer]=useVbenDrawer({
  closeIconPlacement:'right',
  onBeforeClose:()=>!saving.value||closingAfterSave,
  onConfirm:save,
});

async function refresh() {
  reads?.abort();
  const current=new AbortController();
  reads=current;
  loading.value=true;
  issue.value='';
  catalogError.value=false;
  caps.value=undefined;
  choices.value=[];
  try{
    const capability=await api.capabilities(current.signal);
    if(current.signal.aborted)return;
    caps.value=capability;
    if(!capability){plans.value=[];return;}
    const tasks=api.list(current.signal);
    const catalog=capability.createAvailable ? api.catalog(current.signal) : Promise.resolve([]);
    const [rows,candidates]=await Promise.allSettled([tasks,catalog]);
    if(current.signal.aborted)return;
    if(rows.status==='rejected')throw rows.reason;
    plans.value=rows.value;
    if(candidates.status==='fulfilled')choices.value=candidates.value;
    else catalogError.value=true;
  }catch(error){
    if(current.signal.aborted)return;
    caps.value=undefined;
    plans.value=[];
    selected.value=undefined;
    issue.value=error instanceof PlanRequestError && [401,403].includes(error.status)
      ? '当前账号不能查看视觉计划。' : '视觉任务计划暂时不可读取。';
  }finally{
    if(!current.signal.aborted)loading.value=false;
  }
}

async function inspect(id:string){
  detailRead?.abort();
  const current=new AbortController();
  detailRead=current;
  issue.value='';
  selected.value=plans.value.find((row)=>row.id===id);
  try {
    const item=await api.detail(id,current.signal);
    if(!current.signal.aborted)selected.value=item;
  }catch{
    if(!current.signal.aborted){
      selected.value=undefined;
      issue.value='未能读取这条计划的最新状态。';
    }
  }
}

function viewExecution(){
  detailRead?.abort();
  selected.value=undefined;
  issue.value='';
}

function uid(){
  return globalThis.crypto.randomUUID?.() ??
    [...globalThis.crypto.getRandomValues(new Uint8Array(16))].map((x)=>x.toString(16).padStart(2,'0')).join('');
}

function open() {
  if(!canCreate.value)return;
  formIssue.value='';
  drawer.open();
}

async function save(){
  if(saving.value||!canCreate.value)return;
  formIssue.value='';
  const choice=choices.value.find((entry)=>choiceKey(entry)===plugin.value);
  if(!draftRequest.value){
    if(!choice||!title.value.trim()||title.value.trim().length>80){
      formIssue.value='请填写任务名称（最多 80 字），并选择可用的检测类型与版本。';
      return;
    }
    const body:PlanDraft={...choice,title:title.value.trim(),...(region.value?{
      regionCode:region.value.regionCode,regionVersion:region.value.regionVersion,
    }:{})};
    draftRequest.value={body,key:uid()};
  }
  const {body,key}=draftRequest.value;
  const current=new AbortController();
  write=current;
  saving.value=true;
  drawer.lock();
  try{
    const plan=await api.create(body,key,current.signal);
    if(current.signal.aborted)return;
    detailRead?.abort();
    selected.value=plan;
    plans.value=[plan,...plans.value.filter((old)=>old.id!==plan.id)].slice(0,50);
    savedMessage.value='计划已保存，尚未运行。';
    title.value='';plugin.value='';region.value=undefined;draftRequest.value=undefined;
    closingAfterSave=true;
    await drawer.close();
  }catch(error){
    if(current.signal.aborted)return;
    if(error instanceof PlanRequestError&&[400,401,403,404,409,413,415,422].includes(error.status)){
      draftRequest.value=undefined;
      formIssue.value='服务端未接受计划，请核对权限、类型和区域。';
    }else{
      formIssue.value='暂未确认是否保存。重试会使用同一次提交，不会重复创建。';
    }
  }finally{
    if(write===current){
      closingAfterSave=false;
      drawer.unlock();
      saving.value=false;
      write=undefined;
    }
  }
}

watch(()=>auth.accessToken,(_token,previous)=>{
  reads?.abort();detailRead?.abort();write?.abort();
  if(write){write=undefined;saving.value=false;drawer.unlock();}
  selected.value=undefined;plans.value=[];savedMessage.value='';title.value='';plugin.value='';region.value=undefined;
  draftRequest.value=undefined;formIssue.value='';
  if(previous) void drawer.close();
  if(auth.accessToken)void refresh();
  else{caps.value=null;choices.value=[];loading.value=false;issue.value='请先登录后查看视觉计划。';}
},{immediate:true,flush:'sync'});

onBeforeUnmount(()=>{reads?.abort();detailRead?.abort();write?.abort();});
</script>

<template>
  <div class="plugin-plan-workbench" aria-label="视觉任务工作台">
    <section aria-label="任务计划和设备" class="plan-list">
      <header class="workbench-actions">
        <h2 class="text-base font-semibold">任务计划</h2>
        <button v-if="canCreate" type="button" @click="open">新建计划</button>
        <button type="button" :disabled="loading || saving" @click="refresh">刷新计划</button>
      </header>
      <p v-if="loading" class="helper" role="status">正在读取计划…</p>
      <p v-else-if="issue" class="helper" role="status">{{ issue }}</p>
      <p v-else-if="caps === null" class="helper">当前部署未开启视觉任务计划。</p>
      <p v-else-if="!canCreate" class="helper">
        {{ catalogError ? '检测类型目录暂不可用，不能创建计划。'
          : caps?.reason === 'TASK_CONTROL_REQUIRED' ? '当前账号仅可查看计划。'
          : '暂无受信的检测类型，不能创建计划。' }}
      </p>
      <p v-if="savedMessage" role="status" class="helper">{{ savedMessage }}</p>
      <p v-if="!loading && !!caps && !plans.length" class="helper">暂无已保存计划。</p>
      <ul class="plan-items" aria-label="已保存计划">
        <li v-for="item in plans" :key="item.id">
          <button
            type="button"
            :aria-pressed="selected?.id === item.id"
            class="plan-item"
            @click="inspect(item.id)"
          >
            <strong>{{ item.title }}</strong>
            <span class="helper">{{ planStateLabel(item.state) }}</span>
          </button>
        </li>
      </ul>
      <dl v-if="selected" class="plan-detail">
        <dt>检测类型</dt><dd>{{ selected.detectorId }}</dd>
        <dt>插件版本</dt><dd>{{ selected.pluginId }} · {{ selected.version }}</dd>
        <dt>执行配置</dt><dd>{{ selected.profileId }}</dd>
        <dt>行政区域</dt><dd>{{ selected.regionLabel || selected.regionCode || '未指定' }}</dd>
        <dt>设备</dt><dd>尚未评估，不代表零台；没有连接设备。</dd>
      </dl>
      <button v-if="selected && executionScope" class="plain-action" type="button" @click="viewExecution">
        返回已授权的运行
      </button>
    </section>

    <section aria-label="事件地图和回看" class="observations">
      <template v-if="scope">
        <slot name="events" :task-id="scope.taskId">
          <p class="helper">事件地图尚未接入。</p>
        </slot>
        <slot v-if="scope.eventId && scope.eventCursor" name="replay" :event-id="scope.eventId" :event-cursor="scope.eventCursor" :task-id="scope.taskId">
          <p class="helper">当前没有可回看的授权录像。</p>
        </slot>
      </template>
      <div v-else class="empty-map">
        <h2 class="text-base font-semibold">命中事件地图</h2>
        <p class="helper">
          {{ selected ? '保存的计划不是执行任务，不能订阅事件或播放录像。' : '没有已授权的执行任务，暂无地图点位与回看。' }}
        </p>
      </div>
    </section>

    <Drawer
      title="新建视觉任务计划"
      description="当前仅保存配置，不启动检测或连接设备。"
      confirm-text="保存计划"
      cancel-text="关闭"
      :close-on-click-modal="!saving"
      :close-on-press-escape="!saving"
      class="w-full max-w-[620px]"
    >
      <form class="create-plan" :inert="saving" @submit.prevent="save">
        <fieldset :disabled="!!draftRequest">
          <legend>检测配置</legend>
          <label for="plugin-plan-title">计划名称</label>
          <input id="plugin-plan-title" v-model="title" maxlength="80" autocomplete="off" />
          <label for="plugin-plan-choice">检测类型与版本</label>
          <select id="plugin-plan-choice" v-model="plugin">
            <option disabled value="">从可用的已发布插件选择</option>
            <option v-for="choice in choices" :key="choiceKey(choice)" :value="choiceKey(choice)">
              {{ choice.detectorId }} · {{ choice.pluginId }} · {{ choice.version }} · {{ choice.profileId }}
            </option>
          </select>
          <slot name="region" :selection="region" :set-selection="setRegion">
            <p class="helper">当前没有可用的行政区选择器，默认不指定区域。</p>
          </slot>
        </fieldset>
        <p v-if="formIssue" class="helper" role="alert">{{ formIssue }}</p>
      </form>
    </Drawer>
  </div>
</template>

<style scoped>
.plugin-plan-workbench { display:grid;grid-template-columns:minmax(220px,340px) minmax(0,1fr);gap:16px; }
.plan-list,.observations { min-width:0; }
.workbench-actions,.plan-item { display:flex;flex-wrap:wrap;align-items:center;gap:7px; }
.workbench-actions button,.plain-action { padding:4px 8px;border:1px solid hsl(var(--border));border-radius:6px;color:hsl(var(--primary)); }
.plan-items { list-style:none;padding:0;margin:10px 0; }
.plan-item { width:100%;justify-content:space-between;padding:8px;border-top:1px solid hsl(var(--border));text-align:start;overflow-wrap:anywhere; }
.plan-item[aria-pressed='true'] { background:hsl(var(--accent)); }
.plan-detail { display:grid;grid-template-columns:max-content minmax(0,1fr);gap:6px 10px;font-size:13px; }
.plan-detail dd { margin:0;overflow-wrap:anywhere; }
.helper { color:hsl(var(--muted-foreground));font-size:13px;margin-top:4px; }
.empty-map { display:grid;align-content:center;min-height:260px;padding:16px;text-align:center;border:1px solid hsl(var(--border));border-radius:8px;background:hsl(var(--muted) / .35); }
.create-plan fieldset { display:grid;gap:8px;min-width:0; }
.create-plan legend { font-weight:600; }
.create-plan input,.create-plan select { max-width:100%;background:hsl(var(--background));color:hsl(var(--foreground));border:1px solid hsl(var(--border));border-radius:6px;padding:6px; }
button:focus-visible,input:focus-visible,select:focus-visible { outline:2px solid hsl(var(--ring));outline-offset:2px; }
@media(max-width:700px){.plugin-plan-workbench{grid-template-columns:minmax(0,1fr);}}
</style>
