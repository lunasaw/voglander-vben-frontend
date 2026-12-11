// The real workbench + exact #158 HTTP/SQLite fixture. The Vben drawer shell is
// bridged by a small dialog stub; the production shell and route are not in scope.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import vue from '@vitejs/plugin-vue';
import { build } from 'vite';
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const fixture=JSON.parse(await readFile(process.env.PLAN_FIXTURE_READY_FILE,'utf8'));
const destinations=Object.fromEntries(Object.entries(fixture).map(([key,value])=>{
  const url=new URL(value);
  assert.match(url.origin,/^http:\/\/127\.0\.0\.1:\d+$/);
  assert.ok(!['18080','18949'].includes(url.port));
  return [key,url.origin];
}));
const component=fileURLToPath(new URL('../src/views/vision/plugin-plans/PluginPlanWorkbench.vue',import.meta.url));
const entry=`
import {createApp,h,ref} from 'vue';
import Workbench from '${component}';
import {session} from '@vben/stores';
const run=ref(undefined),key=ref(0);
window.fixtureSession=(token)=>session.accessToken=token;
window.fixtureRun=(taskId)=>run.value={taskId,eventId:'event-a',eventCursor:'4'};
window.fixtureRemount=()=>key.value++;
createApp({setup:()=>()=>h(Workbench,{key:key.value,executionScope:run.value},{
 events:({taskId})=>h('div',{id:'live-source'},taskId),
 replay:({taskId})=>h('div',{id:'separate-replay-source'},taskId),
 region:({setSelection})=>h('button',{type:'button',id:'fixture-region',onClick:()=>setSelection({regionCode:'500000',regionVersion:'fixture-v1',label:'重庆市'})},'重庆市'),
})}).mount('#app');
`;
const drawer=`
import {ref,h} from 'vue';
export function useVbenDrawer(opts){
  const visible=ref(false),busy=ref(false);
  const api={open:()=>visible.value=true,close:async()=>{if(opts.onBeforeClose())visible.value=false;},lock:()=>busy.value=true,unlock:()=>busy.value=false};
  const Drawer={props:['title','description','confirmText','cancelText'],setup(props,{slots}){return()=>visible.value?h('section',{role:'dialog','aria-label':props.title},[
    h('h2',props.title),h('p',props.description),slots.default?.(),
    h('button',{type:'button',disabled:busy.value,onClick:opts.onConfirm},props.confirmText),
    h('button',{type:'button',disabled:busy.value,onClick:api.close},props.cancelText),
  ]):null;}};
  return [Drawer,api];
}
`;
const result=await build({
 configFile:false,logLevel:'error',root:fileURLToPath(new URL('../',import.meta.url)),
 define:{'process.env.NODE_ENV':JSON.stringify('production')},
 plugins:[vue(),{name:'plan-fixture',enforce:'pre',
  resolveId(id){if(id.endsWith('/fixture-entry'))return '\0entry';return ['@vben/common-ui','@vben/stores','@vben/hooks'].includes(id)?'\0'+id:null;},
  load(id){return id==='\0entry'?entry:id==='\0@vben/common-ui'?drawer:
    id==='\0@vben/stores'?'import {reactive} from "vue";export const session=reactive({accessToken:"one"});export const useAccessStore=()=>session;':
    id==='\0@vben/hooks'?'export const useAppConfig=()=>({apiURL:"/api"});':null;}
 }],
 build:{write:false,minify:false,lib:{entry:'fixture-entry',formats:['es'],fileName:'fixture'}},
});
const output=(Array.isArray(result)?result[0]:result).output;
const js=output.find(item=>item.type==='chunk');
const css=output.find(item=>item.fileName.endsWith('.css'));
assert.ok(js&&css);
let target='enabled',dropNextPost=false;
const writes=[],touched=[];
const server=createServer(async(req,res)=>{
 try {
  if(req.url==='/'){res.writeHead(200,{'content-type':'text/html;charset=utf-8'}).end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel=stylesheet href=/style.css><div id=app></div><script type=module src=/app.js></script>');return;}
  if(req.url==='/app.js'){res.writeHead(200,{'content-type':'text/javascript'}).end(js.code);return;}
  if(req.url==='/style.css'){res.writeHead(200,{'content-type':'text/css'}).end(css.source);return;}
  if(!req.url.startsWith('/api/api/v1/vision/plugins/tasks')){res.writeHead(404).end();return;}
  const endpoint=new URL(req.url.slice(4),destinations[target]);touched.push(endpoint.pathname);
  const bytes=req.method==='POST'?Buffer.concat(await Array.fromAsync(req)):undefined;
  const upstream=await fetch(endpoint,{method:req.method,redirect:'error',
    headers:{Authorization:req.headers.authorization,Accept:'application/json',...(bytes?{'Content-Type':'application/json','Idempotency-Key':req.headers['idempotency-key']}:{})},
    body:bytes});
  const raw=await upstream.text();
  if(bytes){
   writes.push({status:upstream.status,body:JSON.parse(bytes),key:req.headers['idempotency-key'],id:upstream.ok?JSON.parse(raw).id:null});
   if(dropNextPost){dropNextPost=false;res.writeHead(503).end();return;}
  }
  res.writeHead(upstream.status,{'content-type':upstream.headers.get('content-type')??'text/plain'}).end(raw);
 }catch(error){console.error(error.message);res.writeHead(502).end();}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const origin='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch(process.env.BROWSER_BIN?{executablePath:process.env.BROWSER_BIN}:{});
try{
 const page=await browser.newPage({viewport:{width:1280,height:800}});
 page.setDefaultTimeout(8_000);
 await page.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
 await page.goto(origin);
 const create=page.getByRole('button',{name:'新建计划'});
 const open=async(title)=>{
   await create.click();await page.getByLabel('计划名称').fill(title);
   const select=page.getByLabel('检测类型与版本');
   await select.selectOption({index:1});
 };
 const save=page.getByRole('button',{name:'保存计划'});
 await open('重庆监测计划');
 await page.getByRole('button',{name:'重庆市'}).click();
 dropNextPost=true;
 await save.click();
 await page.getByText(/暂未确认是否保存/).waitFor();
 await save.click();
 await page.getByText('计划已保存，尚未运行。').waitFor();
 assert.equal(writes[0].status,201);
 assert.equal(writes[1].status,200);
 assert.equal(writes[0].id,writes[1].id);
 assert.equal(writes[0].key,writes[1].key);
 assert.deepEqual(writes[0].body,writes[1].body);
 assert.equal(writes[0].body.regionCode,'500000');
 assert.equal(writes[0].body.regionVersion,'fixture-v1');
 await page.getByText('等待设备（未评估）',{exact:true}).waitFor();
 await page.getByText(/尚未评估，不代表零台/).waitFor();
 await open('无区域计划');
 await save.click();
 await page.getByText('等待运行环境',{exact:true}).waitFor();
 assert.equal(Object.hasOwn(writes[2].body,'regionCode'),false);
 await page.getByRole('button',{name:/重庆监测计划/}).click();
 await page.getByText('重庆市',{exact:true}).waitFor();
 await page.evaluate((task)=>window.fixtureRun(task),writes[0].id);
 assert.equal(await page.locator('#live-source').count(),0);
 await page.getByRole('button',{name:'返回已授权的运行'}).click();
 assert.equal(await page.locator('#live-source').count(),0);
 await page.evaluate(()=>window.fixtureRun('native-demo'));
 await page.locator('#live-source').waitFor();
 assert.equal(await page.locator('#separate-replay-source').textContent(),'native-demo');
 await page.evaluate(()=>window.fixtureSession('two'));
 await page.getByText('暂无已保存计划。').waitFor();
 assert.equal(await page.locator('#live-source').count(),0);
 assert.equal(await page.locator('#separate-replay-source').count(),0);
 assert.equal(await page.getByText('重庆监测计划',{exact:false}).count(),0);
 await page.evaluate(()=>window.fixtureSession('read-only'));
 await page.getByText('当前账号仅可查看计划。').waitFor();
 assert.equal(await create.count(),0);
 target='providerless';
 await page.evaluate(()=>{window.fixtureSession('one');window.fixtureRemount();});
 await page.getByText('暂无受信的检测类型，不能创建计划。').waitFor();
 assert.equal(await create.count(),0);
 target='disabled';
 await page.evaluate(()=>window.fixtureRemount());
 await page.getByText('当前部署未开启视觉任务计划。').waitFor();
 assert.equal(await create.count(),0);
 await page.setViewportSize({width:390,height:780});
 const layout=await page.getByLabel('视觉任务工作台').evaluate(el=>[el.clientWidth,el.scrollWidth]);
 assert.ok(layout[1]<=layout[0]+1);
 assert.equal(touched.some(url=>url.includes('/events')),false);
 console.log('VISION_PLAN_TOMCAT_BROWSER_PASS: actual held-plan CRUD read/create, idempotent accepted/retry, region/no region, private owner scope, read-only/providerless/disabled gates, vplan has no SSE/replay, responsive component.');
}finally{await browser.close();server.close();}
