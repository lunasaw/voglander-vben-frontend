import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');

const dist = process.env.DIST;
assert.ok(dist,'Set DIST to built web-antd/dist');
const route = '/image/collection';
const menu = { path: route, name: 'ImageCollections', component: '/image/collection/list', meta: { title: 'image.collection.title' } };

const region = { code:'500000',label:'重庆市',hasChildren:false };
const regionVersion = 'fixture-region-v1';
const rules = [];
const writes = [];
let accepted;
let release;
let enabled = false;
let capabilityStatus = 200;
let cameraReads = 0;
let taskWrites = 0;
let disableCount = 0;
let detailCount = 0;
const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml'};
const server=createServer(async (req,res) => {
 try {
  const p=new URL(req.url,'http://localhost').pathname;
  if(!p.startsWith('/api/')){
   const f=p==='/'?'/index.html':p;
   res.setHeader('content-type',mime[extname(f)]||'application/octet-stream');res.end(await readFile(join(dist,f)));return;
  }
  const bytes=await Array.fromAsync(req);
  const body=bytes.length?JSON.parse(Buffer.concat(bytes)):{};
  let data;
  if(p.endsWith('/auth/login'))data={accessToken:'synthetic.local.only'};
  else if(p.endsWith('/auth/codes'))data=['Image:Collection:Query','Image:Collection:Create'];
  else if(p.endsWith('/user/info'))data={userId:'1',username:'admin',roles:['admin'],homePath:route,realName:'Fixture'};
  else if(p.endsWith('/system/menu/permissions'))data=[menu];
  else if(p.endsWith('/image-collection-tasks/constraints'))data={modes:['ONCE','SCHEDULED'],retentionPolicies:[]};
  else if(p.endsWith('/image-collection-tasks/regions'))data={regionVersion,items:[region]};
  else if(p.includes('/image-collection-tasks/regions/')&&p.endsWith('/cameras')){cameraReads++;data={regionVersion,items:[]};}
  else if(p.endsWith('/image-collection-tasks/getPage')) data={items:[],total:0};
  else if(p.endsWith('/image-collection-tasks')&&req.method==='POST'){taskWrites++;data={};}
  else if(p.endsWith('/image-collection-region-rules/capabilities')){
   if(capabilityStatus!==200){
    res.writeHead(capabilityStatus,{'content-type':'application/json'});
    res.end(JSON.stringify({code:capabilityStatus,msg:'fixture unavailable or unauthorized'}));return;
   }
   data={schedulerEnabled:enabled};
  }
  else if(p.endsWith('/image-collection-region-rules')&&req.method==='GET')data={items:rules,nextCursor:null};
  else if(p.endsWith('/image-collection-region-rules')&&req.method==='POST'){
   writes.push({body,key:req.headers['idempotency-key']});
   if (writes.length===1){
    accepted = {...body,ruleId:'fixture-rule',ownerId:1,regionPath:[region],definitionState:'ENABLED',revision:0,createdAtMs:1,updatedAtMs:1,executionState:'WAITING_FOR_DEVICES',lastEvaluatedAtMs:null};
    rules.push(accepted);
    await new Promise(resolve=>{release=resolve;});
    res.writeHead(503,{'content-type':'application/json'});res.end(JSON.stringify({code:503,msg:'fixture ambiguous'}));return;
   }
   data=accepted;
  }
  else if(p.endsWith('/image-collection-region-rules/fixture-rule/disable')){
   disableCount++; accepted.definitionState='DISABLED';accepted.executionState='DISABLED';data=accepted;
  }
  else if(p.endsWith('/image-collection-region-rules/fixture-rule')){
   detailCount++;data=accepted;
  }
  else if(p.includes('/stream/events')){res.writeHead(200,{'content-type':'text/event-stream'});res.end();return;}
  else data={items:[],total:0};
  res.setHeader('content-type','application/json');res.end(JSON.stringify({code:0,data}));
 }catch(error){if(!res.headersSent)res.writeHead(500);res.end();console.error(error);}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const url='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({executablePath:process.env.BROWSER_BIN});
try {
 const page=await browser.newPage({viewport:{width:1320,height:920},reducedMotion:'reduce'});
 page.setDefaultTimeout(10000);
 await page.route('**/*',r=>new URL(r.request().url()).origin===url?r.continue():r.abort());
 await page.goto(url+'/#'+route);
 await page.getByRole('textbox',{name:'请输入用户名'}).fill('admin');
 await page.locator('input[type=password]').fill('synthetic-local-only');
 await page.getByRole('button',{name:'login',exact:true}).click();
 const availability = () => page.waitForResponse(r=>r.url().endsWith('/image-collection-region-rules/capabilities'));
 const off=availability();
 await page.goto(url+'/#'+route);
 await off;
 assert.equal(await page.getByTestId('image-region-rules-open').count(),0);
 assert.ok(await page.getByTestId('image-collection-create').isVisible());
 for (const status of [403,404,401]) {
  capabilityStatus=status;
  const refused=availability();
  await page.reload();
  assert.equal((await refused).status(),status);
  assert.equal(await page.getByTestId('image-region-rules-open').count(),0);
  assert.ok(await page.getByTestId('image-collection-create').isVisible());
 }
 capabilityStatus=200;
 enabled=true;
 const on=availability();
 await page.reload();
 await on;
 const launch=page.getByTestId('image-region-rules-open');
 await launch.click();
 const drawer=page.getByRole('dialog',{name:'区域采集规则',exact:true});
 await drawer.getByTestId('image-region-rule-new').click();
 await drawer.getByTestId('image-region-rule-name').fill('重庆零机位回归');
 await drawer.getByTestId('image-region-open').click();
 await drawer.getByTestId('image-region-500000').click();
 await drawer.getByTestId('image-region-apply').click();
 await drawer.getByTestId('image-region-rule-interval').fill('10');
 await drawer.getByTestId('image-region-rule-save').click();
 await drawer.getByText(/30.*86400/).last().waitFor();
 assert.equal(writes.length,0);
 await drawer.getByTestId('image-region-rule-interval').fill('60');
 await drawer.getByTestId('image-region-rule-save').click();
 await page.waitForFunction(()=>document.querySelector('[data-testid="image-region-rule-name"]')?.closest('[inert]'));
 assert.equal(writes.length,1);
 await page.keyboard.press('Escape');
 await page.mouse.click(35,450);
 assert.ok(await drawer.isVisible());
 release();
 await drawer.getByText(/创建结果尚未确认/).waitFor();
 await drawer.getByTestId('image-region-rule-save').click();
 await drawer.getByText('等待设备',{exact:true}).waitFor();
 assert.deepEqual(writes.map(x=>x.body),Array(2).fill({taskName:'重庆零机位回归',regionCode:'500000',regionVersion,intervalSeconds:60}));
 assert.ok(writes[0].key);
 assert.equal(writes[0].key,writes[1].key);
 assert.equal(cameraReads,0);
 assert.equal(taskWrites,0);
 accepted.executionState='ELIGIBLE';
 await drawer.getByRole('button',{name:'刷新规则',exact:true}).click();
 await drawer.getByText('已匹配机位',{exact:true}).waitFor();
 assert.equal(await drawer.getByText('已采集',{exact:true}).count(),0);
 accepted.executionState='WAITING_FOR_DEVICES';
 await drawer.getByTestId('image-region-rule-detail').click();
 await drawer.getByText('等待设备',{exact:true}).waitFor();
 assert.equal(detailCount,1);
 await drawer.getByTestId('image-region-rule-disable').click();
 await page.locator('.ant-modal-confirm-btns button').filter({hasText:/停\s*用/}).click();
 await drawer.getByText('已停用',{exact:true}).waitFor();
 assert.equal(disableCount,1);
 await page.locator('.ant-modal-confirm').waitFor({state:'hidden'});
 await drawer.getByRole('button',{name:'返回规则列表',exact:true}).focus();
 await page.keyboard.press('Escape');
 await drawer.waitFor({state:'hidden'});
 await page.setViewportSize({width:390,height:780});
 await launch.click();
 await drawer.getByTestId('image-region-rule-new').click();
 assert.ok(await drawer.getByTestId('image-region-rule-save').isVisible());
 console.log('REGIONAL_CAPTURE_UI_PASS: feature gating, Chongqing zero-camera save, validation, in-flight dismissal protection, idempotent replay, detail, disable, no fixed-camera submission.');
} finally {
 release?.();
 await browser.close();
 server.close();
}
