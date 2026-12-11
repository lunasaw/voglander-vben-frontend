// Exact production frontend with the real Vben Drawer and real shared picker.
// The isolated HTTP responses are test fixtures rather than a deployed backend.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';

const {chromium}=await import(process.env.PLAYWRIGHT_MODULE??'playwright');
const dist=process.env.DIST;
const componentOnly=process.env.COMPONENT_ONLY==='yes';
const routeShell=process.env.SHELL_COMPONENT==='yes';
const assetOrigin=process.env.ASSET_ORIGIN;
assert.ok(dist||assetOrigin);
if(assetOrigin)assert.match(new URL(assetOrigin).origin,/^http:\/\/127\.0\.0\.1:\d+$/);
const route='/synthetic-vision/tasks';
const plugins='/synthetic-vision/plugins';
const menu=[
 {path:route,name:'VisionTasks',component:'/vision/synthetic/tasks',meta:{title:'视觉任务'}},
 {path:plugins,name:'VisionPlugins',component:'/vision/synthetic/plugins',meta:{title:'插件管理'}},
];
const planPath='/api/v1/vision/plugins/tasks';
const plans=[];const writes=[];const reads=[];
const choice={pluginId:'safe.synthetic',version:'1.0.0',detectorId:'fixture.presence',profileId:'linux.cpu'};
const region={code:'500000',label:'重庆市',level:'province',hasChildren:false};
const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml'};
let mode=componentOnly?'ready':'off';
const server=createServer(async(req,res)=>{
 try{
  const path=new URL(req.url,'http://localhost').pathname;
  if(!path.startsWith('/api/')){
   if(assetOrigin){
    const upstream=await fetch(new URL(req.url,assetOrigin));
    res.writeHead(upstream.status,{'content-type':upstream.headers.get('content-type')??'text/plain'})
      .end(Buffer.from(await upstream.arrayBuffer()));
    return;
   }
   const file=path==='/'?'/index.html':path;
   res.writeHead(200,{'content-type':mime[extname(file)]??'application/octet-stream'}).end(await readFile(join(dist,file)));
   return;
  }
  const p=path.slice(4);
  reads.push(p);
  const bytes=Buffer.concat(await Array.fromAsync(req));
  const body=bytes.length?JSON.parse(bytes):{};
  let data,status=200,raw=false;
  if(p.endsWith('/auth/login'))data={accessToken:'synthetic.fixture.only'};
  else if(p.endsWith('/auth/codes'))data=[];
  else if(p.endsWith('/user/info'))data={userId:'1',username:'admin',roles:['admin'],homePath:route,realName:'Fixture'};
  else if(p.endsWith('/system/menu/permissions'))data=menu;
  else if(p===planPath+'/capabilities'){
   raw=true;
   if(mode==='off'){status=404;data={};}
   else data={createAvailable:mode==='ready',runtimeAvailable:false,regionSubscriptionAvailable:false,reason:mode==='ready'?'HELD_PLANS_ONLY':'TRUSTED_CPU_CATALOG_UNAVAILABLE'};
  }
  else if(p===planPath+'/catalog'){raw=true;data=mode==='ready'?[choice]:[];}
  else if(p===planPath&&req.method==='POST'){
   raw=true;status=201;
   assert.equal(req.headers.authorization,'Bearer synthetic.fixture.only');
   assert.ok(req.headers['idempotency-key']);
   writes.push(body);
   data={...body,id:'vplan_'+'a'.repeat(32),regionLabel:'重庆市',state:'WAITING_FOR_DEVICES',deviceEvaluation:'NOT_STARTED'};
   plans.push(data);
  }
  else if(p===planPath){raw=true;data=plans;}
  else if(p.startsWith(planPath+'/vplan_')){raw=true;data=plans[0];}
  else if(p.endsWith('/vision/plugin-management/capabilities')){raw=true;data={enabled:false,runtimeAvailable:false};}
  else if(p.endsWith('/vision/plugin-versions'))data=[];
  else if(p==='/api/v1/image-collection-tasks/regions')data={regionVersion:'fixture-v1',items:[region]};
  else if(p==='/api/v1/device-map')data={webKey:''};
  else if(p==='/api/v1/synthetic-vision/workspace')data={enabled:false,ready:false,cameras:[],events:[],archiveCount:0,retention:60};
  else if(p==='/api/v1/synthetic-vision/tasks/channels')data=[];
  else data={items:[],total:0};
  res.writeHead(status,{'content-type':'application/json'}).end(JSON.stringify(raw?data:{code:0,data}));
 }catch(error){if(!res.headersSent)res.writeHead(404);res.end();console.error(error.message);}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const url='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch(process.env.BROWSER_BIN?{executablePath:process.env.BROWSER_BIN}:{});
try{
 const page=await browser.newPage({viewport:{width:1320,height:900},reducedMotion:'reduce'});
 page.setDefaultTimeout(assetOrigin ? 30_000 : 12_000);
 await page.route('**/*',r=>new URL(r.request().url()).origin===url?r.continue():r.abort());
 const first=componentOnly?undefined:page.waitForResponse(r=>new URL(r.url()).pathname.endsWith(planPath+'/capabilities'));
 await page.goto(url+'/#'+route);
 if(!componentOnly){
 if(!routeShell){
 await page.getByRole('textbox',{name:'请输入用户名'}).fill('admin');
 await page.locator('input[type=password]').fill('isolated-fixture');
 await page.getByRole('button',{name:'login',exact:true}).click();
 }
 assert.equal((await first).status(),404);
 assert.equal(await page.getByRole('button',{name:'Python 任务计划'}).count(),0);
 mode='ready';
 const ready=page.waitForResponse(r=>new URL(r.url()).pathname.endsWith(planPath+'/capabilities'));
 await page.reload();assert.equal((await ready).status(),200);
 await page.getByRole('button',{name:'Python 任务计划'}).click();
 }
 await page.getByRole('button',{name:'新建计划'}).click();
 const dialog=page.getByRole('dialog',{name:'新建视觉任务计划'});
 await dialog.waitFor();
 await dialog.getByLabel('计划名称').fill('重庆合成计划');
 await dialog.getByLabel('检测类型与版本').selectOption({index:1});
 await dialog.getByTestId('image-region-open').click();
 const picker=dialog.getByTestId('shared-region-catalog-picker');
 await picker.getByTestId('image-region-500000').click();
 await dialog.getByTestId('image-region-apply').click();
 await dialog.getByRole('button',{name:'保存计划'}).click();
 await page.getByText('计划已保存，尚未运行。').waitFor();
 assert.deepEqual(writes,[{...choice,title:'重庆合成计划',regionCode:'500000',regionVersion:'fixture-v1'}]);
 await page.getByText('等待设备（未评估）',{exact:true}).waitFor();
 await page.getByText('保存的计划不是执行任务，不能订阅事件或播放录像。').waitFor();
 assert.equal(reads.some(p=>p.startsWith(planPath)&&p.includes('/events')),false);
 await page.setViewportSize({width:390,height:780});
 const layout=await page.getByLabel('视觉任务工作台').evaluate(el=>[el.clientWidth,el.scrollWidth]);
 assert.ok(layout[1]<=layout[0]+1,JSON.stringify(layout));
 if(!componentOnly){
 await page.getByRole('button',{name:'合成演练'}).click();
 assert.equal(await page.getByRole('button',{name:'新建计划'}).count(),0);
 await page.goto(url+'/#'+plugins);
 const registry=page.getByTestId('python-plugin-registry');
 await registry.getByText('Python 插件管理未开启',{exact:true}).waitFor();
 assert.equal(await registry.getByRole('button',{name:'导入 ZIP'}).count(),0);
 assert.equal(reads.filter(p=>p.endsWith('/vision/plugin-management/capabilities')).length,1);
 assert.equal(reads.filter(p=>p.endsWith('/vision/plugin-versions')).length,0);
 await page.getByText('合成角色检测 · YOLO',{exact:true}).waitFor();
 }
 console.log(componentOnly
   ? 'VISION_DRAWER_PICKER_COMPONENT_BROWSER_PASS: real Vben Drawer and shared hierarchy, held-plan no SSE/replay, 390px; no router/registry check.'
   : routeShell
   ? 'VISION_ROUTE_SHELL_BROWSER_PASS: real route components, Vben dialog/picker, plugin registry and legacy mode. Local router/auth/HTTP fixture.'
   : 'VISION_INTEGRATED_BROWSER_PASS: real Vben dialog, real shared hierarchical picker, capability gate, old synthetic route, registry, held-plan no SSE/replay, 390px.');
}finally{await browser.close();server.close();}
